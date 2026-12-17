import { useState, useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
    useDory,
    useDoryContext,
    useMessages,
    Button,
    DataTable,
    EmptyState,
    ErrorState,
    Input,
    Loading,
    Toolbar,
    Select,
} from '@getdory/app-ui';
import icon from './icon.png';
import { messages } from './messages';
import Editor from './Editor';

type Row = Record<string, unknown>;
type Resource = { name: string; kind: string };
type Result = {
    rows: Row[];
    cursor?: string;
    took: number;
    total?: { value: number; relation: string };
    aggregations?: Row;
    shards?: { failed: number };
    timedOut?: boolean;
};
const tabs = ['documents', 'aggregate', 'schema', 'indexes'] as const;
type Tab = (typeof tabs)[number];
const title = 'MongoDB Studio';
const pretty = (value: unknown) => JSON.stringify(value, null, 2);
const defaults = { documents: { filter: {}, projection: {}, sort: { _id: 1 } }, aggregate: [{ $match: {} }, { $limit: 50 }] };
const example = [{ $group: { _id: null, count: { $sum: 1 } } }];
function start(tab: Tab) {
    return pretty(tab === 'aggregate' ? defaults.aggregate : defaults.documents);
}
function Tree({ data, depth = 0 }: { data: unknown; depth?: number }) {
    if (depth > 18) return <pre>{pretty(data)}</pre>;
    if (data === null || typeof data !== 'object') return <code>{JSON.stringify(data)}</code>;
    return (
        <div className="tree">
            {Object.entries(data).map(([k, v]) =>
                v !== null && typeof v === 'object' ? (
                    <details key={k} open={depth < 2}>
                        <summary>
                            {k} <small>{Array.isArray(v) ? '[' + v.length + ']' : '{' + Object.keys(v).length + '}'}</small>
                        </summary>
                        <Tree data={v} depth={depth + 1} />
                    </details>
                ) : (
                    <div key={k}>
                        <strong>{k}</strong> <code>{JSON.stringify(v)}</code>
                    </div>
                ),
            )}
        </div>
    );
}
function display(value: unknown): string {
    if (value === undefined) return '—';
    if (value === null) return 'null';
    if (typeof value !== 'object') return String(value);
    const entries = Object.entries(value);
    if (entries.length === 1 && entries[0][0].startsWith('$')) return entries[0][0].slice(1) + '(' + display(entries[0][1]) + ')';
    return JSON.stringify(value);
}
function Results({ out, next, page }: { out: Result; next: (cursor: string) => void; page: number }) {
    const t = useMessages(messages);
    const [mode, setMode] = useState<'table' | 'JSON' | 'aggregate'>(out.aggregations && !out.rows.length ? 'aggregate' : 'table');
    const [detail, setDetail] = useState<Row>();
    const rows = out.rows;
    const keys = Array.from(new Set(rows.flatMap((row) => Object.keys(row)))).slice(0, 100);
    return (
        <>
            <div className="strip">
                <Toolbar>
                    {(['table', 'JSON', 'aggregate'] as const)
                        .filter((m) => m !== 'aggregate' || out.aggregations)
                        .map((m) => (
                            <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
                                {m === 'JSON' ? m : t[m]}
                            </button>
                        ))}
                </Toolbar>
                <small>
                    {out.total && (
                        <>
                            {out.total.value.toLocaleString()}
                            {out.total.relation === 'gte' ? '+' : ''} {t.hits} ·{' '}
                        </>
                    )}
                    {rows.length} {t.rows} · {out.took} ms
                </small>
                <Toolbar>
                    <small>
                        {t.page} {page}
                    </small>
                    <Button variant="outline" disabled={!out.cursor} onClick={() => out.cursor && next(out.cursor)}>
                        {t.next} →
                    </Button>
                </Toolbar>
            </div>
            {(out.timedOut || !!out.shards?.failed) && (
                <div role="alert">
                    {t.partial} {JSON.stringify(out.shards)}
                </div>
            )}
            <div className="results">
                {mode === 'table' ? (
                    <div className="dory-table">
                        <table>
                            <thead>
                                <tr>
                                    <th>#</th>
                                    {keys.map((k) => (
                                        <th key={k}>{k}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map((row: Row, i) => (
                                    <tr key={i} onClick={() => setDetail(out.rows[i])} data-selected={detail === out.rows[i]}>
                                        <td>
                                            <button aria-label={t.inspect + ' ' + (i + 1)} onClick={() => setDetail(out.rows[i])}>
                                                {i + 1} ↗
                                            </button>
                                        </td>
                                        {keys.map((k) => (
                                            <td key={k}>{display(row[k]).slice(0, 256)}</td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        {!rows.length && <EmptyState />}
                    </div>
                ) : (
                    <div className="scroll">
                        {mode === 'JSON' ? (
                            out.rows.map((row, i) => (
                                <details key={i} open={i === 0}>
                                    <summary>{display(row._id ?? i + 1)}</summary>
                                    <Tree data={row} />
                                </details>
                            ))
                        ) : (
                            <Tree data={out.aggregations} />
                        )}
                    </div>
                )}
                {detail && (
                    <aside className="detail">
                        <div className="strip">
                            <b>{t.inspect}</b>
                            <Button variant="outline" onClick={() => setDetail(undefined)}>
                                {t.close} ×
                            </Button>
                        </div>
                        <Tree data={detail} />
                        <pre>{pretty(detail)}</pre>
                    </aside>
                )}
            </div>
        </>
    );
}

function Workspace({ base, tab }: { base: Row; tab: Tab }) {
    const api = useDory();
    const t = useMessages(messages);
    const client = useQueryClient();
    const [text, change] = useState(start(tab));
    const [invalid, setInvalid] = useState(false);
    const [run, setRun] = useState<{ body: unknown; cursor?: string; page: number; id: number }>({
        body: JSON.parse(start(tab)),
        page: 1,
        id: 0,
    });
    const cursor = useRef<string | undefined>(undefined);
    const meta = tab === 'schema' ? 'inferSchema' : tab === 'indexes' ? 'listIndexes' : undefined;
    const key = ['result', base, tab, run.id];
    const request = useQuery({
        queryKey: key,
        gcTime: 0,
        retry: false,
        refetchOnReconnect: false,
        queryFn: async ({ signal }) => {
            const method = meta ?? (run.cursor ? 'nextPage' : tab === 'aggregate' ? 'aggregate' : 'find');
            const result = await api.driver.invoke<Result>(method, run.cursor ? { cursor: run.cursor } : { ...base, body: run.body }, {
                signal,
            });
            if (!meta && !signal.aborted) cursor.current = result.cursor;
            return result;
        },
    });
    useEffect(
        () => () => {
            if (cursor.current) void api.driver.invoke('closeCursor', { cursor: cursor.current }).catch(() => {});
            cursor.current = undefined;
        },
        [api],
    );
    function execute(format = false) {
        try {
            const body: unknown = JSON.parse(text);
            setInvalid(false);
            if (format) return change(pretty(body));
            if (cursor.current) void api.driver.invoke('closeCursor', { cursor: cursor.current }).catch(() => {});
            cursor.current = undefined;
            setRun((prev) => ({ body, page: 1, id: prev.id + 1 }));
        } catch {
            setInvalid(true);
        }
    }
    const errors: Record<string, string> = {
        MESSAGE_TOO_LARGE: t.large,
        CURSOR_EXPIRED: t.expired,
        INVALID_QUERY: t.invalidQuery,
        FORBIDDEN: t.denied,
    };
    const data = request.data;
    return (
        <>
            {!meta && (
                <section
                    className="composer"
                    onKeyDown={(event) => {
                        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                            event.preventDefault();
                            execute();
                        }
                    }}
                >
                    <Editor value={text} onChange={change} />
                    <div className="strip">
                        <Toolbar>
                            <Button variant="outline" onClick={() => execute(true)}>
                                {t.format}
                            </Button>
                            <Button
                                variant="outline"
                                onClick={() => {
                                    change(
                                        pretty(
                                            tab === 'aggregate'
                                                ? example
                                                : { filter: { _id: { $exists: true } }, sort: { _id: -1 }, limit: 20 },
                                        ),
                                    );
                                    setInvalid(false);
                                }}
                            >
                                {t.example}
                            </Button>
                            {invalid && <span role="alert">{t.invalid}</span>}
                        </Toolbar>
                        <Toolbar>
                            {request.isFetching && (
                                <Button variant="outline" onClick={() => void client.cancelQueries({ queryKey: key })}>
                                    {t.cancel}
                                </Button>
                            )}
                            <Button title="Ctrl / ⌘ + Enter" onClick={() => execute()}>
                                ▶ {t.run}
                            </Button>
                        </Toolbar>
                    </div>
                </section>
            )}
            {request.isFetching ? (
                <Loading>{t.loading}</Loading>
            ) : request.error ? (
                <ErrorState error={Error(errors[request.error.message] ?? request.error.message)} retry={() => execute()} />
            ) : !data ? null : meta ? (
                <Metadata data={data} tab={tab} />
            ) : (
                <Results
                    key={run.id}
                    out={data}
                    page={run.page}
                    next={(cursor) => {
                        setRun((prev) => ({ ...prev, cursor, id: prev.id + 1, page: prev.page + 1 }));
                    }}
                />
            )}
        </>
    );
}
function Metadata({ data, tab }: { data: unknown; tab: Tab }) {
    const t = useMessages(messages);
    if (tab === 'indexes')
        return (
            <div className="scroll">
                <Tree data={data} />
            </div>
        );
    const { sampleSize, fields } = data as { sampleSize: number; fields: Row[] };
    return (
        <>
            <div className="strip">
                {t.sample} · {sampleSize}
            </div>
            <DataTable
                rows={fields}
                columns={[
                    { key: 'name', title: t.field },
                    { key: 'type', title: t.type },
                    { key: 'presence', title: t.presence, render: (v) => Math.round(Number(v) * 100) + '%' },
                    { key: 'counts', title: t.counts },
                ]}
            />
        </>
    );
}
export default function App() {
    const api = useDory();
    const ctx = useDoryContext();
    const t = useMessages(messages);
    const client = useQueryClient();
    const [name, select] = useState('');
    const [filter, setFilter] = useState('');
    const [tab, setTab] = useState<Tab>('documents');
    const [hidden, hide] = useState(false);
    const [revision, bump] = useState(0);
    const saved = useQuery({ queryKey: ['selection'], staleTime: Infinity, queryFn: () => api.storage.get() });
    const [choice, choose] = useState('');
    const dbs = useQuery({
        queryKey: ['databases'],
        queryFn: ({ signal }) => api.driver.invoke<string[]>('listDatabases', {}, { signal }),
    });
    const database = choice || (dbs.data?.find((db) => db === saved.data?.database) ?? dbs.data?.[0] ?? '');
    const resources = useQuery({
        queryKey: ['resources', database],
        enabled: !!database,
        queryFn: ({ signal }) => api.driver.invoke<Resource[]>('listCollections', { database }, { signal }),
    });
    const all = resources.data ?? [];
    const preferred = undefined;
    const error = dbs.error ?? resources.error;
    const active =
        all.find((item) => item.name === name)?.name ??
        all.find((item) => item.name === saved.data?.name && database === saved.data?.database)?.name ??
        all.find((item) => item.name === preferred)?.name ??
        all[0]?.name;
    const kinds = Array.from(new Set(all.map((r) => r.kind)));
    const visible = all.filter((item) => item.name.toLowerCase().includes(filter.toLowerCase()));
    const refresh = () => {
        bump((n) => n + 1);
        void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'selection' && q.queryKey[0] !== 'result' });
    };
    return (
        <main className={hidden ? 'studio hidden' : 'studio'}>
            <header>
                <button title={t.menu} aria-label={t.menu} onClick={() => hide(!hidden)}>
                    ☰
                </button>
                <img src={icon} alt="" />
                <h1>{title}</h1>
                <small>{ctx.connectionId === 'sample' ? t.preview : ctx.connectionName}</small>
                <Button variant="outline" onClick={refresh}>
                    ↻ {t.refresh}
                </Button>
            </header>
            {!hidden && (
                <aside className="explorer">
                    <Select
                        aria-label={t.database}
                        value={database}
                        onChange={(e) => {
                            choose(e.target.value);
                            select('');
                            setFilter('');
                        }}
                    >
                        {dbs.data?.map((db) => (
                            <option key={db}>{db}</option>
                        ))}
                    </Select>
                    <Input placeholder={t.search} aria-label={t.search} value={filter} onChange={(e) => setFilter(e.target.value)} />
                    {kinds.map((kind) => {
                        const list = visible.filter((v) => v.kind === kind);
                        return list.length ? (
                            <details key={kind} open>
                                <summary>
                                    {t[kind as keyof typeof t] ?? kind} <small>{list.length}</small>
                                </summary>
                                {list.map((r) => (
                                    <button
                                        key={r.name}
                                        title={r.name}
                                        aria-pressed={r.name === active}
                                        onClick={() => {
                                            select(r.name);
                                            void api.storage.set({ name: r.name, database }).catch(() => {});
                                        }}
                                    >
                                        <span>▤</span> {r.name}
                                    </button>
                                ))}
                            </details>
                        ) : null;
                    })}
                    {error ? (
                        <ErrorState error={error} retry={refresh} />
                    ) : resources.isFetching ? (
                        <Loading />
                    ) : !visible.length ? (
                        <EmptyState>{t.empty}</EmptyState>
                    ) : null}
                </aside>
            )}
            <section className="main">
                {active && (
                    <>
                        <nav>
                            <strong title={active}>{active}</strong>
                            {tabs.map((id) => (
                                <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
                                    {t[id]}
                                </button>
                            ))}
                        </nav>
                        <Workspace
                            key={JSON.stringify([database, active, tab, revision])}
                            base={{ database, collection: active }}
                            tab={tab}
                        />
                    </>
                )}
            </section>
        </main>
    );
}
