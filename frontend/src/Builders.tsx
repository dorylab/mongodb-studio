import { useState, useId } from 'react';
import { Input, Button, Select } from '@getdory/app-ui';
import { Plus, Minus, ArrowUp, ArrowDown, Copy, ChevronsRight, Trash2, ListFilter, SlidersHorizontal } from 'lucide-react';
import { type Draft, type Row, type Stage, makeStage, operators, compose, document, valueFor, pretty, object } from './model';
import { useText, Tool } from './ui';
import Editor from './Editor';

export type BuilderProps = { draft: Draft; fields: string[]; patch: (v: Partial<Draft>) => void; invalid: () => void; onRun: () => void };
const operations = ['$eq', '$ne', '$gt', '$gte', '$lt', '$lte', '$in', '$nin', '$all', '$exists', '$elemMatch', '$size', '$regex', '$type'];
const types = ['string', 'number', 'boolean', 'date', 'oid', 'numberLong', 'numberDecimal', 'null', 'JSON'];
const aliases: Record<string, string> = { oid: 'ObjectId', numberLong: 'Int64', numberDecimal: 'Decimal128', date: 'Date' };
export function FindBuilder({ draft, patch, fields, invalid, onRun }: BuilderProps) {
    const t = useText(),
        id = useId();
    const [field, select] = useState('');
    const [op, compare] = useState('$eq');
    const [type, cast] = useState('string');
    const [text, write] = useState('');
    const [logic, combine] = useState('$and');
    const [expanded, toggle] = useState(false);
    const [adding, start] = useState(false);
    const { find } = draft;
    function update(key: string, value: string) {
        patch({ find: { ...find, [key]: value } });
    }
    const canAdd = !!field.trim() && !field.trim().startsWith('$') && (type === 'string' || type === 'null' || !!text.trim());
    function add() {
        if (!canAdd) return;
        try {
            const key = field.trim();
            if (!key || key.startsWith('$')) throw Error();
            const v = valueFor(type, text);
            if (['$in', '$nin', '$all'].includes(op) && !Array.isArray(v)) throw Error();
            if (op === '$elemMatch' && !object(v)) throw Error();
            update('filter', compose(find.filter, { [key]: { [op]: v } }, logic));
            write('');
            select('');
        } catch {
            invalid();
        }
    }
    return (
        <div className="find">
            <div className="line">
                <label htmlFor={id + 'filter'}>{t.filter}</label>
                <Input
                    id={id + 'filter'}
                    className="grow mono"
                    value={find.filter}
                    onChange={(e) => update('filter', e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing && !e.repeat) onRun();
                    }}
                />
                <button aria-pressed={adding} onClick={() => start(!adding)}>
                    <ListFilter />
                    {t.condition}
                </button>
                <button aria-pressed={expanded} onClick={() => toggle(!expanded)}>
                    <SlidersHorizontal />
                    {t.options}
                </button>
            </div>
            {adding && (
                <div
                    className="line wrap"
                    onKeyDown={(e) => {
                        if (
                            e.key === 'Enter' &&
                            !e.ctrlKey &&
                            !e.metaKey &&
                            !e.nativeEvent.isComposing &&
                            e.target instanceof HTMLInputElement
                        ) {
                            e.preventDefault();
                            add();
                        }
                    }}
                >
                    <Select aria-label={t.combine} value={logic} onChange={(e) => combine(e.target.value)}>
                        <option value="$and">AND</option>
                        <option value="$or">OR</option>
                    </Select>
                    <Input
                        required
                        className="grow"
                        list={id}
                        value={field}
                        onChange={(e) => select(e.target.value)}
                        aria-label={t.field}
                        placeholder={t.field}
                    />
                    <datalist id={id}>
                        {fields.map((key) => (
                            <option value={key} key={key} />
                        ))}
                    </datalist>
                    <Select
                        aria-label={t.operator}
                        value={op}
                        onChange={(e) => {
                            const next = e.target.value;
                            compare(next);
                            cast(
                                next === '$exists'
                                    ? 'boolean'
                                    : next === '$size'
                                      ? 'number'
                                      : ['$in', '$nin', '$all', '$elemMatch'].includes(next)
                                        ? 'JSON'
                                        : 'string',
                            );
                            write(next === '$exists' ? 'true' : '');
                        }}
                    >
                        {operations.map((v) => (
                            <option key={v}>{v}</option>
                        ))}
                    </Select>
                    <Select
                        aria-label={t.type}
                        value={type}
                        onChange={(e) => {
                            cast(e.target.value);
                            write(e.target.value === 'boolean' ? 'true' : '');
                        }}
                    >
                        {types.map((v) => (
                            <option key={v} value={v}>
                                {aliases[v] ?? v}
                            </option>
                        ))}
                    </Select>
                    {type === 'boolean' ? (
                        <Select aria-label={t.value} value={text} onChange={(e) => write(e.target.value)}>
                            <option>true</option>
                            <option>false</option>
                        </Select>
                    ) : (
                        type !== 'null' && (
                            <Input
                                aria-label={t.value}
                                className="grow"
                                placeholder={type === 'JSON' ? '["a", "b"]' : type === 'date' ? '2026-01-01T00:00:00Z' : t.value}
                                value={text}
                                onChange={(e) => write(e.target.value)}
                            />
                        )
                    )}
                    <Button variant="outline" disabled={!canAdd} onClick={add}>
                        <Plus />
                        {t.add}
                    </Button>
                </div>
            )}
            {(expanded || find.projection !== '{}' || find.limit || find.skip || find.sort !== '{"_id":1}') && (
                <div className="line wrap options">
                    {(['projection', 'sort', 'skip', 'limit'] as const).map((key) => (
                        <label key={key} className={['projection', 'sort'].includes(key) ? 'grow' : ''}>
                            {t[key]}
                            <Input
                                className="mono"
                                value={find[key]}
                                placeholder={key === 'skip' ? '0' : key === 'limit' ? '∞' : '{}'}
                                onChange={(e) => update(key, e.target.value)}
                            />
                        </label>
                    ))}
                </div>
            )}
        </div>
    );
}

function template(op: string, fields: string[], collections: string[]) {
    const field = fields.find((k) => k === 'status') ?? fields.find((k) => k !== '_id') ?? '_id';
    const values: Row = {
        $group: { _id: '$' + field, count: { $sum: 1 } },
        $project: { [field]: 1 },
        $sort: { [field]: 1 },
        $limit: 10,
        $skip: 1,
        $count: 'count',
        $unwind: '$' + (fields.includes('items') ? 'items' : field),
        $sortByCount: '$' + field,
        $lookup: {
            from: collections[0] ?? '',
            localField: fields.includes('customerId') ? 'customerId' : field,
            foreignField: '_id',
            as: 'joined',
        },
        $set: { copy: '$' + field },
        $addFields: { copy: '$' + field },
        $unset: field,
        $facet: { items: [{ $limit: 5 }], count: [{ $count: 'total' }] },
        $bucket: { groupBy: '$' + field, boundaries: [0, 10, 20], default: 'other' },
        $bucketAuto: { groupBy: '$' + field, buckets: 5 },
        $sample: { size: 10 },
        $replaceRoot: { newRoot: '$$ROOT' },
        $replaceWith: '$$ROOT',
        $setWindowFields: { sortBy: { _id: 1 }, output: { row: { $documentNumber: {} } } },
    };
    return makeStage(op, values[op]);
}
function QuickStage({
    step,
    fields,
    apply,
    invalid,
}: {
    step: Stage;
    fields: string[];
    apply: (text: string) => void;
    invalid: () => void;
}) {
    const t = useText(),
        id = useId();
    const op = step.operator;
    const group = op === '$group';
    const numeric = ['$limit', '$skip'].includes(op);
    const unary = ['$unwind', '$sortByCount', '$unset', '$count'].includes(op);
    const options = group
        ? ['$sum', '$avg', '$max', '$min', '$first', '$last', '$push', '$addToSet']
        : op === '$sort'
          ? ['1', '-1']
          : op === '$project'
            ? ['1', '0']
            : op === '$match'
              ? operations
              : [];
    const [field, pick] = useState('');
    const [mode, switchMode] = useState(options[0]);
    const [value, write] = useState('');
    if (!unary && !numeric && !options.length) return null;
    function update() {
        try {
            const key = field.trim();
            if (numeric) {
                const n = Number(value);
                if (!Number.isSafeInteger(n) || n < (op === '$limit' ? 1 : 0)) throw Error();
                apply(String(n));
                return;
            }
            if (!key || key.startsWith('$')) throw Error();
            if (unary) {
                apply(pretty(op === '$count' || op === '$unset' ? key : '$' + key));
                return;
            }
            const data = document(step.text);
            if (group) {
                const alias = mode.slice(1) + '_' + (value.replace(/[^a-zA-Z0-9_]/g, '_') || 'all');
                apply(pretty({ ...data, _id: '$' + key, ...(value ? { [alias]: { [mode]: '$' + value } } : {}) }));
            } else if (op === '$match') {
                let v: unknown = value;
                try {
                    v = JSON.parse(value);
                } catch {
                    /* String literals can be entered unquoted. */
                }
                apply(pretty({ ...data, [key]: { [mode]: v } }));
            } else apply(pretty({ ...data, [key]: Number(mode) }));
        } catch {
            invalid();
        }
    }
    return (
        <div className="line wrap quick">
            <datalist id={id}>
                {fields.map((k) => (
                    <option key={k}>{k}</option>
                ))}
            </datalist>
            {!numeric && (
                <Input
                    className="grow"
                    aria-label={group ? '_id' : t.field}
                    placeholder={group ? '_id' : t.field}
                    list={id}
                    value={field}
                    onChange={(e) => pick(e.target.value)}
                />
            )}
            {!!options.length && (
                <Select aria-label={t.operator} value={mode} onChange={(e) => switchMode(e.target.value)}>
                    {options.map((v) => (
                        <option key={v}>{v}</option>
                    ))}
                </Select>
            )}
            {(numeric || group || op === '$match') && (
                <Input
                    className="grow"
                    list={group ? id : undefined}
                    aria-label={t.value}
                    placeholder={group ? t.field : t.value}
                    value={value}
                    onChange={(e) => write(e.target.value)}
                />
            )}
            <Button
                variant="outline"
                disabled={
                    numeric
                        ? !value.trim() || !Number.isSafeInteger(Number(value)) || Number(value) < (op === '$limit' ? 1 : 0)
                        : !field.trim() || field.trim().startsWith('$')
                }
                onClick={update}
            >
                {t.apply}
            </Button>
        </div>
    );
}
export function Pipeline({
    draft,
    fields,
    collections,
    patch,
    index,
    select,
    preview,
    canPreview,
    invalid,
    onRun,
}: BuilderProps & { collections: string[]; index: number; select: (n: number) => void; preview: () => void; canPreview: boolean }) {
    const t = useText(),
        id = useId();
    const { stages } = draft;
    const step = stages[index];
    const [op, pick] = useState('$match');
    const targets = collections.filter((name) => name !== draft.collection && !name.includes('.'));
    function change(next: Stage[], position: number) {
        patch({ stages: next });
        select(Math.max(0, Math.min(next.length - 1, position)));
    }
    function update(value: Partial<Stage>, i = index) {
        change(
            stages.map((s, n) => (n === i ? { ...s, ...value } : s)),
            i,
        );
    }
    function insert(stage: Stage) {
        const next = stages.slice();
        const n = step ? index + 1 : next.length;
        next.splice(n, 0, stage);
        change(next, n);
    }
    function move(to: number) {
        if (to < 0 || to >= stages.length) return;
        const next = stages.slice();
        next.splice(to, 0, ...next.splice(index, 1));
        change(next, to);
    }
    let lookup: Row | undefined;
    if (step?.operator === '$lookup') {
        try {
            lookup = document(step.text);
        } catch {
            lookup = undefined;
        }
    }
    return (
        <div className="pipeline">
            <div className="steps">
                <div className="line">
                    <Select aria-label={t.stage} className="grow mono" value={op} onChange={(e) => pick(e.target.value)}>
                        {operators.map((v) => (
                            <option key={v} disabled={v === '$lookup' && !targets.length}>
                                {v}
                            </option>
                        ))}
                    </Select>
                    <Tool
                        title={t.add}
                        disabled={stages.length >= 100 || (op === '$lookup' && !targets.length)}
                        onClick={() => insert(template(op, fields, targets))}
                    >
                        <Plus />
                    </Tool>
                </div>
                {stages.map((s, i) => (
                    <div
                        key={i}
                        className="line step"
                        data-active={i === index}
                        draggable
                        onDragStart={(e) => e.dataTransfer.setData('text/x-dory-stage', String(i))}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                            const from = e.dataTransfer.getData('text/x-dory-stage');
                            if (from === '') return;
                            const next = stages.slice();
                            next.splice(i, 0, ...next.splice(Number(from), 1));
                            change(next, i);
                        }}
                    >
                        <input
                            type="checkbox"
                            checked={s.enabled}
                            aria-label={t.enabled + ' ' + (i + 1)}
                            onChange={() => update({ enabled: !s.enabled }, i)}
                        />
                        <button className="grow mono" aria-pressed={i === index} onClick={() => select(i)}>
                            <small>{String(i + 1).padStart(2, '0')}</small>
                            {s.operator}
                        </button>
                    </div>
                ))}
            </div>
            {step ? (
                <div className="stage">
                    <div className="line wrap">
                        <b className="mono">{step.operator}</b>
                        <Tool title={t.up} disabled={index === 0} onClick={() => move(index - 1)}>
                            <ArrowUp />
                        </Tool>
                        <Tool title={t.down} disabled={index === stages.length - 1} onClick={() => move(index + 1)}>
                            <ArrowDown />
                        </Tool>
                        <Tool title={t.duplicate} disabled={stages.length >= 100} onClick={() => insert({ ...step })}>
                            <Copy />
                        </Tool>
                        <Tool
                            title={t.remove}
                            onClick={() =>
                                change(
                                    stages.filter((_, i) => index !== i),
                                    index,
                                )
                            }
                        >
                            <Trash2 />
                        </Tool>
                        {canPreview && (
                            <button className="end" disabled={!step.enabled} onClick={preview}>
                                <ChevronsRight />
                                {t.previewStep}
                            </button>
                        )}
                    </div>
                    <QuickStage
                        key={'input' + index + step.operator}
                        step={step}
                        fields={fields}
                        invalid={invalid}
                        apply={(text) => update({ text })}
                    />
                    {lookup && (
                        <div className="line wrap lookup">
                            <label>
                                from
                                <Select
                                    value={String(lookup.from ?? '')}
                                    onChange={(e) => update({ text: pretty({ ...lookup, from: e.target.value }) })}
                                >
                                    <option value="">—</option>
                                    {targets.map((v) => (
                                        <option key={v}>{v}</option>
                                    ))}
                                </Select>
                            </label>
                            <datalist id={id}>
                                {fields.map((k) => (
                                    <option key={k}>{k}</option>
                                ))}
                            </datalist>
                            {['localField', 'foreignField', 'as'].map((k) => (
                                <label key={k}>
                                    {k}
                                    <Input
                                        list={k === 'localField' ? id : undefined}
                                        value={String(lookup?.[k] ?? '')}
                                        onChange={(e) => update({ text: pretty({ ...lookup, [k]: e.target.value }) })}
                                    />
                                </label>
                            ))}
                        </div>
                    )}
                    <Editor
                        key={index + step.operator}
                        onRun={onRun}
                        name={step.operator}
                        value={step.text}
                        onChange={(text) => update({ text })}
                        fields={fields}
                    />
                </div>
            ) : (
                <div className="line">
                    <Minus />
                    {t.addStage}
                </div>
            )}
        </div>
    );
}
