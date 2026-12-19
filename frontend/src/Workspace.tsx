import { useState, useEffect, useRef, useMemo } from 'react';
import { useQueryClient, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Button, Input, Loading, Select, useDory } from '@getdory/app-ui';
import { BookmarkPlus, CodeXml, Play, RotateCcw, Square, Workflow, X } from 'lucide-react';
import {
    type Request,
    type Tab,
    type Draft,
    type Page,
    type Row,
    asPipeline,
    codeFor,
    compose,
    document,
    findFrom,
    initialFind,
    makeStage,
    fieldPaths,
    exampleStages,
    parse,
    pretty,
    request,
    stageBody,
    stagesFrom,
} from './model';
import { useGrants, Tool, Failure, useText, CopyButton } from './ui';
import { FindBuilder, Pipeline } from './Builders';
import Editor, { ReadOnlyJson } from './Editor';
import Results from './Results';
import type { Action } from './DocumentTree';
import { Indexes, SchemaView, Overview, Explain } from './Metadata';

type Props = {
    draft: Tab;
    meta?: Meta;
    selectedIndex?: string;
    transfer: (draft: Draft) => void;
    inspectIndex: (name: string) => void;
    runOnOpen?: boolean;
    visible: boolean;
    collections: string[];
    save: (d: Draft) => void;
    patch: (v: Partial<Draft>) => void;
    remember: (d: Draft) => void;
};
type Meta = 'overview' | 'schema' | 'indexes';
type Run = { id: number; req: Request };
type Probe = { method: 'explain' | 'previewStage'; kind: string; body: unknown; mode?: string; id: number };
function snapshot(tab: Tab): Draft {
    const { name, database, collection, section, find, stages, mode, hidden, pinned, raw } = tab;
    return {
        name,
        database,
        collection,
        section,
        find: section === 'documents' && raw === undefined ? find : initialFind,
        stages: section === 'aggregate' && raw === undefined ? stages : [makeStage('$match')],
        mode,
        hidden,
        pinned,
        raw,
    };
}
function tryRequest(draft: Draft) {
    try {
        return request(draft);
    } catch {
        return undefined;
    }
}
export default function Workspace({
    draft,
    patch,
    collections,
    visible,
    save,
    remember,
    meta,
    selectedIndex,
    transfer,
    inspectIndex,
    runOnOpen,
}: Props) {
    const t = useText(),
        api = useDory(),
        client = useQueryClient(),
        can = useGrants();
    const { id, section, database, collection, raw } = draft;
    const ns = { database, collection };

    const [stage, select] = useState(0);

    const [language, lang] = useState('JSON');
    const [panel, show] = useState<'save' | 'code' | 'explain'>();
    const [title, name] = useState(draft.name);
    const [warning, warn] = useState('');
    const [cancelled, stop] = useState(false);
    const [page, flip] = useState(0);
    const serial = useRef(0);
    const [run, start] = useState<Run | undefined>(() => {
        if (
            !meta &&
            section === 'documents' &&
            can('find') &&
            (runOnOpen || JSON.stringify(draft.find) === JSON.stringify(initialFind)) &&
            !draft.raw
        )
            return { id: 0, req: request(draft) };
    });
    const [probe, inspect] = useState<Probe>();
    const cursor = useRef<string | undefined>(undefined);
    function release() {
        const token = cursor.current;
        cursor.current = undefined;
        if (token) void api.driver.invoke('closeCursor', { cursor: token }).catch(() => {});
    }
    useEffect(() => () => release(), [api]);
    const resultKey = ['result', id, section, run?.id];
    const result = useInfiniteQuery({
        queryKey: resultKey,
        initialPageParam: { token: '', start: 0 },
        enabled: !!run,
        staleTime: Infinity,
        refetchOnReconnect: false,
        gcTime: 0,
        retry: false,
        maxPages: 6,
        queryFn: async ({ pageParam, signal }) => {
            if (!run) throw Error();
            const token = pageParam.token;
            const data = await api.driver.invoke<Page>(
                token ? 'nextPage' : run.req.method,
                token ? { cursor: token } : { ...ns, body: run.req.body },
                { signal, timeoutMs: 25000 },
            );
            if (signal.aborted) {
                if (data.cursor) void api.driver.invoke('closeCursor', { cursor: data.cursor }).catch(() => {});
                signal.throwIfAborted();
            }
            cursor.current = data.cursor;
            return { ...data, start: pageParam.start };
        },
        getNextPageParam: (p) => (p.cursor ? { token: p.cursor, start: p.start + p.rows.length } : undefined),
    });
    const detailKey = ['probe', id, section, probe?.id];
    const detail = useQuery({
        queryKey: detailKey,
        enabled: !!probe,
        gcTime: 0,
        staleTime: Infinity,
        retry: false,
        refetchOnReconnect: false,
        queryFn: ({ signal }) =>
            api.driver.invoke<Row>(
                probe!.method,
                { ...ns, kind: probe!.kind, body: probe!.body, mode: probe!.mode },
                { signal, timeoutMs: 25000 },
            ),
    });
    const last = run?.req.method === (section === 'documents' ? 'find' : 'aggregate') ? run : undefined;
    const list = last ? result.data?.pages : undefined;
    const current = list?.[page];
    const sampleRows = result.data?.pages[0]?.rows;
    const fields = useMemo(() => fieldPaths(sampleRows), [sampleRows]);
    const req = tryRequest(draft);
    const stale = JSON.stringify(req) !== JSON.stringify(last?.req);
    const pending = result.isFetching || detail.isFetching;
    const invalid = () => warn(t.invalid);
    function resetOutput() {
        inspect(undefined);
        show(undefined);
        stop(false);
        warn('');
    }
    function execute(next: Draft = draft) {
        const query = tryRequest(next);
        if (!query) return invalid();
        release();
        resetOutput();
        flip(0);
        start({ id: ++serial.current, req: query });
        remember(snapshot({ ...draft, ...next }));
    }
    function cancel() {
        void client.cancelQueries({ queryKey: resultKey });
        void client.cancelQueries({ queryKey: detailKey });
        release();
        inspect(undefined);
        stop(true);
    }
    function explain(mode = 'queryPlanner') {
        if (!req) return invalid();
        warn('');
        stop(false);
        show('explain');
        inspect({ id: ++serial.current, method: 'explain', kind: req.method, body: req.body, mode });
    }
    function preview() {
        try {
            const body = stageBody(draft.stages.slice(0, stage + 1));
            resetOutput();
            inspect({ id: ++serial.current, method: 'previewStage', kind: 'aggregate', body });
        } catch {
            invalid();
        }
    }
    function edit(change: Partial<Draft>) {
        warn('');
        inspect(undefined);
        patch(change);
    }
    function builder() {
        if (raw === undefined) return draft;
        const value = parse(raw);
        return { ...draft, raw: undefined, ...(section === 'documents' ? { find: findFrom(value) } : { stages: stagesFrom(value) }) };
    }
    function toggleRaw() {
        try {
            if (raw !== undefined) {
                const parsed = builder();
                edit({ find: parsed.find, stages: parsed.stages, raw: undefined });
                select(0);
            } else {
                if (section === 'aggregate' && draft.stages.some((s) => !s.enabled)) {
                    warn(t.disabledSteps);
                    return;
                }
                edit({ raw: pretty(request(draft).body) });
            }
        } catch {
            invalid();
        }
    }
    function pipeline() {
        try {
            const stages = asPipeline(builder().find);
            transfer({ ...draft, find: builder().find, section: 'aggregate', stages, raw: undefined });
        } catch {
            invalid();
        }
    }
    function applyFind(filter: string, term: Row) {
        try {
            const find = { ...builder().find, filter: compose(filter, term), skip: '' };
            const next = { ...draft, find, section: 'documents' as const, raw: undefined };
            transfer(next);
        } catch {
            invalid();
        }
    }
    const action: Action = (kind, field, value) => {
        try {
            const query = builder();
            if (section === 'aggregate') {
                const extra =
                    kind === 'project'
                        ? makeStage('$project', { [field]: 1 })
                        : kind === 'asc' || kind === 'desc'
                          ? makeStage('$sort', { [field]: kind === 'asc' ? 1 : -1 })
                          : makeStage('$match', { [field]: { [kind === 'include' ? '$eq' : '$ne']: value } });
                edit({ stages: [...query.stages, extra], raw: undefined });
                select(query.stages.length);
            } else {
                const find = { ...query.find, skip: '' };
                if (kind === 'project') find.projection = JSON.stringify({ ...document(find.projection), [field]: 1 });
                else if (kind === 'asc' || kind === 'desc') find.sort = JSON.stringify({ [field]: kind === 'asc' ? 1 : -1 });
                else find.filter = compose(find.filter, { [field]: { [kind === 'include' ? '$eq' : '$ne']: value } });
                edit({ find, raw: undefined });
            }
        } catch {
            invalid();
        }
    };
    function store() {
        if (!title.trim() || !req) return invalid();
        save({ ...snapshot(draft), name: title.trim() });
        show(undefined);
    }
    const onRun = () => {
        if (!pending && req) execute();
    };
    const shared = { draft, patch: edit, fields, invalid, onRun };
    const previewData = detail.data as { input?: Row[]; output?: Row[] } | undefined;
    return (
        <>
            {warning && (
                <div role="alert" className="line">
                    {warning}
                    <Tool title={t.close} onClick={() => warn('')}>
                        <X />
                    </Tool>
                </div>
            )}
            {meta === 'schema' ? (
                <SchemaView
                    ns={ns}
                    filter={
                        section === 'documents' && req && !Array.isArray(req.body) ? JSON.stringify(req.body.filter) : draft.find.filter
                    }
                    apply={applyFind}
                />
            ) : meta === 'indexes' ? (
                <Indexes ns={ns} selected={selectedIndex} />
            ) : meta ? (
                <Overview ns={ns} performance={false} />
            ) : (
                <>
                    <section
                        className="composer"
                        onKeyDown={(e) => {
                            if (!(e.ctrlKey || e.metaKey) || e.key !== 'Enter' || e.nativeEvent.isComposing || e.repeat) return;
                            if (e.target instanceof Element && e.target.closest('.readJson, .monaco-editor')) return;
                            e.preventDefault();
                            onRun();
                        }}
                    >
                        <div className="line strip wrap commands">
                            <button aria-pressed={raw === undefined} onClick={() => raw !== undefined && toggleRaw()}>
                                {section === 'documents' ? 'Find' : t.builder}
                            </button>
                            <button aria-pressed={raw !== undefined} onClick={() => raw === undefined && toggleRaw()}>
                                EJSON
                            </button>
                            {raw !== undefined && (
                                <button
                                    onClick={() => {
                                        try {
                                            edit({ raw: pretty(parse(raw)) });
                                        } catch {
                                            invalid();
                                        }
                                    }}
                                >
                                    {t.format}
                                </button>
                            )}
                            {section === 'documents' && can('aggregate') && (
                                <button disabled={!req} onClick={pipeline}>
                                    <Workflow />
                                    {t.toPipeline}
                                </button>
                            )}
                            {section === 'aggregate' && (
                                <button
                                    onClick={() => {
                                        edit({
                                            raw: undefined,
                                            stages: exampleStages(
                                                client.getQueriesData<{ pages: Page[] }>({ queryKey: ['result', id, 'documents'] })[0]?.[1]
                                                    ?.pages[0]?.rows ?? [],
                                            ),
                                        });
                                        select(0);
                                    }}
                                >
                                    {t.example}
                                </button>
                            )}
                            <Tool
                                title={t.reset}
                                onClick={() => {
                                    resetOutput();
                                    select(0);
                                    edit({
                                        raw: undefined,
                                        ...(section === 'documents' ? { find: initialFind } : { stages: [makeStage('$match')] }),
                                    });
                                }}
                            >
                                <RotateCcw />
                            </Tool>
                            <div className="grow" />
                            <Tool
                                title={t.save}
                                active={panel === 'save'}
                                onClick={() => {
                                    name(draft.name);
                                    show(panel === 'save' ? undefined : 'save');
                                }}
                            >
                                <BookmarkPlus />
                            </Tool>
                            <Tool title={t.code} active={panel === 'code'} onClick={() => show(panel === 'code' ? undefined : 'code')}>
                                <CodeXml />
                            </Tool>
                            {can('explain') && (
                                <Button variant="outline" disabled={pending || !req} onClick={() => explain()}>
                                    Explain
                                </Button>
                            )}
                            {pending ? (
                                <Button variant="outline" onClick={cancel}>
                                    <Square />
                                    {t.cancel}
                                </Button>
                            ) : (
                                <Button disabled={!req} className="run" title="⌘/Ctrl + Enter" onClick={() => execute()}>
                                    <Play />
                                    {t.run}
                                </Button>
                            )}
                        </div>
                        {!req && !warning && (
                            <small role="status" className="notice">
                                {t.invalid}
                            </small>
                        )}
                        {panel === 'save' && (
                            <div className="line strip">
                                <Input
                                    className="grow"
                                    aria-label={t.name}
                                    required
                                    maxLength={80}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            store();
                                        }
                                    }}
                                    value={title}
                                    onChange={(e) => name(e.target.value)}
                                />
                                <small>{t.replace}</small>
                                <Button disabled={!req || !title.trim()} onClick={store}>
                                    {t.save}
                                </Button>
                            </div>
                        )}
                        {panel === 'code' && req && (
                            <div className="line strip codeBox">
                                <Select aria-label={t.code} value={language} onChange={(e) => lang(e.target.value)}>
                                    {['JSON', 'Node.js', 'Python'].map((k) => (
                                        <option key={k}>{k}</option>
                                    ))}
                                </Select>
                                {language === 'JSON' ? (
                                    <ReadOnlyJson value={codeFor(draft, language)} name={t.code} />
                                ) : (
                                    <pre className="grow">{codeFor(draft, language)}</pre>
                                )}
                                <CopyButton text={codeFor(draft, language)} />
                            </div>
                        )}
                        {raw !== undefined ? (
                            <Editor onRun={onRun} name="Extended JSON" fields={fields} value={raw} onChange={(raw) => edit({ raw })} />
                        ) : section === 'documents' ? (
                            <FindBuilder {...shared} />
                        ) : (
                            <Pipeline
                                {...shared}
                                index={stage}
                                select={(i) => {
                                    select(i);
                                    inspect(undefined);
                                }}
                                collections={collections}
                                preview={preview}
                                canPreview={can('previewStage')}
                            />
                        )}
                    </section>
                    {cancelled && (
                        <div className="notice">
                            {t.cancelled} <button onClick={() => execute()}>{t.retry}</button>
                        </div>
                    )}
                    {probe ? (
                        <div className="probe">
                            <div className="line strip wrap">
                                {probe.method === 'explain' ? (
                                    <>
                                        <b>{probe.mode}</b>
                                        <button disabled={pending || !req} onClick={() => explain('executionStats')}>
                                            {t.executeStats}
                                        </button>
                                        <small>{t.statsNote}</small>
                                    </>
                                ) : (
                                    <small>{t.previewNote}</small>
                                )}
                                <button className="end" onClick={() => inspect(undefined)}>
                                    {t.results}
                                    <X />
                                </button>
                            </div>
                            {detail.isFetching ? (
                                <Loading />
                            ) : detail.isError ? (
                                <Failure error={detail.error} retry={() => void detail.refetch()} />
                            ) : (
                                detail.data &&
                                (probe.method === 'explain' ? (
                                    <Explain data={detail.data} index={can('listIndexes') ? inspectIndex : undefined} />
                                ) : (
                                    <div className="split">
                                        {(['input', 'output'] as const).map((key) => (
                                            <div className="scroll" key={key}>
                                                <b>
                                                    {t[key]} · {previewData?.[key]?.length}
                                                </b>
                                                <ReadOnlyJson value={pretty(previewData?.[key] ?? [])} name={t[key]} />
                                            </div>
                                        ))}
                                    </div>
                                ))
                            )}
                        </div>
                    ) : (
                        <>
                            {result.isFetching && <Loading />}
                            {result.error && <Failure error={result.error} retry={() => execute()} />}
                            {current && last ? (
                                <Results
                                    key={last.id + '-' + current.start}
                                    page={current}
                                    start={current.start}
                                    draft={draft}
                                    patch={patch}
                                    stale={stale}
                                    prev={!pending && page > 0 ? () => flip(page - 1) : undefined}
                                    next={
                                        !pending && list && page + 1 < list.length
                                            ? () => flip(page + 1)
                                            : !cancelled && !pending && result.hasNextPage
                                              ? () =>
                                                    void result.fetchNextPage().then((r) => {
                                                        if (!r.error && r.data) flip(r.data.pages.length - 1);
                                                    })
                                              : undefined
                                    }
                                    action={action}
                                />
                            ) : (
                                !pending && !result.error && visible && <div className="notice">{t.runHint}</div>
                            )}
                        </>
                    )}
                </>
            )}
        </>
    );
}
