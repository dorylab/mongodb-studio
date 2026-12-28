import { createHash } from 'node:crypto';
import { BSON, ObjectId, type Collection, type FindOneOptions } from 'mongodb';
import type { DriverInvocationContext } from '@getdory/app-protocol';
import { record, valid, type Row } from './common';

export type WorkDocument = Row & { _id: string | number | ObjectId };
type Target = Pick<Collection<WorkDocument>, 'insertOne' | 'updateOne' | 'deleteOne'> & {
    findOne(filter: Pick<WorkDocument, '_id'>, options: FindOneOptions & { signal: AbortSignal }): Promise<WorkDocument | null>;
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

export async function documentOperation(
    method: string,
    args: Row,
    target: Target,
    signal: AbortSignal,
    timeoutMS: number,
    context?: DriverInvocationContext,
) {
    signal.throwIfAborted();
    const verify = method.startsWith('workVerify_');
    if (verify) {
        valid(!context?.workWrite && ['workVerify_insert', 'workVerify_update', 'workVerify_delete'].includes(method), 'FORBIDDEN');
    } else if (method !== 'getDocument') valid(context?.workWrite === true, 'FORBIDDEN');
    const extra =
        method === 'workWrite_insert' || method === 'workVerify_insert'
            ? ['document']
            : method === 'workWrite_update' || method === 'workVerify_update'
              ? ['version', 'patch']
              : method === 'workWrite_delete' || method === 'workVerify_delete'
                ? ['version']
                : [];
    valid(Object.keys(args).every((key) => ['database', 'collection', 'id', ...extra].includes(key)));
    const _id = documentId(args.id);
    // Force acknowledged writes even if a URI specified w=0. Use binary comparison for keys and document values.
    const writeOptions = { signal, timeoutMS, writeConcern: { w: 1 } };
    if (method === 'workWrite_insert') {
        const result = await target.insertOne({ _id, ...fields(args.document) }, writeOptions);
        valid(result.acknowledged);
        return { affected: 1 };
    }
    // MongoDB rejects collation on insert. Only comparisons need binary matching.
    const options = { ...writeOptions, collation: { locale: 'simple' } };
    const current = await target.findOne({ _id }, { signal, timeoutMS, collation: options.collation });
    signal.throwIfAborted();
    if (verify) {
        if (method === 'workVerify_delete') return { verdict: current === null ? 'matched' : 'mismatch' };
        if (!current) return { verdict: 'mismatch' };
        const expected = fields(method === 'workVerify_insert' ? args.document : args.patch);
        // The client disables value promotion, so compare both sides using MongoDB's wire types.
        const matches = Object.entries(expected).every(
            ([key, value]) =>
                Object.hasOwn(current, key) && Buffer.compare(BSON.serialize({ value: current[key] }), BSON.serialize({ value })) === 0,
        );
        return { verdict: matches ? 'matched' : 'mismatch' };
    }
    valid(current);
    const bytes = BSON.serialize(current);
    valid(bytes.byteLength <= 65536, 'MESSAGE_TOO_LARGE');
    const version = createHash('sha256').update(bytes).digest('hex');
    if (method === 'getDocument') return { version, document: BSON.EJSON.serialize(current, { relaxed: false }) };
    valid(args.version === version);
    // Match the entire observed document atomically. Never accept a caller-supplied predicate or update operator.
    const filter = { _id, $expr: { $eq: ['$$ROOT', { $literal: current }] } };
    if (method === 'workWrite_delete') {
        const result = await target.deleteOne(filter, options);
        valid(result.acknowledged && Number(result.deletedCount) === 1);
        return { affected: 1 };
    }
    valid(method === 'workWrite_update', 'FORBIDDEN');
    const result = await target.updateOne(filter, { $set: fields(args.patch) }, { ...options, upsert: false });
    valid(result.acknowledged && Number(result.matchedCount) === 1);
    return { affected: Number(result.modifiedCount) };
}
