import { test, expect } from 'vitest';
import { hello, open, test as probe } from '../../driver/src/index';
import manifest from '../../dory.manifest.json';
const config = { remote: {}, preview: true };
test('driver contract, browse and cancellation', async () => {
    const s = new AbortController().signal;
    expect(hello()).toMatchObject({ methods: manifest.driver.methods, capabilities: manifest.driver.capabilities });
    await probe(config, s);
    const conn = await open(config, s);
    try {
        const [table] = await conn.listTables!({}, s);
        expect(conn.capabilities().capabilities).toEqual(['catalog.list', 'schema.read', 'data.scan']);
        await expect(conn.insert({ table, id: 'preview', values: { id: 1 } })).rejects.toThrow('FORBIDDEN');
        await expect(conn.scan({ table, limit: 201 })).rejects.toThrow('INVALID_REQUEST');
        expect((await conn.describeTable!({ table }, s)).length).toBeGreaterThan(0);
        expect((await conn.scan!({ table, limit: 10, offset: 0 }, s)).rows).toHaveLength(10);
        expect(await conn.scan({ table, limit: 10, offset: 99999 })).toEqual({ rows: [], hasMore: false, nextOffset: 99999 });
        await expect(async () => conn.invoke!({ method: 'nextPage', args: {} }, AbortSignal.abort())).rejects.toThrow();
    } finally {
        await conn.close();
    }
    await expect(conn.listTables({})).rejects.toThrow('SESSION_CLOSED');
});
import { parseQuery, connectionUri } from '../../driver/src/index';
test('reject unsafe connection options and write or code execution stages', () => {
    for (const uri of ['mongodb://host/?tlsInsecure=true', 'mongodb://host/?tlsCAFile=x', 'mongodb+srv://host/?tls=false'])
        expect(() => connectionUri({ uri, mode: 'URI' })).toThrow();
    for (const pipeline of [
        [{ $out: 'x' }],
        [{ $merge: 'x' }],
        [{ $facet: { items: [{ $merge: 'x' }] } }],
        [{ $project: { v: { $function: {} } } }],
    ])
        expect(() => parseQuery(pipeline, true)).toThrow();
    expect(() => parseQuery({ filter: { $where: 'x' } }, false)).toThrow();
    expect(() => parseQuery([{ $match: { status: 'paid' } }], true)).not.toThrow();
});

import { sampling, infer } from '../../driver/src/queries';
const lookup = { from: 'customers', localField: 'customerId', foreignField: '_id', as: 'joined' };
test('only direct same-database equality lookups are accepted', () => {
    expect(parseQuery([{ $lookup: lookup }], true)).toEqual(['customers']);
    for (const spec of [
        { ...lookup, from: 'private.customers' },
        { ...lookup, from: 'system.profile' },
        { ...lookup, pipeline: [{ $out: 'x' }] },
        { ...lookup, from: { db: 'x', coll: 'y' } },
        { ...lookup, localField: '$x' },
        { ...lookup, as: 'x.__proto__' },
    ]) {
        expect(() => parseQuery([{ $lookup: spec }], true)).toThrow();
    }
    for (const stage of [
        { $unionWith: 'orders' },
        { $facet: { bad: [{ $lookup: lookup }] } },
        { $graphLookup: {} },
        { $match: { $where: 'false' } },
    ]) {
        expect(() => parseQuery([stage], true)).toThrow();
    }
    expect(() => parseQuery({ skip: -1 }, false)).toThrow();
    expect(() => parseQuery({ skip: 5, limit: 10 }, false)).not.toThrow();
    expect(() => sampling({ size: 1001 })).toThrow();
    expect(() => sampling({ filter: { $where: 'true' } })).toThrow();
});
test('Schema distinguishes presence, BSON types and null from missing', () => {
    const schema = infer([{ a: { v: { $numberLong: '9223372036854775807' } } }, { a: { v: null } }, { a: {} }, {}]);
    expect(schema.fields.find((f) => f.name === 'a.v')).toMatchObject({ presence: 0.5, counts: { long: 1, null: 1 } });
});
test('preview respects filters, limits, lookup grants, explain verbosity and stage boundaries', async () => {
    const s = new AbortController().signal;
    const conn = await open(config, s);
    const read = async (method: string, body: unknown, extra: Record<string, unknown> = {}) =>
        conn.invoke!({ method, args: { database: 'ecommerce', collection: 'orders', body, ...extra } }, s);
    try {
        const find = { filter: { status: 'paid' }, skip: 1, limit: 2 };
        expect(await read('find', find)).toMatchObject({ rows: [{ orderNo: 'SO-10591' }, { orderNo: 'SO-10593' }] });
        const stage = await read('previewStage', [{ $limit: 1 }, { $lookup: lookup }]);
        expect(stage).toMatchObject({ input: [{ customerId: 'C-260' }], output: [{ joined: [{ _id: 'C-260' }] }] });
        expect(await read('inferSchema', { filter: { status: 'paid' }, size: 7 })).toMatchObject({ sampleSize: 7 });
        await expect(read('aggregate', [{ $lookup: { ...lookup, from: 'denied' } }])).rejects.toThrow('FORBIDDEN');
        expect(await read('explain', find, { kind: 'find' })).not.toHaveProperty('executionStats');
        expect(await read('explain', find, { kind: 'find', mode: 'executionStats' })).toHaveProperty('executionStats.nReturned', 2);
        const first = (await read('find', {})) as { cursor: string };
        await read('closeCursor', undefined, { cursor: first.cursor });
        await expect(read('nextPage', undefined, { cursor: first.cursor })).rejects.toThrow('CURSOR_EXPIRED');
    } finally {
        await conn.close();
    }
});
