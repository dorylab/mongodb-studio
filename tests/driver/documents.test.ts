import { createRequire } from 'node:module';
import { test, expect, vi } from 'vitest';
import { authorizeCall } from '@getdory/app-protocol';
import { features } from '../../driver/src/features';
import { documentOperation } from '../../driver/src/documents';

const signal = new AbortController().signal;
const approved = { workWrite: true } as const;
const args = { database: 'shop', collection: 'orders', id: 'item-1' };
const current = { _id: args.id, status: 'open' };
type Target = Parameters<typeof documentOperation>[2];
function fixture() {
    return {
        findOne: vi.fn<Target['findOne']>().mockResolvedValue(current),
        insertOne: vi.fn<Target['insertOne']>().mockResolvedValue({ acknowledged: true, insertedId: args.id }),
        updateOne: vi
            .fn<Target['updateOne']>()
            .mockResolvedValue({ acknowledged: true, modifiedCount: 1, matchedCount: 1, upsertedCount: 0, upsertedId: null }),
        deleteOne: vi.fn<Target['deleteOne']>().mockResolvedValue({ acknowledged: true, deletedCount: 1 }),
    };
}

test('writes require both host approval and a trusted invocation context', async () => {
    const db = fixture();
    const method = 'workWrite_insert';
    const params = { method, args: { ...args, document: { status: 'new' }, workWrite: true } };
    expect(() => authorizeCall(features, { method: 'invoke', params })).toThrow('FORBIDDEN');
    await expect(documentOperation(method, params.args, db, signal, 1000)).rejects.toThrow('FORBIDDEN');
    await expect(documentOperation(method, args, db, AbortSignal.abort(), 1000, approved)).rejects.toThrow();
    expect(db.insertOne).not.toHaveBeenCalled();
});

test('writes use a single literal id, existing version, and atomic snapshot comparison', async () => {
    const db = fixture();
    const run = (method: string, data = {}) => documentOperation(method, { ...args, ...data }, db, signal, 1000, approved);
    const { version } = await run('getDocument');
    expect(version).toMatch(/^[a-f0-9]{64}$/);
    expect(await run('workWrite_insert', { document: { status: 'new' } })).toEqual({ affected: 1 });
    expect(db.insertOne).toHaveBeenCalledWith({ _id: args.id, status: 'new' }, expect.objectContaining({ writeConcern: { w: 1 } }));
    expect(db.insertOne.mock.calls[0][1]).not.toHaveProperty('collation');
    expect(await run('workWrite_update', { version, patch: { status: 'paid' } })).toEqual({ affected: 1 });
    const filter = { _id: args.id, $expr: { $eq: ['$$ROOT', { $literal: current }] } };
    expect(db.updateOne).toHaveBeenCalledWith(filter, { $set: { status: 'paid' } }, expect.objectContaining({ upsert: false }));
    expect(await run('workWrite_delete', { version })).toEqual({ affected: 1 });
    expect(db.deleteOne).toHaveBeenCalledWith(filter, expect.anything());
    db.deleteOne.mockResolvedValueOnce({ acknowledged: true, deletedCount: 0 });
    await expect(run('workWrite_delete', { version })).rejects.toThrow();
});

test('stale, unsafe and oversized requests never reach mutation methods', async () => {
    const db = fixture();
    const run = (data: object) => documentOperation('workWrite_update', { ...args, ...data }, db, signal, 1000, approved);
    const { version } = await documentOperation('getDocument', args, db, signal, 1000);
    for (const patch of [{}, { $unset: { x: 1 } }, { 'a.b': 'c' }, { _id: 'x' }, { x: { $where: 'bad' } }, { x: 'a'.repeat(65537) }]) {
        await expect(run({ patch, version })).rejects.toThrow();
    }
    const patch = { status: 'paid' };
    await expect(run({ patch, version: 'stale' })).rejects.toThrow();
    await expect(run({ patch, version, id: { $ne: null } })).rejects.toThrow();
    await expect(run({ patch, version, filter: {} })).rejects.toThrow();
    expect(db.updateOne).not.toHaveBeenCalled();
});

test('Work verifies the exact id without writing or returning the document', async () => {
    const db = fixture();
    const run = (method: string, data = {}) => documentOperation(method, { ...args, ...data }, db, signal, 1000);
    expect(await run('workVerify_insert', { document: { status: 'open' } })).toEqual({ verdict: 'matched' });
    expect(await run('workVerify_update', { patch: { status: 'paid' } })).toEqual({ verdict: 'mismatch' });
    expect(await run('workVerify_delete')).toEqual({ verdict: 'mismatch' });
    db.findOne.mockResolvedValueOnce(null);
    expect(await run('workVerify_delete')).toEqual({ verdict: 'matched' });
    const { BSON } = createRequire(new URL('../../driver/package.json', import.meta.url))('mongodb');
    const document = { amount: 18, lines: [{ price: 1.5 }] };
    db.findOne.mockResolvedValueOnce(BSON.deserialize(BSON.serialize({ ...current, ...document }), { promoteValues: false }));
    expect(await run('workVerify_insert', { document })).toEqual({ verdict: 'matched' });
    expect(db.updateOne).not.toHaveBeenCalled();
    expect(db.insertOne).not.toHaveBeenCalled();
    expect(db.deleteOne).not.toHaveBeenCalled();
});
