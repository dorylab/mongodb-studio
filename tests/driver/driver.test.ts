import { test, expect } from 'vitest';
import { hello, open, test as probe } from '../../driver/src/index';
import manifest from '../../dory.manifest.json';
const config = { remote: {}, preview: true };
test('driver contract, browse and cancellation', async () => {
    const s = new AbortController().signal;
    expect(hello().methods).toEqual(manifest.driver.methods);
    await probe(config, s);
    const conn = await open(config, s);
    try {
        const [table] = await conn.listTables!({}, s);
        expect((await conn.describeTable!({ table }, s)).length).toBeGreaterThan(0);
        expect((await conn.scan!({ table, limit: 10, offset: 0 }, s)).rows).toHaveLength(10);
        await expect(async () => conn.invoke!({ method: 'nextPage', args: {} }, AbortSignal.abort())).rejects.toThrow();
    } finally {
        await conn.close();
    }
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
