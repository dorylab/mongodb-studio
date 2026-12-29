import { createHash } from 'node:crypto';
import { BSON, ObjectId, type Collection, type FindOneOptions } from 'mongodb';
import type { DriverQueryPage, QueryParams } from '@getdory/app-protocol';
import { record, valid, type Row } from './common';

export type StoredDocument = Row & { _id: string | number | ObjectId };
type Target = Pick<Collection<StoredDocument>, 'insertOne' | 'updateOne' | 'deleteOne'> & {
    findOne(filter: Pick<StoredDocument, '_id'>, options: FindOneOptions & { signal: AbortSignal }): Promise<StoredDocument | null>;
};

function documentId(id: unknown) {
    if (typeof id === 'number' && Number.isSafeInteger(id)) return id;
    if (typeof id === 'string' && id.length > 0 && id.length <= 512) return id;
    valid(record(id) && Object.keys(id).length === 1 && typeof id.$oid === 'string' && /^[0-9a-f]{24}$/i.test(id.$oid));
    return new ObjectId(id.$oid);
}

function validateFields(value: unknown, depth = 0) {
    valid(depth <= 32);
    if (value === null || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
        valid(key && !/[.$\0]/.test(key) && !['__proto__', 'prototype', 'constructor', '_bsontype'].includes(key));
        validateFields(child, depth + 1);
    }
}

function fields(value: unknown) {
    valid(record(value) && !Object.hasOwn(value, '_id') && Object.keys(value).length > 0);
    validateFields(value);
    valid(Buffer.byteLength(JSON.stringify(value)) <= 65536, 'MESSAGE_TOO_LARGE');
    return value;
}

function revision(doc: StoredDocument) {
    const bytes = BSON.serialize(doc);
    valid(bytes.byteLength <= 65536, 'MESSAGE_TOO_LARGE');
    return createHash('sha256').update(bytes).digest('hex');
}

// Preserve the original identifier and Extended JSON types used by write
// verification. Relaxed EJSON alone would round Long values above 2^53.
function queryValue(value: unknown): unknown {
    if (value instanceof BSON.Long && !(value instanceof BSON.Timestamp) && !Number.isSafeInteger(value.toNumber())) {
        return { $numberLong: value.toString() };
    }
    if (Array.isArray(value)) return value.map(queryValue);
    if (record(value) && Object.getPrototypeOf(value) === Object.prototype)
        return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, queryValue(child)]));
    return BSON.EJSON.serialize(value, { relaxed: true });
}

export async function queryDocuments(
    args: QueryParams,
    target: Pick<Target, 'findOne'> & Pick<Collection<StoredDocument>, 'find'>,
    signal: AbortSignal,
    timeoutMS: number,
): Promise<DriverQueryPage> {
    signal.throwIfAborted();
    valid(args.version === undefined);
    const options = { signal, timeoutMS, collation: { locale: 'simple' } };
    function row(doc: StoredDocument) {
        const values = Object.fromEntries(Object.entries(doc).map(([key, value]) => [key, queryValue(value)]));
        const id = values._id;
        valid(
            typeof id === 'string' || (typeof id === 'number' && Number.isSafeInteger(id)) || (record(id) && typeof id.$oid === 'string'),
        );
        return { id: record(id) ? { $oid: String(id.$oid) } : id, version: revision(doc), values };
    }
    if (args.id !== undefined) {
        const doc = await target.findOne({ _id: documentId(args.id) }, options);
        return { rows: doc ? [row(doc)] : [], hasMore: false };
    }
    const filter = args.filter ?? {};
    validateFields(filter);
    const cursor = target.find(filter, { ...options, limit: args.limit + 1 });
    const rows: DriverQueryPage['rows'] = [];
    try {
        for await (const doc of cursor) {
            if (rows.length === args.limit) return { rows, hasMore: true };
            rows.push(row(doc));
        }
        return { rows, hasMore: false };
    } finally {
        await cursor.close();
    }
}

export async function documentOperation(method: string, args: Row, target: Target, signal: AbortSignal, timeoutMS: number) {
    signal.throwIfAborted();
    const extra = method === 'insert' ? ['values'] : method === 'update' ? ['version', 'values'] : ['version'];
    valid(Object.keys(args).every((key) => ['table', 'id', ...extra].includes(key)));
    const _id = documentId(args.id);
    const options = { signal, timeoutMS, writeConcern: { w: 1 } };
    if (method === 'insert') {
        const result = await target.insertOne({ _id, ...fields(args.values) }, options);
        valid(result.acknowledged);
        return { affected: 1 };
    }
    // Only comparisons need binary collation. MongoDB rejects collation on insert.
    const compare = { ...options, collation: { locale: 'simple' } };
    const current = await target.findOne({ _id }, { signal, timeoutMS, collation: compare.collation });
    signal.throwIfAborted();
    valid(current && args.version === revision(current));
    const filter = { _id, $expr: { $eq: ['$$ROOT', { $literal: current }] } };
    if (method === 'delete') {
        const result = await target.deleteOne(filter, compare);
        valid(result.acknowledged && Number(result.deletedCount) === 1);
        return { affected: 1 };
    }
    valid(method === 'update', 'FORBIDDEN');
    const result = await target.updateOne(filter, { $set: fields(args.values) }, { ...compare, upsert: false });
    valid(result.acknowledged && Number(result.matchedCount) === 1);
    return { affected: Number(result.modifiedCount) };
}
