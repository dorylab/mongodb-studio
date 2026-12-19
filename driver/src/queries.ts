import { check, valid, record, type Row } from './common';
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

const metadataNames = ['localField', 'foreignField', 'as'];
function validateLookup(value: unknown) {
    // Only the equality form may introduce a second, explicitly granted namespace.
    valid(record(value) && Object.keys(value).length === 4 && Object.hasOwn(value, 'from'));
    check(value, denied);
    valid(typeof value.from === 'string' && /^[^.$\0/\\]+$/u.test(value.from) && !value.from.startsWith('system.'));
    for (const key of metadataNames) {
        const path = value[key];
        valid(
            typeof path === 'string' &&
                path.split('.').every((part) => part && !/[$\0]/u.test(part) && !['__proto__', 'constructor', 'prototype'].includes(part)),
        );
    }
    return value.from;
}
export function parseQuery(input: unknown, pipeline: boolean): string[] {
    const targets = new Set<string>();
    if (pipeline) {
        valid(Array.isArray(input) && input.length <= 100);
        for (const stage of input) {
            valid(record(stage) && Object.keys(stage).length === 1);
            if (Object.hasOwn(stage, '$lookup')) targets.add(validateLookup(stage.$lookup));
            else {
                valid(stages.has(Object.keys(stage)[0]));
                check(stage, denied);
            }
        }
    } else {
        check(input, denied);
        valid(record(input) && Object.keys(input).every((k) => ['filter', 'projection', 'sort', 'limit', 'skip'].includes(k)));
        for (const key of ['filter', 'projection', 'sort']) if (input[key] !== undefined) valid(record(input[key]));
        for (const key of ['limit', 'skip']) {
            const n = input[key];
            if (n !== undefined) valid(typeof n === 'number' && Number.isSafeInteger(n) && n >= (key === 'limit' ? 1 : 0));
        }
    }
    return [...targets];
}

export function sampling(value: unknown) {
    const body = value ?? {};
    valid(record(body));
    const { filter = {}, size = 100, random = false } = body;
    parseQuery({ filter }, false);
    valid(record(filter) && typeof size === 'number' && Number.isInteger(size) && size >= 1 && size <= 1000 && typeof random === 'boolean');
    return { filter, size, random };
}

const bson: Record<string, string> = {
    $numberInt: 'int',
    $numberLong: 'long',
    $numberDecimal: 'decimal',
    $numberDouble: 'double',
    $oid: 'objectId',
    $date: 'date',
    $timestamp: 'timestamp',
    $binary: 'binData',
    $regularExpression: 'regex',
    $minKey: 'minKey',
    $maxKey: 'maxKey',
};
export function infer(docs: Row[]) {
    const fields = new Map<string, { counts: Map<string, number>; values: Map<string, number> }>();
    let truncated = false;
    function visit(doc: Row, prefix = '', depth = 0) {
        for (const [key, value] of Object.entries(doc)) {
            const name = prefix + key;
            if (depth > 20 || (!fields.has(name) && fields.size >= 512)) {
                truncated = true;
                continue;
            }
            const tag = record(value) && Object.keys(value).length === 1 ? Object.keys(value)[0] : '';
            const kind = Object.hasOwn(bson, tag)
                ? bson[tag]
                : Array.isArray(value)
                  ? 'array'
                  : value === null
                    ? 'null'
                    : typeof value === 'number'
                      ? 'double'
                      : typeof value;
            const field = fields.get(name) ?? { counts: new Map<string, number>(), values: new Map<string, number>() };
            field.counts.set(kind, (field.counts.get(kind) ?? 0) + 1);
            fields.set(name, field);
            if (kind === 'object' && record(value)) visit(value, name + '.', depth + 1);
            else if (kind !== 'array') {
                const str = JSON.stringify(value);
                if (str.length <= 100) field.values.set(str, (field.values.get(str) ?? 0) + 1);
            }
        }
    }
    for (const d of docs) visit(d);
    return {
        sampleSize: docs.length,
        truncated,
        fields: Array.from(fields, ([name, { counts, values }]) => ({
            name,
            type: [...counts.keys()].join(' | '),
            counts: Object.fromEntries(counts),
            presence: [...counts.values()].reduce((a, b) => a + b, 0) / docs.length,
            top: [...values]
                .sort((a, b) => b[1] - a[1])
                .slice(0, 5)
                .map(([value, count]) => ({ value: JSON.parse(value) as unknown, count })),
        })),
    };
}
