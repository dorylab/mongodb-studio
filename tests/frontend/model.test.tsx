import { expect, test } from 'vitest';
import {
    asPipeline,
    codeFor,
    compose,
    download,
    fieldPaths,
    exampleStages,
    findBody,
    findFrom,
    makeStage,
    newDraft,
    parse,
    request,
    stageBody,
    stagesFrom,
    valueFor,
} from '../../frontend/src/model';

test('typed conditions and raw EJSON round-trip without dropping BSON data', () => {
    const id = valueFor('oid', '00000000000000000000000a');
    const cost = valueFor('numberDecimal', '100.0020');
    const sequence = valueFor('numberLong', '9223372036854775807');
    const when = valueFor('date', '2026-06-01');
    const body = { filter: { _id: id, cost, sequence, when }, sort: { when: -1 }, skip: 5, limit: 2, projection: { cost: 1 } };
    expect(findBody(findFrom(body))).toEqual(body);
    expect(stageBody(asPipeline(findFrom(body)))).toEqual([
        { $match: body.filter },
        { $sort: body.sort },
        { $skip: 5 },
        { $limit: 2 },
        { $project: body.projection },
    ]);
    expect(() => parse('9007199254740992')).toThrow();
    expect(() => valueFor('numberLong', '9223372036854775808')).toThrow();
    expect(() => findFrom({ ...body, unknownOption: 1 })).toThrow();
    const nested = compose(compose('{"sku":"x"}', { qty: { $gt: 3 } }), { tags: { $in: ['web', 'app'] } }, '$or');
    expect(parse(nested)).toEqual({ $or: [{ $and: [{ sku: 'x' }, { qty: { $gt: 3 } }] }, { tags: { $in: ['web', 'app'] } }] });
});
test('disabled stages stay out of the query and code exports', () => {
    const draft = newDraft({ database: 'shop', collection: 'orders' });
    draft.section = 'aggregate';
    draft.stages = [makeStage('$match', { quantity: { $gt: 3 } }), { ...makeStage('$limit', 5), enabled: false }];
    const req = request(draft);
    expect(req.body).toEqual([{ $match: { quantity: { $gt: 3 } } }]);
    expect(stageBody(stagesFrom(req.body))).toEqual(req.body);
    expect(codeFor(draft, 'Node.js')).toContain('BSON.EJSON.parse');
    expect(codeFor(draft, 'Python')).toContain('json_util.loads');
    expect(codeFor(draft, 'JSON')).not.toContain('$limit');
});
test('JSONL preserves Extended JSON and CSV quotes formula-like values', () => {
    const row = { id: { $oid: '00000000000000000000000a' }, value: '=1+1' };
    expect(JSON.parse(download([row], ['id'], 'jsonl'))).toEqual(row);
    expect(download([row], ['value'], 'csv')).toContain("'=1+1");
});

test('query editor completes nested array fields without suggesting BSON wrapper paths', () => {
    expect(
        fieldPaths([
            {
                _id: { $oid: '000000000000000000000001' },
                items: [{ sku: '1' }, { sku: '2', price: { $numberDecimal: '2.25' } }],
                shipping: { contact: { city: 'Austin' } },
            },
        ]),
    ).toEqual(['_id', 'items', 'items.sku', 'items.price', 'shipping', 'shipping.contact', 'shipping.contact.city']);
    expect(fieldPaths([Object.fromEntries(Array.from({ length: 800 }, (_, i) => ['k' + i, i]))])).toHaveLength(512);
});

test('examples use the current collection and invalid stage inputs cannot run', () => {
    expect(stageBody(exampleStages([{ category: 'books' }]))[0]).toEqual({ $group: { _id: '$category', count: { $sum: 1 } } });
    expect(stageBody(exampleStages([]))).toEqual([{ $count: 'count' }]);
    expect(() => stageBody([makeStage('$limit', 0)])).toThrow();
    expect(() => stageBody([makeStage('$lookup', { from: '', localField: 'id', foreignField: '_id', as: 'result' })])).toThrow();
});
