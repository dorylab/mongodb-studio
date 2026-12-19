import { ReadOnlyJson } from './Editor';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, EmptyState, Input, Loading, Select, useAppLocale, useDory } from '@getdory/app-ui';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { document, type Namespace, object, pretty, primitive, type Row, label } from './model';
import { CopyButton, Failure, Tool, useGrants, useText } from './ui';

type Schema = {
    sampleSize: number;
    truncated?: boolean;
    byteLimit?: boolean;
    fields: { name: string; counts: Record<string, number>; presence: number; top: { value: unknown; count: number }[] }[];
};
function useMeta<T>({ database, collection }: Namespace, method: string, body?: Row) {
    const api = useDory(),
        can = useGrants();
    return useQuery({
        queryKey: ['meta', database, collection, method, body],
        enabled: can(method),
        staleTime: 30000,
        queryFn: ({ signal }) => api.driver.invoke<T>(method, { database, collection, body }, { signal, timeoutMs: 25000 }),
    });
}
export function SchemaView({ ns, filter, apply }: { ns: Namespace; filter: string; apply: (filter: string, term: Row) => void }) {
    const t = useText(),
        locale = useAppLocale();
    const [text, edit] = useState(filter);
    const [size, set] = useState('100');
    const [random, shuffle] = useState(false);
    const [body, sample] = useState<Row>(() => {
        try {
            return { filter: document(filter), size: 100, random: false };
        } catch {
            return { filter: {}, size: 100, random: false };
        }
    });
    const [error, warn] = useState(false);
    const query = useMeta<Schema>(ns, 'inferSchema', body);
    const { data } = query;
    function load() {
        try {
            const next = { filter: document(text), size: Number(size), random };
            warn(false);
            if (JSON.stringify(next) === JSON.stringify(body)) void query.refetch();
            else sample(next);
        } catch {
            warn(true);
        }
    }
    const pick = (term: Row) => apply(JSON.stringify(body.filter), term);
    return (
        <>
            <div className="line wrap strip">
                <label className="grow">
                    {t.filter}
                    <Input className="grow mono" value={text} onChange={(e) => edit(e.target.value)} />
                </label>
                <Select aria-label={t.sample} value={size} onChange={(e) => set(e.target.value)}>
                    {[25, 100, 250, 500, 1000].map((v) => (
                        <option key={v}>{v}</option>
                    ))}
                </Select>
                <label>
                    <input type="checkbox" checked={random} onChange={(e) => shuffle(e.target.checked)} />
                    {t.random}
                </label>
                <Button disabled={query.isFetching} onClick={load}>
                    {t.analyze}
                </Button>
            </div>
            {error && <div role="alert">{t.invalid}</div>}
            {query.isFetching ? (
                <Loading />
            ) : query.isError ? (
                <Failure error={query.error} retry={load} />
            ) : (
                data && (
                    <>
                        <div className="line strip">
                            <b>
                                {t.sample} · {data.sampleSize.toLocaleString(locale)}
                            </b>
                            <small>
                                {body.random ? t.random : t.first} · {t.sampleNote}
                            </small>
                            {(data.byteLimit || data.truncated) && <strong>{t.partial}</strong>}
                        </div>
                        <div className="scroll">
                            <table className="metaTable">
                                <thead>
                                    <tr>
                                        <th>{t.field}</th>
                                        <th>{t.presence}</th>
                                        <th>{t.distribution}</th>
                                        <th>{t.top}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {data.fields.map((field) => {
                                        const count = Object.values(field.counts).reduce((a, b) => a + b, 0);
                                        return (
                                            <tr key={field.name}>
                                                <td className="mono">{field.name}</td>
                                                <td>
                                                    <div className="line">
                                                        <meter min={0} max={1} value={field.presence} />
                                                        {field.presence.toLocaleString(locale, {
                                                            style: 'percent',
                                                            maximumFractionDigits: 1,
                                                        })}
                                                    </div>
                                                    {data.sampleSize > count && (
                                                        <button onClick={() => pick({ [field.name]: { $exists: false } })}>
                                                            {t.missing} · {(data.sampleSize - count).toLocaleString(locale)}
                                                        </button>
                                                    )}
                                                </td>
                                                <td>
                                                    {Object.entries(field.counts).map(([key, n]) => (
                                                        <button
                                                            className="value"
                                                            key={key}
                                                            onClick={() => pick({ [field.name]: { $type: key } })}
                                                        >
                                                            {key} <small>{n.toLocaleString(locale)}</small>
                                                        </button>
                                                    ))}
                                                </td>
                                                <td>
                                                    {field.top.map(({ value, count }, i) => (
                                                        <button
                                                            className="value"
                                                            key={i}
                                                            onClick={() => pick({ [field.name]: { $eq: value } })}
                                                        >
                                                            <span>{label(value, locale)}</span>
                                                            <small>×{count.toLocaleString(locale)}</small>
                                                        </button>
                                                    ))}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                            {!data.fields.length && <EmptyState />}
                        </div>
                    </>
                )
            )}
        </>
    );
}
export function Indexes({ ns, selected }: { ns: Namespace; selected?: string }) {
    const t = useText();
    const query = useMeta<Row[]>(ns, 'listIndexes');
    const [open, setOpen] = useState(selected);
    const [filter, search] = useState('');
    const list = query.data
        ?.filter((row) => String(row.name).includes(filter) || JSON.stringify(row.key).includes(filter))
        .sort((a, b) => Number(b.name === selected) - Number(a.name === selected));
    return (
        <>
            <div className="line strip">
                <Input value={filter} placeholder={t.search} aria-label={t.search} onChange={(e) => search(e.target.value)} />
                <Tool title={t.refresh} onClick={() => void query.refetch()}>
                    <RefreshCw />
                </Tool>
            </div>
            {query.isFetching ? (
                <Loading />
            ) : query.error ? (
                <Failure error={query.error} retry={() => void query.refetch()} />
            ) : (
                <div className="scroll indexes">
                    {list?.map((row) => (
                        <details
                            key={String(row.name)}
                            open={row.name === open}
                            data-selected={row.name === selected}
                            onToggle={(e) => {
                                const name = String(row.name);
                                if (e.currentTarget.open) setOpen(name);
                                else setOpen((v) => (v === name ? undefined : v));
                            }}
                        >
                            <summary>
                                <b>{String(row.name)}</b>{' '}
                                <code>
                                    {object(row.key) &&
                                        Object.entries(row.key)
                                            .map(
                                                ([k, v]) =>
                                                    k + ' ' + (primitive(v) === 1 ? '↑' : primitive(v) === -1 ? '↓' : String(primitive(v))),
                                            )
                                            .join(' · ')}
                                </code>
                                <small>
                                    {[
                                        row.name === '_id_' || row.unique ? 'Unique' : '',
                                        row.sparse ? 'Sparse' : '',
                                        row.expireAfterSeconds !== undefined ? 'TTL' : '',
                                        row.partialFilterExpression ? 'Partial' : '',
                                        row.hidden ? 'Hidden' : '',
                                    ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                </small>
                            </summary>
                            <CopyButton text={pretty(row)} />
                            {row.name === open && <ReadOnlyJson value={pretty(row)} name={t.indexes + ' · ' + String(row.name)} />}
                        </details>
                    ))}
                    {!list?.length && <EmptyState />}
                </div>
            )}
        </>
    );
}
const groups = {
    overview: ['count', 'size', 'storage', 'average', 'indexes', 'indexSize'],
    performance: ['connections', 'available', 'resident', 'reads', 'inserts', 'updates', 'deletes', 'networkIn', 'networkOut', 'uptime'],
} as const;
function Counters({ ns, method }: { ns: Namespace; method: keyof typeof groups }) {
    const query = useMeta<Record<string, number>>(ns, method);
    const t = useText(),
        locale = useAppLocale();
    return (
        <div className="metrics">
            <div className="line strip">
                <b>{method === 'overview' ? ns.collection : t.server}</b>
                <small>{query.dataUpdatedAt ? new Date(query.dataUpdatedAt).toLocaleTimeString(locale) : ''}</small>
                <Tool title={t.refresh} onClick={() => void query.refetch()}>
                    <RefreshCw />
                </Tool>
            </div>
            {query.isFetching ? (
                <Loading />
            ) : query.error ? (
                <Failure error={query.error} retry={() => void query.refetch()} />
            ) : (
                <>
                    {method === 'performance' && <p>{t.cumulative}</p>}
                    <dl>
                        {groups[method].map((key) => {
                            const value = query.data?.[key];
                            const bytes = ['size', 'storage', 'average', 'indexSize', 'networkIn', 'networkOut'].includes(key);
                            const unit = bytes ? ' B' : key === 'resident' ? ' MiB' : key === 'uptime' ? ' s' : '';
                            return (
                                <div key={key}>
                                    <dt>{t[key]}</dt>
                                    <dd>
                                        {typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString(locale) + unit : '—'}
                                    </dd>
                                </div>
                            );
                        })}
                    </dl>
                </>
            )}
        </div>
    );
}
export function Overview({ ns, performance }: { ns: Namespace; performance: boolean }) {
    const can = useGrants();
    return (
        <div className="scroll counters">
            {performance && <Counters ns={ns} method="performance" />}
            {can('overview') && <Counters ns={ns} method="overview" />}
        </div>
    );
}
export function Explain({ data, index }: { data: Row; index?: (name: string) => void }) {
    const [raw, show] = useState(false);
    const t = useText(),
        locale = useAppLocale();
    function nodes(value: unknown, depth = 0): React.ReactNode {
        if (depth > 30 || !value || typeof value !== 'object') return null;
        const row = object(value) ? value : {};
        const children = Object.entries(value)
            .filter(
                ([k, v]) =>
                    !['rejectedPlans', 'serverParameters', 'command', 'executionStats', 'parsedQuery', 'slotBasedPlan'].includes(k) &&
                    v &&
                    typeof v === 'object',
            )
            .map(([k, v]) => <div key={k}>{nodes(v, depth + 1)}</div>);
        const stage =
            typeof row.stage === 'string'
                ? row.stage
                : Object.keys(row).find(
                      (k) =>
                          k.startsWith('$') &&
                          ['$cursor', '$match', '$sort', '$unwind', '$project', '$group', '$lookup', '$limit'].includes(k),
                  );
        if (!stage) return children;
        const name = typeof row.indexName === 'string' ? row.indexName : '';
        return (
            <div className="branch">
                <div className="line">
                    <b className="mono">{stage}</b>
                    {name &&
                        (index ? (
                            <button onClick={() => index(name)}>
                                {name}
                                <ArrowRight />
                            </button>
                        ) : (
                            <small>{name}</small>
                        ))}
                    {stage === 'COLLSCAN' && <small>{t.fullScan}</small>}
                </div>
                {children}
            </div>
        );
    }
    const stats = object(data.executionStats)
        ? data.executionStats
        : Array.isArray(data.stages) && object(data.stages[0]?.$cursor?.executionStats)
          ? data.stages[0].$cursor.executionStats
          : undefined;
    return (
        <div className="scroll">
            <div className="line strip">
                <b>Explain</b>
                <button aria-pressed={!raw} onClick={() => show(false)}>
                    {t.plan}
                </button>
                <button aria-pressed={raw} onClick={() => show(true)}>
                    JSON
                </button>
                <CopyButton text={pretty(data)} />
            </div>
            {stats && (
                <div className="line wrap strip">
                    {(['nReturned', 'executionTimeMillis', 'totalDocsExamined', 'totalKeysExamined'] as const).map((key) => (
                        <span key={key}>
                            {t[key]} <b>{label(stats[key], locale)}</b>
                        </span>
                    ))}
                </div>
            )}
            {raw ? <ReadOnlyJson value={pretty(data)} name="Explain · JSON" /> : <div className="plan">{nodes(data)}</div>}
        </div>
    );
}
