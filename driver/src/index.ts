import { randomUUID } from 'node:crypto';
import { resolveSrv } from 'node:dns/promises';
import { MongoClient, BSON, type Document, type AbstractCursor, type MongoClientOptions } from 'mongodb';
import type { AppDriver, RemoteConfig, DriverConnection, RemoteValues } from '@getdory/app-protocol';
import { features } from './features';
import { bounded, check, record, valid, timeout, resolveHost, failure, type Row } from './common';
export { hello } from './features';

const denied = new Set([
    '$where',
    '$function',
    '$accumulator',
    '$out',
    '$merge',
    '$code',
    '$changeStream',
    '$currentOp',
    '$listSessions',
    '$listLocalSessions',
    '$collStats',
    '$indexStats',
    '$documents',
    '$unionWith',
    '$lookup',
    '$graphLookup',
    '$search',
    '$searchMeta',
    '$vectorSearch',
    '$planCacheStats',
    '$queryStats',
    '$listSampledQueries',
    '$listSearchIndexes',
    '$rankFusion',
    '$scoreFusion',
]);
const stages = new Set([
    '$match',
    '$project',
    '$group',
    '$sort',
    '$limit',
    '$skip',
    '$unwind',
    '$count',
    '$sortByCount',
    '$facet',
    '$bucket',
    '$bucketAuto',
    '$addFields',
    '$set',
    '$unset',
    '$replaceRoot',
    '$replaceWith',
    '$sample',
    '$setWindowFields',
]);
export function parseQuery(input: unknown, pipeline: boolean) {
    check(input, denied);
    if (pipeline) {
        valid(Array.isArray(input) && input.length <= 100);
        for (const stage of input) valid(record(stage) && Object.keys(stage).length === 1 && stages.has(Object.keys(stage)[0]));
    } else {
        valid(record(input) && Object.keys(input).every((k) => ['filter', 'projection', 'sort', 'limit'].includes(k)));
        for (const key of ['filter', 'projection', 'sort']) if (input[key] !== undefined) valid(record(input[key]));
        if (input.limit !== undefined) valid(typeof input.limit === 'number' && Number.isSafeInteger(input.limit) && input.limit > 0);
    }
}
export function connectionUri(o: RemoteValues) {
    if (o.mode === 'URI') {
        const uri = o.uri;
        valid(/^mongodb(?:\+srv)?:\/\//.test(uri) && !uri.includes('#'), 'INVALID_REQUEST');
        const options = new URLSearchParams(uri.split('?')[1]);
        for (const [k, v] of options) {
            valid(
                [
                    'tls',
                    'ssl',
                    'authsource',
                    'authmechanism',
                    'replicaset',
                    'retrywrites',
                    'w',
                    'appname',
                    'readpreference',
                    'directconnection',
                    'retryreads',
                    'loadbalanced',
                ].includes(k.toLowerCase()),
                'INVALID_REQUEST',
            );
            if (k.toLowerCase() === 'authmechanism') valid(['SCRAM-SHA-1', 'SCRAM-SHA-256'].includes(v), 'INVALID_REQUEST');
            if (uri.startsWith('mongodb+srv:') && ['tls', 'ssl'].includes(k.toLowerCase())) valid(v === 'true', 'INVALID_REQUEST');
        }
        return uri;
    }
    valid(o.mode === 'Manual' && o.hosts && !/[/?@\\%#\s]/.test(o.hosts), 'INVALID_REQUEST');
    const params = new URLSearchParams();
    if (o.replicaSet) params.set('replicaSet', o.replicaSet);
    if (o.authSource) params.set('authSource', o.authSource);
    if (o.tls === 'true' || o.ca) params.set('tls', 'true');
    let auth = '';
    if (o.auth !== 'None') {
        valid(o.username && o.password && ['SCRAM-SHA-1', 'SCRAM-SHA-256'].includes(o.auth), 'INVALID_REQUEST');
        params.set('authMechanism', o.auth);
        auth = encodeURIComponent(o.username) + ':' + encodeURIComponent(o.password) + '@';
    }
    return 'mongodb://' + auth + o.hosts + '/?' + params;
}
async function connect(o: RemoteValues, s: AbortSignal) {
    const ms = timeout(o);
    const uri = connectionUri(o);
    const seeds = uri.split('://')[1].split(/[/?]/)[0].split('@').at(-1)!.toLowerCase();
    valid(!/[%\\\s]/.test(seeds) && !seeds.includes('.sock'), 'INVALID_REQUEST');
    const srv = uri.startsWith('mongodb+srv:');
    const nodes = srv
        ? (await resolveSrv('_mongodb._tcp.' + seeds)).map((r) => r.name.toLowerCase())
        : seeds.split(',').map((n) => n.replace(/:\d+$/, '').replace(/^\[|\]$/g, ''));
    const addresses = new Map(await Promise.all(nodes.map(async (n) => [n, await resolveHost(n, o)] as const)));
    const options: MongoClientOptions = {
        maxPoolSize: 4,
        serverSelectionTimeoutMS: Math.min(ms, 8000),
        connectTimeoutMS: Math.min(ms, 8000),
        promoteLongs: false,
        promoteValues: false,
        ...(o.ca ? { ca: o.ca, tls: true } : {}),
        lookup(host, opts, cb) {
            const entries = addresses.get(host.toLowerCase());
            if (!entries) return cb(Error('FORBIDDEN'), '');
            if (opts.all) return cb(null, entries);
            cb(null, entries[0].address, entries[0].family);
        },
    };
    const client = new MongoClient(uri, options);
    client.on('serverOpening', ({ address }) => {
        const host = address.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
        valid(addresses.has(host.toLowerCase()), 'FORBIDDEN');
    });
    const cancel = () => {
        void client.close(true).catch(() => {});
    };
    s.throwIfAborted();
    s.addEventListener('abort', cancel, { once: true });
    try {
        await client.connect();
        await client.db(o.database || undefined).command({ ping: 1 }, { signal: s, timeoutMS: ms });
        s.throwIfAborted();
        return client;
    } catch (e) {
        await client.close();
        return failure(e);
    } finally {
        s.removeEventListener('abort', cancel);
    }
}
export const test: AppDriver<RemoteConfig>['test'] = async (c, s) => {
    if (c.preview) return;
    try {
        const db = await connect(c.remote, s);
        await db.close();
    } catch (e) {
        failure(e);
    }
};
function names(db: unknown, col: unknown) {
    valid(
        typeof db === 'string' &&
            db &&
            !/[.\\/\s"$\0]/.test(db) &&
            typeof col === 'string' &&
            col &&
            !/[$\0]/.test(col) &&
            !col.startsWith('system.'),
    );
    return { db, col };
}
function split(table: string) {
    const i = table.indexOf('.');
    valid(i > 0);
    return names(table.slice(0, i), table.slice(i + 1));
}
function encode(doc: Document): Row {
    return BSON.EJSON.serialize(doc, { relaxed: false });
}
function infer(docs: Row[]) {
    const fields = new Map<string, Map<string, number>>();
    function visit(doc: Row, prefix = '') {
        for (const [key, value] of Object.entries(doc)) {
            const name = prefix + key;
            const tag = record(value) && Object.keys(value).find((k) => k.startsWith('$'));
            const kind = tag ? tag.slice(1) : Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
            const counts = fields.get(name) ?? new Map<string, number>();
            counts.set(kind, (counts.get(kind) ?? 0) + 1);
            fields.set(name, counts);
            if (!tag && record(value)) visit(value, name + '.');
        }
    }
    for (const d of docs) visit(d);
    return {
        sampleSize: docs.length,
        fields: Array.from(fields, ([name, counts]) => ({
            name,
            type: [...counts.keys()].join(' | '),
            counts: Object.fromEntries(counts),
            presence: [...counts.values()].reduce((a, b) => a + b, 0) / docs.length,
        })),
    };
}
type State = { cursor: AbstractCursor<Document>; timer?: NodeJS.Timeout; pending?: Row; busy?: boolean };
export const open: AppDriver<RemoteConfig>['open'] = async (config, s): Promise<DriverConnection> => {
    s.throwIfAborted();
    if (config.preview) return preview();
    const o = config.remote;
    const ms = timeout(o);
    const client = await connect(o, s).catch(failure);
    const preferred = o.database || (o.mode === 'URI' && /\/[^/?]+(?:\?|$)/.test(o.uri.split('://')[1]) ? client.db().databaseName : '');
    const cursors = new Map<string, State>();
    const collection = (db: unknown, col: unknown) => {
        const n = names(db, col);
        return client.db(n.db).collection(n.col);
    };
    async function databases(signal: AbortSignal) {
        signal.throwIfAborted();
        try {
            const { databases } = await client.db().admin().listDatabases({ nameOnly: true, authorizedDatabases: true, timeoutMS: ms });
            return [...new Set([preferred, ...databases.map((d) => d.name)].filter(Boolean))];
        } catch (e) {
            if (preferred && record(e) && e.code === 13) return [preferred];
            return failure(e);
        }
    }
    async function collections(database: unknown, signal: AbortSignal) {
        valid(typeof database === 'string' && database.length);
        const items = await client
            .db(database)
            .listCollections({}, { nameOnly: true, authorizedCollections: true, signal, timeoutMS: ms })
            .toArray();
        return items.filter((d) => !d.name.startsWith('system.')).map((d) => ({ name: d.name, kind: d.type }));
    }
    async function release(key: string) {
        const state = cursors.get(key);
        if (!state) return;
        clearTimeout(state.timer);
        cursors.delete(key);
        await state.cursor.close().catch(() => {});
    }
    async function page(key: string, signal: AbortSignal) {
        const state = cursors.get(key);
        valid(state && !state.busy, 'CURSOR_EXPIRED');
        state.busy = true;
        clearTimeout(state.timer);
        const start = Date.now();
        const abort = () => {
            void release(key);
        };
        signal.addEventListener('abort', abort, { once: true });
        try {
            const rows: Row[] = [];
            let bytes = 0;
            while (true) {
                signal.throwIfAborted();
                const doc = state.pending ?? (await state.cursor.next());
                if (!doc) break;
                const row = state.pending ?? encode(doc);
                const length = Buffer.byteLength(JSON.stringify(row));
                if (rows.length >= 50 || bytes + length > 3_500_000) {
                    valid(rows.length, 'MESSAGE_TOO_LARGE');
                    state.pending = row;
                    break;
                }
                state.pending = undefined;
                bytes += length;
                rows.push(row);
            }
            signal.throwIfAborted();
            if (!state.pending) await release(key);
            else {
                state.timer = setTimeout(() => void release(key), 90000);
                state.timer.unref();
            }
            return bounded({ rows, took: Date.now() - start, cursor: state.pending ? key : undefined });
        } catch (e) {
            await release(key);
            throw e;
        } finally {
            signal.removeEventListener('abort', abort);
            state.busy = false;
        }
    }
    async function schema(db: string, col: string, signal: AbortSignal) {
        const cursor = collection(db, col).find({}, { signal, limit: 100, timeoutMS: ms });
        const rows: Row[] = [];
        let bytes = 0;
        try {
            for await (const doc of cursor) {
                const row = encode(doc);
                bytes += Buffer.byteLength(JSON.stringify(row));
                if (bytes > 8_000_000) break;
                rows.push(row);
            }
        } finally {
            await cursor.close();
        }
        return bounded(infer(rows));
    }
    return {
        capabilities: () => features,
        async listTables(_, signal) {
            const result: string[] = [];
            for (const db of await databases(signal)) for (const item of await collections(db, signal)) result.push(db + '.' + item.name);
            return result;
        },
        async describeTable({ table }, signal) {
            const { db, col } = split(table);
            return (await schema(db, col, signal)).fields.map(({ name, type }) => ({ name, type }));
        },
        async scan({ table, offset, limit, columns }, signal) {
            const { db, col } = split(table);
            const projection = columns ? Object.fromEntries(columns.map((k) => [k, 1])) : undefined;
            const cursor = collection(db, col).find({}, { skip: offset, limit: limit + 1, projection, signal, timeoutMS: ms });
            const rows: Row[] = [];
            let bytes = 0;
            try {
                for await (const doc of cursor) {
                    const row = encode(doc);
                    bytes += Buffer.byteLength(JSON.stringify(row));
                    if (rows.length >= limit || bytes > 3_500_000) {
                        valid(rows.length, 'MESSAGE_TOO_LARGE');
                        return { rows, nextOffset: offset + rows.length, hasMore: true };
                    }
                    rows.push(row);
                }
            } finally {
                await cursor.close();
            }
            return { rows, nextOffset: offset + rows.length, hasMore: false };
        },
        async invoke({ method, args: a }, signal) {
            signal.throwIfAborted();
            try {
                if (method === 'listDatabases') return await databases(signal);
                if (method === 'listCollections') return await collections(a.database, signal);
                if (method === 'closeCursor') return await release(String(a.cursor));
                if (method === 'nextPage') return await page(String(a.cursor), signal);
                const { db, col } = names(a.database, a.collection);
                const target = collection(db, col);
                if (method === 'inferSchema') return await schema(db, col, signal);
                if (method === 'listIndexes') return bounded((await target.listIndexes({ timeoutMS: ms }).toArray()).map(encode));
                valid(method === 'find' || method === 'aggregate', 'FORBIDDEN');
                valid(cursors.size < 8);
                parseQuery(a.body, method === 'aggregate');
                const options = { maxTimeMS: ms, batchSize: 51, signal };
                let cursor: AbstractCursor<Document>;
                if (method === 'aggregate')
                    cursor = target.aggregate(BSON.EJSON.deserialize(a.body as Document, { relaxed: false }) as Document[], {
                        ...options,
                        allowDiskUse: false,
                    });
                else {
                    const body = a.body as Row;
                    const decode = (v: unknown) => BSON.EJSON.deserialize((v ?? {}) as Document, { relaxed: false });
                    cursor = target.find(decode(body.filter), {
                        ...options,
                        projection: decode(body.projection),
                        sort: body.sort as Document | undefined,
                        limit: body.limit as number | undefined,
                    });
                }
                const key = randomUUID();
                cursors.set(key, { cursor });
                return await page(key, signal);
            } catch (e) {
                return failure(e);
            }
        },
        async close() {
            await Promise.all([...cursors.keys()].map(release));
            await client.close();
        },
    };
};
function preview(): DriverConnection {
    const rows = Array.from({ length: 75 }, (_, i) => ({
        _id: { $oid: (i + 1).toString(16).padStart(24, '0') },
        status: i % 3 ? 'paid' : 'pending',
        amount: 20 + i,
        customer: { name: ['Alice', 'Sam', 'Kim'][i % 3] },
    }));
    return {
        capabilities: () => features,
        listTables: () => ['ecommerce.orders'],
        describeTable: () => infer(rows).fields,
        scan: ({ offset, limit }) => ({
            rows: rows.slice(offset, offset + limit),
            hasMore: offset + limit < rows.length,
            nextOffset: Math.min(rows.length, offset + limit),
        }),
        invoke({ method, args }, signal) {
            signal.throwIfAborted();
            if (method === 'listDatabases') return ['ecommerce'];
            if (method === 'listCollections') return ['orders', 'products', 'customers'].map((name) => ({ name, kind: 'collection' }));
            if (method === 'inferSchema') return infer(rows);
            if (method === 'listIndexes') return [{ name: '_id_', key: { _id: 1 } }];
            if (method === 'closeCursor') return;
            if (method === 'nextPage') return { rows: rows.slice(50), took: 1 };
            parseQuery(args.body, method === 'aggregate');
            return method === 'aggregate'
                ? {
                      rows: [
                          { _id: 'paid', count: 50 },
                          { _id: 'pending', count: 25 },
                      ],
                      took: 2,
                  }
                : { rows: rows.slice(0, 50), cursor: 'sample', took: 2 };
        },
        close() {},
    };
}
