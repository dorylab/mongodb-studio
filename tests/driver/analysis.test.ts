import { createRequire } from 'node:module';
import { expect, test } from 'vitest';
import { tableResultSchema } from '@getdory/app-protocol';
import { open } from '../../driver/src/index';
import { workTable } from '../../driver/src/analysis';
import manifest from '../../dory.manifest.json';

const fixture = { remote: {}, preview: true };
const target = { database: 'ecommerce', collection: 'orders' };
const signal = new AbortController().signal;
async function invoke(method: string, args: Record<string, unknown>) {
    const connection = await open(fixture, signal);
    try {
        return await connection.invoke({ method, args }, signal);
    } finally {
        await connection.close();
    }
}

test('Work reads use table results and retain sampled metadata without replacing the Studio API', async () => {
    const reads = manifest.driver.reads.map((r) => r.method);
    expect(reads).toEqual(expect.arrayContaining(['findTable', 'aggregateTable', 'describeMetadata']));
    expect(reads).not.toContain('find');
    expect(reads).not.toContain('aggregate');
    const metadata = await invoke('describeMetadata', { table: 'ecommerce.orders' });
    expect(metadata).toMatchObject({
        version: 1,
        origin: 'sampled',
        coverage: 'partial',
        columns: expect.arrayContaining([expect.objectContaining({ name: 'amount' })]),
    });
    const args = { ...target, body: [{ $group: { _id: '$status', n: { $sum: 1 } } }, { $sort: { _id: 1 } }] };
    const grouped = tableResultSchema.parse(await invoke('aggregateTable', args));
    expect(grouped).toMatchObject({ scope: 'complete', replayable: true });
    expect(grouped.rows.reduce((n, r) => n + Number(r.n), 0)).toBe(75);
    expect(await invoke('aggregate', args)).not.toHaveProperty('kind');
    const empty = tableResultSchema.parse(
        await invoke('findTable', { ...target, body: { filter: { status: 'unknown' }, projection: { amount: 1, _id: 0 } } }),
    );
    expect(empty).toMatchObject({ rows: [], columns: [{ name: 'amount' }] });
    for (const stage of [{ $merge: 'docs' }, { $out: 'docs' }, { $match: { $where: '1' } }])
        await expect(invoke('aggregateTable', { ...target, body: [stage] })).rejects.toThrow();
    for (const stage of [{ $limit: 1 }, { $sample: { size: 1 } }, { $skip: 2 }])
        expect(await invoke('aggregateTable', { ...target, body: [stage] })).toMatchObject({ scope: 'partial', replayable: false });
});

test('fresh-session paging checks the exact input and preserves sparse documents', async () => {
    const args = { ...target, body: { filter: {}, sort: { orderNo: 1 } } };
    const first = tableResultSchema.parse(await invoke('findTable', args));
    expect(first.page).toMatchObject({ total: 75, offset: 0 });
    expect(first.rows).toHaveLength(50);
    expect(first.rows[0]).toMatchObject({
        shipping: null,
        amount: expect.any(Number),
        createdAt: expect.any(String),
        _id: expect.any(String),
    });
    const doryPage = { version: first.version, cursor: first.page!.nextCursor };
    const last = tableResultSchema.parse(await invoke('findTable', { ...args, doryPage }));
    expect(last.rows).toHaveLength(25);
    expect(last.page?.nextCursor).toBeUndefined();
    expect(new Set([...first.rows, ...last.rows].map((r) => r._id)).size).toBe(75);
    await expect(
        invoke('findTable', { ...args, body: { ...args.body, filter: { status: { $ne: 'missing' } } }, doryPage }),
    ).rejects.toThrow();
    await expect(invoke('findTable', { ...args, doryPage: { ...doryPage, version: 'invalid' } })).rejects.toThrow();
    expect(await invoke('findTable', { ...target, body: { limit: 2 } })).toMatchObject({ scope: 'partial', replayable: false });
});

test('BSON Long, Decimal128, dates and nested data round-trip through the analytics envelope', async () => {
    const { BSON } = createRequire(new URL('../../driver/package.json', import.meta.url))('mongodb');
    const large = '9223372036854775807';
    const decimal = '71234567891234567890.00100';
    const doc = {
        id: BSON.Long.fromString(large),
        amount: BSON.Decimal128.fromString(decimal),
        when: new Date(0),
        nested: { id: BSON.Long.fromString(large) },
    };
    expect((await workTable('findTable', target, [doc], signal)).rows[0]).toEqual({
        id: large,
        amount: decimal,
        when: new Date(0).toISOString(),
        nested: { id: { $numberLong: large } },
    });
    await expect(workTable('findTable', target, [doc], AbortSignal.abort())).rejects.toThrow();
    const overflow = await workTable(
        'findTable',
        target,
        Array.from({ length: 5001 }, (_, id) => ({ id })),
        signal,
    );
    expect(overflow).toMatchObject({ scope: 'partial', replayable: false });
    expect(overflow.page).toBeUndefined();
});
