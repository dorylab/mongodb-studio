import { randomUUID } from 'node:crypto';
import { resolveSrv } from 'node:dns/promises';
import { MongoClient, BSON, type Document, type AbstractCursor, type MongoClientOptions } from 'mongodb';
import type { RemoteConfig, RemoteValues } from '@getdory/app-protocol';
import { sampledMetadata, scanDocument, workTable } from './analysis';
import { features } from './features';
import { bounded, record, valid, timeout, resolveHost, failure, type Row } from './common';
import { defineDriver, type DriverOperations } from '@getdory/app-protocol/driver';

import { parseQuery, infer, sampling } from './queries';
import { queryDocuments, documentOperation, type StoredDocument } from './documents';
import { preview } from './preview';
export { parseQuery } from './queries';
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
function decode(v: unknown): Document {
    return BSON.EJSON.deserialize((v ?? {}) as Document, { relaxed: false });
}
type State = { cursor: AbstractCursor<Document>; timer?: NodeJS.Timeout; pending?: Row; busy?: boolean };
async function openSession(config: RemoteConfig, s: AbortSignal): Promise<DriverOperations> {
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
    async function schema(db: string, col: string, signal: AbortSignal, body?: unknown) {
        const { filter, size, random } = sampling(body);
        const target = collection(db, col);
        const cursor = random
            ? target.aggregate([...(Object.keys(filter).length ? [{ $match: decode(filter) }] : []), { $sample: { size } }], {
                  signal,
                  timeoutMS: ms,
                  allowDiskUse: false,
              })
            : target.find(decode(filter), { signal, limit: size, timeoutMS: ms });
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
        return bounded({ ...infer(rows), byteLimit: bytes > 8_000_000 });
    }
    async function run(method: string, a: Row, signal: AbortSignal) {
        const { db, col } = names(a.database, a.collection);
        const target = collection(db, col);
        if (method === 'inferSchema') return await schema(db, col, signal, a.body);
        if (method === 'listIndexes') {
            const cursor = target.listIndexes({ timeoutMS: ms });
            const stop = () => void cursor.close().catch(() => {});
            signal.addEventListener('abort', stop, { once: true });
            try {
                const data = await cursor.toArray();
                signal.throwIfAborted();
                return bounded(data.map(encode));
            } finally {
                signal.removeEventListener('abort', stop);
                await cursor.close();
            }
        }
        if (method === 'overview') {
            const info = await client.db(db).command({ collStats: col, scale: 1, maxTimeMS: ms }, { signal });
            return {
                count: Number(info.count),
                size: Number(info.size),
                storage: Number(info.storageSize),
                indexes: Number(info.nindexes),
                indexSize: Number(info.totalIndexSize),
                average: Number(info.avgObjSize ?? 0),
            };
        }
        if (method === 'performance') {
            // Do not forward serverStatus, which also contains deployment details.
            const stats = await client.db('admin').command({ serverStatus: 1, maxTimeMS: ms }, { signal });
            const pick = (doc: unknown, key: string) => (record(doc) && doc[key] != null ? Number(doc[key]) : undefined);
            return {
                connections: pick(stats.connections, 'current'),
                available: pick(stats.connections, 'available'),
                resident: pick(stats.mem, 'resident'),
                networkIn: pick(stats.network, 'bytesIn'),
                networkOut: pick(stats.network, 'bytesOut'),
                reads: pick(stats.opcounters, 'query'),
                inserts: pick(stats.opcounters, 'insert'),
                updates: pick(stats.opcounters, 'update'),
                deletes: pick(stats.opcounters, 'delete'),
                uptime: pick(stats, 'uptime'),
            };
        }
        const analysis = method === 'findTable' || method === 'aggregateTable';
        valid(analysis || ['find', 'aggregate', 'explain', 'previewStage'].includes(method), 'FORBIDDEN');
        if (method === 'explain') valid(a.kind === 'find' || a.kind === 'aggregate');
        const pipeline =
            method === 'aggregateTable' ||
            method === 'aggregate' ||
            method === 'previewStage' ||
            (method === 'explain' && a.kind === 'aggregate');
        const lookups = parseQuery(a.body, pipeline);
        if (lookups.length) {
            const allowed = await collections(db, signal);
            valid(
                lookups.every((name) => allowed.some((item) => item.name === name && item.kind === 'collection')),
                'FORBIDDEN',
            );
        }
        const options = { maxTimeMS: ms, batchSize: 51, signal };
        if (method === 'previewStage') {
            valid(Array.isArray(a.body) && a.body.length);
            const previewRows = async (stages: unknown[]) => {
                const sample = target.aggregate([...(BSON.EJSON.deserialize(stages, { relaxed: false }) as Document[]), { $limit: 10 }], {
                    ...options,
                    allowDiskUse: false,
                });
                const rows: Row[] = [];
                try {
                    for await (const item of sample) rows.push(encode(item));
                    return bounded(rows);
                } finally {
                    await sample.close();
                }
            };
            return bounded({ input: await previewRows(a.body.slice(0, -1)), output: await previewRows(a.body) });
        }
        const body = a.body as Row;
        const cursor = pipeline
            ? target.aggregate(BSON.EJSON.deserialize(body, { relaxed: false }) as Document[], { ...options, allowDiskUse: false })
            : target.find(decode(body.filter), {
                  ...options,
                  projection: decode(body.projection),
                  sort: (body.sort ?? (analysis ? { _id: 1 } : undefined)) as Document | undefined,
                  skip: body.skip as number | undefined,
                  limit: body.limit as number | undefined,
              });
        if (analysis) {
            try {
                return await workTable(method, a, cursor, signal);
            } finally {
                await cursor.close();
            }
        }
        if (method === 'explain') {
            const mode = a.mode ?? 'queryPlanner';
            valid(mode === 'queryPlanner' || mode === 'executionStats');
            try {
                const plan = await cursor.explain(mode);
                // Keep query diagnostics, not addresses or session metadata.
                const clean = JSON.parse(
                    JSON.stringify(plan, (k, v) =>
                        ['serverInfo', 'connectionString', 'host', 'lsid', '$clusterTime', 'signature'].includes(k) ? undefined : v,
                    ),
                );
                return bounded(clean);
            } finally {
                await cursor.close();
            }
        }
        valid(cursors.size < 8);
        const key = randomUUID();
        cursors.set(key, { cursor });
        return await page(key, signal);
    }
    async function target(table: string, signal: AbortSignal) {
        signal.throwIfAborted();
        const { db, col } = split(table);
        valid(!['config', 'admin', 'local'].includes(db.toLowerCase()), 'FORBIDDEN');
        const allowed = await collections(db, signal);
        valid(
            allowed.some((item) => item.name === col && item.kind === 'collection'),
            'FORBIDDEN',
        );
        return client.db(db).collection<StoredDocument>(col);
    }
    return {
        async query(args, signal) {
            return queryDocuments(args, await target(args.table, signal), signal, ms);
        },
        async insert(args, signal) {
            return documentOperation('insert', args, await target(args.table, signal), signal, ms);
        },
        async update(args, signal) {
            return documentOperation('update', args, await target(args.table, signal), signal, ms);
        },
        async delete(args, signal) {
            return documentOperation('delete', args, await target(args.table, signal), signal, ms);
        },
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
                    const row = scanDocument(doc);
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
                if (method === 'describeMetadata') {
                    valid(typeof a.table === 'string');
                    const { db, col } = split(a.table);
                    return sampledMetadata((await schema(db, col, signal)).fields);
                }
                if (method === 'listDatabases') return await databases(signal);
                if (method === 'listCollections') return await collections(a.database, signal);
                if (method === 'closeCursor') return await release(String(a.cursor));
                if (method === 'nextPage') return await page(String(a.cursor), signal);
                return await run(method, a, signal);
            } catch (e) {
                return failure(e);
            }
        },
        async close() {
            await Promise.all([...cursors.keys()].map(release));
            await client.close();
        },
    };
}

export const { hello, test, open } = defineDriver<RemoteConfig>({ features, open: openSession });
