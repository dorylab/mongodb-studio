export type Row = Record<string, unknown>;
export type Namespace = { database: string; collection: string };
export type Request = { method: 'find' | 'aggregate'; body: Row | Row[] };
export type Stage = { operator: string; text: string; enabled: boolean };
export type Find = { filter: string; projection: string; sort: string; skip: string; limit: string };
export type Mode = 'table' | 'tree' | 'json' | 'chart';
export type Draft = Namespace & {
    name: string;
    section: 'documents' | 'aggregate';
    find: Find;
    stages: Stage[];
    raw?: string;
    mode: Mode;
    hidden: string[];
    pinned: string[];
};
export type Page = { rows: Row[]; cursor?: string; took: number };
export type Tab = Draft & { id: number; fixed: boolean };
export const object = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
// Use MongoDB dotted paths for nested completions. Array elements share a path.
export function fieldPaths(rows: Row[] = []) {
    const fields = new Set<string>();
    function collect(value: unknown, prefix: string, depth: number) {
        if (depth >= 7 || fields.size >= 512) return;
        if (Array.isArray(value)) {
            for (const item of value.slice(0, 3)) collect(item, prefix, depth + 1);
        } else if (object(value)) {
            for (const key of Object.keys(value)) {
                if (fields.size >= 512) break;
                if (key.startsWith('$') || key.includes('.') || !key) continue;
                const path = prefix + key;
                fields.add(path);
                collect(value[key], path + '.', depth + 1);
            }
        }
    }
    for (const row of rows.slice(0, 20)) collect(row, '', 0);
    return [...fields];
}
export const pretty = (v: unknown) => JSON.stringify(v, null, 2);
export const keyOf = ({ database, collection }: Namespace) => JSON.stringify([database, collection]);
export const initialFind: Find = { filter: '{}', projection: '{}', sort: '{"_id":1}', skip: '', limit: '' };
export const operators = [
    '$match',
    '$project',
    '$group',
    '$sort',
    '$limit',
    '$skip',
    '$unwind',
    '$lookup',
    '$count',
    '$sortByCount',
    '$addFields',
    '$set',
    '$unset',
    '$facet',
    '$bucket',
    '$bucketAuto',
    '$replaceRoot',
    '$replaceWith',
    '$sample',
    '$setWindowFields',
];
export const makeStage = (operator: string, value: unknown = {}): Stage => ({ operator, text: pretty(value), enabled: true });
export function newDraft(ns: Namespace): Draft {
    return {
        ...ns,
        name: ns.collection,
        section: 'documents',
        find: initialFind,
        stages: [makeStage('$match')],
        mode: 'table',
        hidden: [],
        pinned: [],
    };
}
export function parse(text: string): unknown {
    return JSON.parse(text, (key, value: unknown) => {
        if (
            ['__proto__', 'constructor', 'prototype'].includes(key) ||
            (typeof value === 'number' && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))))
        )
            throw Error('INVALID_QUERY');
        return value;
    });
}
export function document(text: string): Row {
    const value = parse(text || '{}');
    if (!object(value)) throw Error('INVALID_QUERY');
    return value;
}
export function stagesFrom(body: unknown): Stage[] {
    if (!Array.isArray(body) || body.length > 100) throw Error('INVALID_QUERY');
    return body.map((stage) => {
        if (!object(stage) || Object.keys(stage).length !== 1) throw Error('INVALID_QUERY');
        const operator = Object.keys(stage)[0];
        return makeStage(operator, stage[operator]);
    });
}
export function findFrom(body: unknown): Find {
    if (!object(body) || Object.keys(body).some((key) => !Object.hasOwn(initialFind, key))) throw Error('INVALID_QUERY');
    for (const key of ['filter', 'projection', 'sort']) if (body[key] !== undefined && !object(body[key])) throw Error('INVALID_QUERY');
    for (const key of ['skip', 'limit']) if (body[key] !== undefined && typeof body[key] !== 'number') throw Error('INVALID_QUERY');
    const result = {
        filter: JSON.stringify(body.filter ?? {}),
        projection: JSON.stringify(body.projection ?? {}),
        sort: JSON.stringify(body.sort ?? {}),
        skip: String(body.skip ?? ''),
        limit: String(body.limit ?? ''),
    };
    findBody(result);
    return result;
}
export function findBody(find: Find): Row {
    const result: Row = { filter: document(find.filter), projection: document(find.projection), sort: document(find.sort) };
    for (const key of ['skip', 'limit'] as const)
        if (find[key] !== '') {
            const n = Number(find[key]);
            if (!Number.isSafeInteger(n) || n < (key === 'skip' ? 0 : 1)) throw Error('INVALID_QUERY');
            result[key] = n;
        }
    return result;
}
export function exampleStages(rows: Row[]) {
    const fields = fieldPaths(rows).filter((key) => !key.includes('.') && key !== '_id');
    const preferred = ['status', 'category', 'tier', 'city', 'type', 'event_type', 'level', 'service'];
    const field =
        preferred.find((key) => fields.includes(key)) ??
        fields.find((key) => rows.some((row) => typeof row[key] === 'string' || typeof row[key] === 'boolean'));
    if (!field) return [makeStage('$count', 'count')];
    return [makeStage('$group', { _id: '$' + field, count: { $sum: 1 } }), makeStage('$sort', { count: -1 })];
}
export function asPipeline(find: Find) {
    const body = findBody(find);
    const stages: Stage[] = [];
    for (const key of ['filter', 'sort', 'skip', 'limit', 'projection']) {
        const value = body[key];
        if (value !== undefined && (key === 'filter' || !object(value) || Object.keys(value).length)) {
            stages.push(makeStage(key === 'filter' ? '$match' : key === 'projection' ? '$project' : '$' + key, value));
        }
    }
    return stages;
}
export function stageBody(stages: Stage[]): Row[] {
    return stages
        .filter((s) => s.enabled)
        .map((s) => {
            const value = parse(s.text);
            if (
                s.operator === '$lookup' &&
                (!object(value) ||
                    ['from', 'localField', 'foreignField', 'as'].some((k) => typeof value[k] !== 'string' || !value[k].trim()))
            )
                throw Error('INVALID_QUERY');
            if (
                (s.operator === '$limit' || s.operator === '$skip') &&
                (typeof value !== 'number' || !Number.isSafeInteger(value) || value < (s.operator === '$limit' ? 1 : 0))
            )
                throw Error('INVALID_QUERY');
            return { [s.operator]: value };
        });
}
export function request(draft: Draft): Request {
    const raw = draft.raw === undefined ? undefined : parse(draft.raw);
    if (draft.section === 'documents') return { method: 'find', body: findBody(raw === undefined ? draft.find : findFrom(raw)) };
    return { method: 'aggregate', body: stageBody(raw === undefined ? draft.stages : stagesFrom(raw)) };
}
export function compose(filter: string, term: Row, operator = '$and') {
    const old = document(filter);
    if (!Object.keys(old).length) return JSON.stringify(term);
    const current = old[operator];
    return JSON.stringify({ [operator]: Array.isArray(current) && Object.keys(old).length === 1 ? [...current, term] : [old, term] });
}
export function typeOf(v: unknown) {
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'array';
    if (object(v) && Object.keys(v).length === 1) {
        const type = Object.keys(v)[0];
        if (type.startsWith('$')) return type.slice(1);
    }
    return typeof v;
}
export function valueFor(type: string, text: string): unknown {
    switch (type) {
        case 'string':
            return text;
        case 'number': {
            const n = parse(text);
            if (typeof n === 'number') return n;
            break;
        }
        case 'boolean':
            if (text === 'true' || text === 'false') return text === 'true';
            break;
        case 'null':
            return null;
        case 'date':
            return { $date: new Date(text).toISOString() };
        case 'oid':
            if (/^[0-9a-f]{24}$/i.test(text)) return { $oid: text };
            break;
        case 'numberLong':
            if (/^-?\d{1,19}$/.test(text) && BigInt(text) >= -(2n ** 63n) && BigInt(text) < 2n ** 63n) return { $numberLong: text };
            break;
        case 'numberDecimal':
            if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return { $numberDecimal: text };
            break;
        case 'JSON':
            return parse(text);
    }
    throw Error('INVALID_QUERY');
}
export function label(v: unknown, locale: string): string {
    if (v === undefined) return '—';
    if (v === null) return 'null';
    if (typeof v === 'number') return v.toLocaleString(locale, { maximumFractionDigits: 16 });
    if (object(v)) {
        const key = Object.keys(v)[0];
        if (key === '$date') {
            const d = new Date(object(v.$date) ? Number(v.$date.$numberLong) : String(v.$date));
            if (Number.isFinite(+d)) return d.toLocaleString(locale);
        }
        if (typeOf(v) !== 'object' && typeof v[key] === 'string') return String(v[key]);
    }
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
}
export function primitive(v: unknown): string | number | boolean | null {
    if (object(v) && Object.keys(v).length === 1) {
        if ('$numberInt' in v || '$numberDouble' in v) return Number(v.$numberInt ?? v.$numberDouble);
        if ('$numberLong' in v || '$numberDecimal' in v || '$oid' in v) return String(v.$numberLong ?? v.$numberDecimal ?? v.$oid);
    }
    if (v === undefined || v === null) return null;
    return typeof v === 'object' ? JSON.stringify(v) : typeof v === 'number' || typeof v === 'boolean' ? v : String(v);
}
export function download(rows: Row[], columns: string[], format: string) {
    if (format === 'json') return pretty(rows);
    if (format === 'jsonl') return rows.map((r) => JSON.stringify(r)).join('\n');
    const csv = (v: unknown) => {
        const value = primitive(v);
        const text = String(value ?? '');
        const escaped = typeof value === 'string' && /^[\s]*[=+\-@\t\r]/.test(text) ? "'" + text : text;
        return '"' + escaped.replaceAll('"', '""') + '"';
    };
    return [columns.map(csv).join(','), ...rows.map((row) => columns.map((key) => csv(row[key])).join(','))].join('\r\n');
}
export function codeFor(draft: Draft, language: string) {
    const { method, body } = request(draft);
    const json = JSON.stringify;
    if (language === 'JSON') return pretty(body);
    const target = 'client[' + json(draft.database) + '][' + json(draft.collection) + ']';
    const input = json(json(body));
    if (language === 'Python') {
        const lines = ['from bson import json_util', 'q = json_util.loads(' + input + ')', 'collection = ' + target];
        if (method === 'aggregate') return [...lines, 'cursor = collection.aggregate(q)'].join('\n');
        return [
            ...lines,
            'cursor = collection.find(q["filter"], q["projection"] or None)',
            'if q["sort"]: cursor = cursor.sort(list(q["sort"].items()))',
            'cursor = cursor.skip(q.get("skip", 0)).limit(q.get("limit", 0))',
        ].join('\n');
    }
    const setup = 'const q = BSON.EJSON.parse(' + input + ', { relaxed: false });\n';
    return (
        'import { BSON } from "mongodb";\n' +
        setup +
        'const collection = client.db(' +
        json(draft.database) +
        ').collection(' +
        json(draft.collection) +
        ');\n' +
        (method === 'aggregate'
            ? 'const cursor = collection.aggregate(q);'
            : 'const cursor = collection.find(q.filter, { projection: q.projection, sort: Object.fromEntries(Object.entries(q.sort).map(([k,v]) => [k, v?._bsontype ? Number(v) : v])), limit: Number(q.limit ?? 0), skip: Number(q.skip ?? 0) });')
    );
}
