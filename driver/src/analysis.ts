import { BSON } from 'mongodb';
import { tableContinuationSchema, tableMetadata, tableResultPage } from '@getdory/app-protocol/driver';
import { record, valid, type Row } from './common';

export function sampledMetadata(fields: { name: string; type: string }[]) {
    return tableMetadata({ columns: fields.map(({ name, type }) => ({ name, type })), coverage: 'partial', origin: 'sampled' });
}

// Convert actual BSON values, never reinterpret user-supplied {$numberLong: ...}
// objects. Use strings for exact decimals and unsafe integers. Leave nested
// structures in canonical Extended JSON so they retain their BSON tags.
function scalar(value: unknown): [unknown, string] {
    if (value == null) return [null, 'unknown'];
    if (value instanceof BSON.ObjectId) return [value.toHexString(), 'objectId'];
    if (value instanceof Date) return [value.toISOString(), 'date'];
    if (value instanceof BSON.Decimal128) return [value.toString(), 'decimal'];
    if (value instanceof BSON.Long && !(value instanceof BSON.Timestamp)) {
        const n = value.toNumber();
        return [Number.isSafeInteger(n) ? n : value.toString(), 'bigint'];
    }
    if (value instanceof BSON.Int32 || value instanceof BSON.Double || typeof value === 'number') {
        const n = Number(value);
        return [!Number.isFinite(n) || (Number.isInteger(n) && !Number.isSafeInteger(n)) ? String(n) : n, 'number'];
    }
    if (typeof value === 'string' || typeof value === 'boolean') return [value, typeof value];
    return [BSON.EJSON.serialize(value, { relaxed: false }), 'json'];
}

export function scanDocument(doc: Row) {
    return Object.fromEntries(Object.entries(doc).map(([key, value]) => [key, scalar(value)[0]]));
}

function projection(body: unknown) {
    if (record(body) && record(body.projection)) {
        const names = Object.entries(body.projection)
            .filter(([, include]) => include)
            .map(([name]) => name);
        if (names.length) return body.projection._id === 0 ? names : ['_id', ...names];
    }
    if (Array.isArray(body)) {
        for (const stage of body.slice().reverse()) {
            if (!record(stage)) continue;
            if (typeof stage.$count === 'string') return [stage.$count];
            if (record(stage.$group)) return Object.keys(stage.$group);
            if (record(stage.$project)) return projection({ projection: stage.$project });
        }
    }
    return ['_id'];
}

function restricted(value: unknown): boolean {
    if (!value || typeof value !== 'object') return false;
    return Object.entries(value).some(
        ([key, child]) => ['$sample', '$sampleRate', '$rand', '$limit', '$skip'].includes(key) || restricted(child),
    );
}

export async function workTable(method: string, args: Row, documents: AsyncIterable<Row> | Iterable<Row>, signal: AbortSignal) {
    const { doryPage, ...params } = args;
    valid(Object.keys(params).every((k) => ['database', 'collection', 'body'].includes(k)));
    const continuation = tableContinuationSchema.optional().parse(doryPage);
    const rows: Row[] = [];
    const fields = new Map<string, string>();
    let partial = restricted(params.body) || (record(params.body) && !!params.body.skip);
    let bytes = 0;
    for await (const document of documents) {
        signal.throwIfAborted();
        if (rows.length >= 5000) {
            partial = true;
            break;
        }
        const entries = Object.entries(document).map(([key, value]) => [key, ...scalar(value)] as const);
        const row = Object.fromEntries(entries.map(([key, value]) => [key, value]));
        bytes += Buffer.byteLength(JSON.stringify(row));
        if (bytes > 2 * 1024 * 1024) {
            valid(rows.length, 'MESSAGE_TOO_LARGE');
            partial = true;
            break;
        }
        for (const [key, , type] of entries) {
            const before = fields.get(key);
            if (!before || before === 'unknown') fields.set(key, type);
            else if (before !== type && type !== 'unknown') {
                const numeric = ['number', 'bigint', 'decimal'];
                fields.set(key, numeric.includes(before) && numeric.includes(type) ? 'decimal' : 'json');
            }
        }
        valid(fields.size <= 512, 'MESSAGE_TOO_LARGE');
        rows.push(row);
    }
    signal.throwIfAborted();
    if (record(params.body) && typeof params.body.limit === 'number' && rows.length >= params.body.limit) partial = true;
    if (!fields.size) for (const name of projection(params.body)) fields.set(name, 'unknown');
    const columns = Array.from(fields, ([name, type]) => ({ name, type }));
    // Bound the expanded rectangle as well as the original sparse documents.
    const expanded: Row[] = [];
    bytes = 0;
    for (const row of rows) {
        const data = Object.fromEntries(columns.map(({ name }) => [name, Object.hasOwn(row, name) ? row[name] : null]));
        bytes += Buffer.byteLength(JSON.stringify(data));
        if (bytes > 2 * 1024 * 1024) {
            valid(expanded.length, 'MESSAGE_TOO_LARGE');
            partial = true;
            break;
        }
        expanded.push(data);
    }
    return tableResultPage({
        columns,
        rows: expanded,
        identity: { method, ...params },
        partial,
        replayable: !partial,
        doryPage: continuation,
    });
}
