import { randomUUID } from 'node:crypto';
import { BSON } from 'mongodb';
import { aggregate, find } from 'mingo';
import type { DriverConnection } from '@getdory/app-protocol';
import { sampledMetadata, scanDocument, workTable } from './analysis';
import { features } from './features';
import { parseQuery, sampling, infer } from './queries';
import { bounded, valid, record, type Row } from './common';

// Local, synthetic data only. Explain and counters demonstrate the shape of server telemetry.
const products = ['Canvas Tote', 'Card Holder', 'Coffee Press', 'Travel Mug', 'Plant Stand', 'Desk Lamp'];
const customers = Array.from({ length: 15 }, (_, i) => ({
    _id: 'C-' + (260 + i),
    tier: ['standard', 'plus', 'pro'][i % 3],
    region: ['Seattle', 'Austin', 'Portland', 'Chicago'][i % 4],
}));
const fixtures: Record<string, Row[]> = {
    orders: Array.from({ length: 75 }, (_, i) => ({
        _id: new BSON.ObjectId((i + 1).toString(16).padStart(24, '0')),
        orderNo: 'SO-' + (10590 + i),
        status: ['paid', 'paid', 'pending', 'paid', 'refunded'][i % 5],
        amount: Number((19.5 + ((i * 23.8) % 280)).toFixed(2)),
        customerId: customers[i % customers.length]._id,
        createdAt: new Date(Date.UTC(2026, 5, 15, i * 3, 10)),
        items: [{ sku: 'SKU-' + (i % 6), name: products[i % 6], quantity: (i % 3) + 1 }],
        ...(i % 11
            ? { shipping: { city: customers[i % customers.length].region, postalCode: i % 5 ? String(72000 + i) : 72000 + i } }
            : {}),
        tags: i % 2 ? ['web', 'member'] : ['app'],
        coupon: i % 4 ? null : 'SPRING',
    })),
    customers,
    products: products.map((name, i) => ({ _id: 'SKU-' + i, name, stock: i * 7 + 3 })),
};
const options = { scriptEnabled: false, collectionResolver: (name: string) => (Object.hasOwn(fixtures, name) ? fixtures[name] : []) };
const encode = (row: Row): Row => BSON.EJSON.serialize(row, { relaxed: false });
function pipeline(body: unknown) {
    valid(Array.isArray(body));
    return BSON.EJSON.deserialize(body) as Row[];
}
function select(all: Row[], body: unknown) {
    valid(record(body));
    const query = find<Row>(all, BSON.EJSON.deserialize(body.filter ?? {}), body.projection as Row | undefined, options);
    if (record(body.sort)) query.sort(body.sort);
    if (typeof body.skip === 'number') query.skip(body.skip);
    if (typeof body.limit === 'number') query.limit(body.limit);
    return query.all();
}
export function preview(): DriverConnection {
    const cursors = new Map<string, Row[]>();
    function page(rows: Row[]) {
        const cursor = rows.length > 50 ? randomUUID() : undefined;
        if (cursor) cursors.set(cursor, rows.slice(50));
        return bounded({ rows: rows.slice(0, 50).map(encode), cursor, took: 1 });
    }
    return {
        capabilities: () => ({ ...features, capabilities: ['catalog.list', 'schema.read', 'data.scan'] }),
        listTables: () => Object.keys(fixtures).map((name) => 'ecommerce.' + name),
        describeTable: ({ table }) => infer((fixtures[table.split('.')[1]] ?? []).map(encode)).fields,
        scan: ({ table, offset, limit }) => {
            const rows = fixtures[table.split('.')[1]] ?? [];
            const page = rows.slice(offset, offset + limit).map(scanDocument);
            return {
                rows: page,
                hasMore: offset + limit < rows.length,
                nextOffset: offset + page.length,
            };
        },
        invoke({ method, args: a }, signal) {
            signal.throwIfAborted();
            if (method === 'describeMetadata') {
                const collection = String(a.table).split('.')[1];
                valid(Object.hasOwn(fixtures, collection), 'FORBIDDEN');
                return sampledMetadata(infer(fixtures[collection].map(encode)).fields);
            }
            if (method === 'listDatabases') return ['ecommerce'];
            if (method === 'listCollections') return Object.keys(fixtures).map((name) => ({ name, kind: 'collection' }));
            if (method === 'closeCursor') {
                cursors.delete(String(a.cursor));
                return;
            }
            if (method === 'nextPage') {
                const rows = cursors.get(String(a.cursor));
                valid(rows, 'CURSOR_EXPIRED');
                cursors.delete(String(a.cursor));
                return page(rows);
            }
            const name = String(a.collection);
            valid(Object.hasOwn(fixtures, name), 'FORBIDDEN');
            const all = fixtures[name];
            const indexed = name === 'orders';
            if (method === 'listIndexes')
                return [
                    { name: '_id_', key: { _id: 1 }, unique: true, v: 2 },
                    ...(indexed
                        ? [
                              { name: 'status_1_createdAt_-1', key: { status: 1, createdAt: -1 }, v: 2 },
                              { name: 'customerId_1', key: { customerId: 1 }, v: 2 },
                          ]
                        : []),
                ];
            if (method === 'performance')
                return {
                    connections: 8,
                    available: 120,
                    resident: 142,
                    networkIn: 4472392,
                    networkOut: 8531420,
                    reads: 746,
                    inserts: 98,
                    updates: 54,
                    deletes: 6,
                    uptime: 6420,
                };
            if (method === 'overview')
                return {
                    count: all.length,
                    size: all.length * 350,
                    storage: 32768,
                    indexes: indexed ? 3 : 1,
                    indexSize: 16384,
                    average: 350,
                };
            const body = a.body;
            if (method === 'inferSchema') {
                const { filter, size, random } = sampling(body);
                const rows = random
                    ? aggregate(
                          all,
                          [{ $match: BSON.EJSON.deserialize(filter) }, { $sample: { size: Math.min(size, all.length) } }],
                          options,
                      )
                    : select(all, { filter, limit: size });
                return infer(rows.map(encode));
            }
            const usePipeline =
                method === 'aggregateTable' ||
                method === 'aggregate' ||
                method === 'previewStage' ||
                (method === 'explain' && a.kind === 'aggregate');
            valid(
                parseQuery(body, usePipeline).every((key) => Object.hasOwn(fixtures, key)),
                'FORBIDDEN',
            );
            if (method === 'previewStage') {
                const stages = pipeline(body);
                const sample = (stages: Row[]) => aggregate(all, [...stages, { $limit: 10 }], options).map(encode);
                return bounded({ input: sample(stages.slice(0, -1)), output: sample(stages) });
            }
            const rows = usePipeline ? aggregate(all, pipeline(body), options) : select(all, body);
            if (method === 'findTable' || method === 'aggregateTable') return workTable(method, a, rows, signal);
            if (method === 'explain') {
                const status = indexed && JSON.stringify(body).includes('"status"');
                return {
                    queryPlanner: {
                        winningPlan: status
                            ? { stage: 'FETCH', inputStage: { stage: 'IXSCAN', indexName: 'status_1_createdAt_-1' } }
                            : { stage: 'COLLSCAN' },
                    },
                    ...(a.mode === 'executionStats'
                        ? {
                              executionStats: {
                                  nReturned: rows.length,
                                  executionTimeMillis: 1,
                                  totalKeysExamined: status ? rows.length : 0,
                                  totalDocsExamined: status ? rows.length : all.length,
                              },
                          }
                        : {}),
                };
            }
            valid(method === 'find' || method === 'aggregate');
            return page(rows);
        },
        close() {
            cursors.clear();
        },
    };
}
