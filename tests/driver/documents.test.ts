import { createRequire } from 'node:module';
import { test, expect, vi } from 'vitest';
import { authorizeCall } from '@getdory/app-protocol';
import { features } from '../../driver/src/features';
import { documentOperation, queryDocuments } from '../../driver/src/documents';

const signal = new AbortController().signal;
const args = { table: 'shop.orders', id: 'item-1' };
const current = { _id: args.id, status: 'open' };
type Target = Parameters<typeof documentOperation>[2];
function fixture() {
    return {
        find() {
            throw Error('Unexpected scan');
        },
        findOne: vi.fn<Target['findOne']>().mockResolvedValue(current),
        insertOne: vi.fn<Target['insertOne']>().mockResolvedValue({ acknowledged: true, insertedId: args.id }),
        updateOne: vi
            .fn<Target['updateOne']>()
            .mockResolvedValue({ acknowledged: true, modifiedCount: 1, matchedCount: 1, upsertedCount: 0, upsertedId: null }),
        deleteOne: vi.fn<Target['deleteOne']>().mockResolvedValue({ acknowledged: true, deletedCount: 1 }),
    };
}

test('mutations cannot be invoked as ordinary reads or approved through payload fields', async () => {
    const method = 'insert';
    const params = { ...args, values: { status: 'new' } };
    expect(() => authorizeCall(features, { method, params })).toThrow('FORBIDDEN');
    expect(() => authorizeCall(features, { method: 'invoke', params: { method, args: params } })).toThrow('FORBIDDEN');
    expect(() => authorizeCall(features, { method, params: { ...params, workWrite: true } })).toThrow();
    expect(authorizeCall(features, { method, params }, false, true)).toEqual({ method, params });
    const db = fixture();
    await expect(documentOperation(method, params, db, AbortSignal.abort(), 1000)).rejects.toThrow();
    expect(db.insertOne).not.toHaveBeenCalled();
});

test('writes use a single literal id, existing version, and atomic snapshot comparison', async () => {
    const db = fixture();
    const run = (method: string, data = {}) => documentOperation(method, { ...args, ...data }, db, signal, 1000);
    const [{ version }] = (await queryDocuments({ ...args, limit: 1 }, db, signal, 1000)).rows;
    expect(version).toMatch(/^[a-f0-9]{64}$/);
    expect(await run('insert', { values: { status: 'new' } })).toEqual({ affected: 1 });
    expect(db.insertOne).toHaveBeenCalledWith({ _id: args.id, status: 'new' }, expect.objectContaining({ writeConcern: { w: 1 } }));
    expect(db.insertOne.mock.calls[0][1]).not.toHaveProperty('collation');
    expect(await run('update', { version, values: { status: 'paid' } })).toEqual({ affected: 1 });
    const filter = { _id: args.id, $expr: { $eq: ['$$ROOT', { $literal: current }] } };
    expect(db.updateOne).toHaveBeenCalledWith(filter, { $set: { status: 'paid' } }, expect.objectContaining({ upsert: false }));
    expect(await run('delete', { version })).toEqual({ affected: 1 });
    expect(db.deleteOne).toHaveBeenCalledWith(filter, expect.anything());
    db.deleteOne.mockResolvedValueOnce({ acknowledged: true, deletedCount: 0 });
    await expect(run('delete', { version })).rejects.toThrow();
});

test('stale, unsafe and oversized requests never reach mutation methods', async () => {
    const db = fixture();
    const run = (data: object) => documentOperation('update', { ...args, ...data }, db, signal, 1000);
    const [{ version }] = (await queryDocuments({ ...args, limit: 1 }, db, signal, 1000)).rows;
    for (const patch of [{}, { $unset: { x: 1 } }, { 'a.b': 'c' }, { _id: 'x' }, { x: { $where: 'bad' } }, { x: 'a'.repeat(65537) }]) {
        await expect(run({ values: patch, version })).rejects.toThrow();
    }
    const patch = { status: 'paid' };
    await expect(run({ values: patch, version: 'stale' })).rejects.toThrow();
    await expect(run({ values: patch, version, id: { $ne: null } })).rejects.toThrow();
    await expect(run({ values: patch, version, filter: {} })).rejects.toThrow();
    expect(db.updateOne).not.toHaveBeenCalled();
});

test('exact reads normalize BSON values and report missing records without writing', async () => {
    const db = fixture();
    const read = () => queryDocuments({ ...args, limit: 1 }, db, signal, 1000);
    db.findOne.mockResolvedValueOnce(null);
    expect(await read()).toEqual({ rows: [], hasMore: false });
    const { BSON } = createRequire(new URL('../../driver/package.json', import.meta.url))('mongodb');
    const exact = '9223372036854775807';
    db.findOne.mockResolvedValueOnce({ ...current, nested: [{ value: BSON.Long.fromString(exact) }] });
    expect(await read()).toMatchObject({ rows: [{ values: { nested: [{ value: { $numberLong: exact } }] } }] });
    const document = { amount: 18, lines: [{ price: 1.5 }] };
    db.findOne.mockResolvedValueOnce(BSON.deserialize(BSON.serialize({ ...current, ...document }), { promoteValues: false }));
    expect(await read()).toMatchObject({ rows: [{ id: args.id, values: { ...current, ...document } }] });
    expect(db.updateOne).not.toHaveBeenCalled();
    expect(db.insertOne).not.toHaveBeenCalled();
    expect(db.deleteOne).not.toHaveBeenCalled();
});
