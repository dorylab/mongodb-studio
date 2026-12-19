import { useEffect, useState, useRef } from 'react';
import { useSidebarNavigation, useDory, useDoryContext, useAppLocale, Input, Select, Loading, EmptyState } from '@getdory/app-ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
    Bookmark,
    Clock3,
    Files,
    FolderOpen,
    History,
    PanelLeft,
    Pin,
    PinOff,
    Plus,
    Pencil,
    RefreshCw,
    Search,
    Star,
    TableProperties,
    X,
    LockKeyhole,
    Database,
} from 'lucide-react';
import { type Draft, type Namespace, newDraft, keyOf, object } from './model';
import { useGrants, Tool, Failure, useText } from './ui';
import { Overview } from './Metadata';
import Workspace from './Workspace';
import icon from './icon.png';

const grants = {
    documents: 'find',
    aggregate: 'aggregate',
    overview: 'overview',
    schema: 'inferSchema',
    indexes: 'listIndexes',
};
type Menu = keyof typeof grants;
type ResourceTab = Namespace & {
    id: number;
    name: string;
    fixed: boolean;
    view: Menu;
    selectedIndex?: string;
    drafts: Partial<Record<Draft['section'], Draft>>;
    runOnOpen?: boolean;
};
type Resource = { name: string; kind: string };
type Library = { favorites: Namespace[]; recent: Namespace[]; saved: Draft[]; database?: string; name?: string };
const blank: Library = { favorites: [], recent: [], saved: [] };
function target(v: unknown): v is Namespace {
    return object(v) && typeof v.database === 'string' && typeof v.collection === 'string';
}
function restore(stored: Record<string, unknown>): Library {
    const list = (key: string) => (Array.isArray(stored[key]) ? stored[key].filter(target) : []);
    const saved = Array.isArray(stored.saved)
        ? stored.saved.filter(
              (v): v is Draft =>
                  object(v) &&
                  typeof v.name === 'string' &&
                  (v.section === 'documents' || v.section === 'aggregate') &&
                  object(v.find) &&
                  Array.isArray(v.stages) &&
                  Array.isArray(v.pinned) &&
                  Array.isArray(v.hidden) &&
                  target(v),
          )
        : [];
    return {
        favorites: list('favorites'),
        recent: list('recent'),
        saved,
        database: typeof stored.database === 'string' ? stored.database : '',
        name: typeof stored.name === 'string' ? stored.name : '',
    };
}

export default function App() {
    const api = useDory(),
        ctx = useDoryContext(),
        t = useText(),
        locale = useAppLocale();
    const client = useQueryClient();
    const [library, update] = useState<Library>();
    const [warning, warn] = useState('');
    const [page, setPage] = useState<'collections' | 'performance'>('collections');
    const performance = page === 'performance';
    const [tabs, put] = useState<ResourceTab[]>([]);
    const [active, select] = useState<number>();
    const can = useGrants();

    const [filter, search] = useState('');
    const [hidden, hide] = useState(false);
    const [choice, choose] = useState('');
    const [history, record] = useState<(Draft & { time: number })[]>([]);
    const [panel, show] = useState<'resources' | 'saved' | 'history'>('resources');
    const [rename, edit] = useState<string>();
    const counter = useRef(0),
        started = useRef(false);
    const sequence = useRef(Promise.resolve());
    const settings = useQuery({ queryKey: ['settings'], staleTime: Infinity, queryFn: () => api.storage.get() });
    useEffect(() => {
        if (settings.data) update(restore(settings.data));
        else if (settings.isError) update(blank);
    }, [settings.data, settings.isError]);
    const store = library ?? blank;
    function persist(patch: Partial<Library>) {
        const next = { ...store, ...patch };
        if (new TextEncoder().encode(JSON.stringify(next)).length > 63000) {
            warn(t.storageFull);
            return;
        }
        update(next);
        sequence.current = sequence.current.then(() => api.storage.set(next)).catch(() => warn(t.saveFailed));
    }
    const dbs = useQuery({
        queryKey: ['databases'],
        queryFn: ({ signal }) => api.driver.invoke<string[]>('listDatabases', {}, { signal }),
    });
    const database = choice || dbs.data?.find((d) => d === store.database) || dbs.data?.[0] || '';
    const resources = useQuery({
        queryKey: ['resources', database],
        enabled: !!database && !!library,
        queryFn: ({ signal }) => api.driver.invoke<Resource[]>('listCollections', { database }, { signal }),
    });
    const all = resources.data ?? [];
    const current = tabs.find((tab) => tab.id === active);
    const error = dbs.error ?? resources.error;
    function focus(tab: ResourceTab) {
        select(tab.id);
        warn('');
        edit(undefined);
        choose(tab.database);
        if (store.database !== tab.database || store.name !== tab.collection) {
            const resource = { database: tab.database, collection: tab.collection };
            const recent = [resource, ...store.recent.filter((item) => keyOf(item) !== keyOf(tab))].slice(0, 8);
            persist({ database: tab.database, name: tab.collection, recent });
        }
        if (window.innerWidth < 720) hide(true);
    }
    function open(ns: Namespace, { draft, runOnOpen, copy }: { draft?: Draft; runOnOpen?: boolean; copy?: ResourceTab } = {}) {
        const view = copy?.view ?? draft?.section ?? sections[0];
        if (!dbs.data?.includes(ns.database) || !view || !can(grants[view])) {
            warn(t.denied);
            return;
        }
        if (tabs.length >= 8) {
            warn(t.tabLimit);
            return;
        }
        const base = copy?.name ?? draft?.name ?? ns.collection;
        let name = base;
        for (let n = 2; tabs.some((item) => item.name === name); n++) name = base + ' (' + n + ')';
        const resource = { database: ns.database, collection: ns.collection };
        const tab: ResourceTab = {
            ...resource,
            name,
            view,
            id: ++counter.current,
            fixed: false,
            runOnOpen,
            drafts:
                copy?.drafts ??
                (draft
                    ? { [draft.section]: draft }
                    : view === 'documents' || view === 'aggregate'
                      ? { [view]: { ...newDraft(resource), section: view } }
                      : {}),
        };
        put((prev) => [...prev, tab]);
        focus(tab);
    }
    function chooseResource(ns: Namespace) {
        const match = current && keyOf(current) === keyOf(ns) ? current : tabs.find((item) => keyOf(item) === keyOf(ns));
        if (match) focus(match);
        else open(ns);
    }
    function navigate(view: Menu, selectedIndex?: string) {
        if (!current || !can(grants[view])) return;
        const drafts = { ...current.drafts };
        if ((view === 'documents' || view === 'aggregate') && !drafts[view]) {
            drafts[view] = { ...newDraft({ database: current.database, collection: current.collection }), section: view };
        }
        patch(current.id, { view, drafts, selectedIndex });
    }
    function transfer(draft: Draft) {
        if (!current || !can(grants[draft.section])) return;
        // Preserve an existing query when drilling into a view that already has a draft.
        if (current.drafts[draft.section]) return open(draft, { draft, runOnOpen: draft.section === 'documents' });
        patch(current.id, {
            view: draft.section,
            drafts: { ...current.drafts, [draft.section]: draft },
            runOnOpen: draft.section === 'documents',
        });
    }
    const sections = (Object.keys(grants) as Menu[]).filter((key) => can(grants[key]));
    const pages = [
        { id: 'collections', title: t.collections, icon: 'documents' } as const,
        ...(can('performance') ? [{ id: 'performance', title: t.performance, icon: 'performance' } as const] : []),
    ];
    const hosted = useSidebarNavigation<typeof page>({ active: page, items: pages }, setPage);
    useEffect(() => {
        if (!started.current && library && all.length) {
            started.current = true;
            const collection = all.find((item) => item.name === store.name && database === store.database)?.name ?? all[0].name;
            open({ database, collection });
        }
    }, [database, library, resources.data]);
    function patch(id: number, value: Partial<ResourceTab>) {
        put((prev) => prev.map((tab) => (tab.id === id ? { ...tab, ...value } : tab)));
    }
    function close(id: number) {
        const left = tabs.filter((tab) => tab.id !== id);
        put((prev) => prev.filter((tab) => tab.id !== id));
        if (id === active) {
            if (left.length) focus(left.at(-1)!);
            else select(undefined);
        }
    }
    function save(draft: Draft) {
        const saved = [
            draft,
            ...store.saved.filter((item) => keyOf(item) !== keyOf(draft) || item.name !== draft.name || item.section !== draft.section),
        ];
        persist({ saved });
        show('saved');
        hide(false);
        search('');
    }
    function refresh() {
        void client.invalidateQueries({ predicate: (q) => ['databases', 'resources', 'meta'].includes(String(q.queryKey[0])) });
    }
    const match = (name: string) => name.toLowerCase().includes(filter.toLowerCase());
    function row(ns: Namespace, qualified = false) {
        const favorite = store.favorites.some((item) => keyOf(item) === keyOf(ns));
        return (
            <div key={keyOf(ns)} className="resource" data-active={!!current && keyOf(current) === keyOf(ns)}>
                <button className="grow" title={ns.database + '.' + ns.collection} onClick={() => chooseResource(ns)}>
                    <TableProperties />
                    <span>
                        {qualified ? ns.database + '.' : ''}
                        {ns.collection}
                    </span>
                </button>
                <Tool
                    title={favorite ? t.unfavorite : t.favorite}
                    active={favorite}
                    onClick={() =>
                        persist({ favorites: favorite ? store.favorites.filter((v) => keyOf(v) !== keyOf(ns)) : [ns, ...store.favorites] })
                    }
                >
                    <Star fill={favorite ? 'currentColor' : 'none'} />
                </Tool>
            </div>
        );
    }
    const filtered = all.filter((item) => match(item.name));
    const entries = (panel === 'saved' ? store.saved : history).filter((item) =>
        match([item.name, item.database, item.collection].join(' ')),
    );
    return (
        <main className={hidden || performance ? 'studio hidden' : 'studio'}>
            <header className="line">
                {!performance && (
                    <Tool title={t.menu} onClick={() => hide(!hidden)}>
                        <PanelLeft />
                    </Tool>
                )}
                <img src={icon} alt="" />
                <h1>MongoDB Studio</h1>
                <small className="grow">{ctx.connectionId === 'sample' ? t.preview : ctx.connectionName}</small>
                <small className="readonly">
                    <LockKeyhole />
                    {t.readonly}
                </small>
                <Tool title={t.refresh} onClick={refresh}>
                    <RefreshCw />
                </Tool>
            </header>
            {!hidden && !performance && (
                <aside className="explorer">
                    <div className="line">
                        <Database />
                        <Select
                            aria-label={t.database}
                            className="grow"
                            value={database}
                            onChange={(e) => {
                                choose(e.target.value);
                                search('');
                                show('resources');
                            }}
                        >
                            {dbs.data?.map((d) => (
                                <option key={d}>{d}</option>
                            ))}
                        </Select>
                    </div>
                    <div className="line tabs mini">
                        <button onClick={() => show('resources')} aria-pressed={panel === 'resources'}>
                            {t.resources}
                        </button>
                        <Tool title={t.saved} active={panel === 'saved'} onClick={() => show('saved')}>
                            <Bookmark />
                        </Tool>
                        <Tool title={t.history} active={panel === 'history'} onClick={() => show('history')}>
                            <History />
                        </Tool>
                    </div>
                    <div className="search line">
                        <Search />
                        <Input
                            className="grow"
                            aria-label={t.search}
                            placeholder={t.search}
                            value={filter}
                            onChange={(e) => search(e.target.value)}
                        />
                    </div>
                    <div className="scroll">
                        {panel === 'resources' ? (
                            <>
                                {(
                                    [
                                        ['favorites', store.favorites],
                                        ['recent', store.recent],
                                    ] as const
                                ).map(([key, list]) =>
                                    list.length ? (
                                        <details key={key} open={key === 'favorites'}>
                                            <summary>
                                                {t[key]} <small>{list.length}</small>
                                            </summary>
                                            {list.filter((ns) => match(ns.collection)).map((ns) => row(ns, true))}
                                        </details>
                                    ) : null,
                                )}
                                {Array.from(new Set(filtered.map((r) => r.kind))).map((kind) => (
                                    <details key={kind} open>
                                        <summary>
                                            {kind === 'view' ? t.views : kind === 'timeseries' ? t.series : t.collections}{' '}
                                            <small>{filtered.filter((r) => r.kind === kind).length}</small>
                                        </summary>
                                        {filtered.filter((r) => r.kind === kind).map((r) => row({ database, collection: r.name }))}
                                    </details>
                                ))}
                                {error ? (
                                    <Failure error={error} retry={refresh} />
                                ) : dbs.isFetching || resources.isFetching ? (
                                    <Loading />
                                ) : !filtered.length ? (
                                    <EmptyState>{t.empty}</EmptyState>
                                ) : null}
                            </>
                        ) : (
                            <>
                                <summary>{panel === 'saved' ? t.saved : t.history}</summary>
                                {entries.map((item, i) => (
                                    <div className="resource" key={i}>
                                        <button className="grow" onClick={() => open(item, { draft: item })}>
                                            {panel === 'saved' ? <Bookmark /> : <Clock3 />}
                                            <span>
                                                {item.name}
                                                <small>
                                                    {item.database}.{item.collection} · {t[item.section]}{' '}
                                                    {'time' in item && new Date(Number(item.time)).toLocaleTimeString(locale)}
                                                </small>
                                            </span>
                                        </button>
                                        {panel === 'saved' && (
                                            <Tool
                                                title={t.remove}
                                                onClick={() => persist({ saved: store.saved.filter((v) => v !== item) })}
                                            >
                                                <X />
                                            </Tool>
                                        )}
                                    </div>
                                ))}
                                {!entries.length && <EmptyState>{t.empty}</EmptyState>}
                            </>
                        )}
                    </div>
                </aside>
            )}
            <section className="main">
                {!hosted && pages.length > 1 && (
                    <nav className="line tabs">
                        {pages.map(({ id, title }) => (
                            <button key={id} aria-pressed={page === id} onClick={() => setPage(id)}>
                                {title}
                            </button>
                        ))}
                    </nav>
                )}
                {performance &&
                    (current || all.length ? (
                        <div className="work">
                            <Overview ns={current ?? { database, collection: all[0].name }} performance />
                        </div>
                    ) : (
                        <EmptyState>{t.empty}</EmptyState>
                    ))}
                {!performance && (
                    <>
                        <div className="line workTabs">
                            <div className="openTabs grow">
                                {[...tabs]
                                    .sort((a, b) => Number(b.fixed) - Number(a.fixed))
                                    .map((tab) => (
                                        <div className="line" key={tab.id} data-active={active === tab.id}>
                                            {active === tab.id && rename !== undefined ? (
                                                <Input
                                                    autoFocus
                                                    aria-label={t.rename}
                                                    maxLength={80}
                                                    value={rename}
                                                    onChange={(e) => edit(e.target.value)}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Escape') edit(undefined);
                                                        if (e.key === 'Enter') {
                                                            patch(tab.id, { name: rename.trim() || tab.name });
                                                            edit(undefined);
                                                        }
                                                    }}
                                                    onBlur={() => edit(undefined)}
                                                />
                                            ) : (
                                                <button
                                                    aria-pressed={active === tab.id}
                                                    title={tab.database + '.' + tab.collection}
                                                    onClick={() => focus(tab)}
                                                    onDoubleClick={() => edit(tab.name)}
                                                >
                                                    {tab.fixed ? <Pin /> : <FolderOpen />}
                                                    <span>{tab.name}</span>
                                                </button>
                                            )}
                                            {!tab.fixed && (
                                                <Tool title={t.closeTab + ' ' + tab.name} onClick={() => close(tab.id)}>
                                                    <X />
                                                </Tool>
                                            )}
                                        </div>
                                    ))}
                            </div>
                            {current && (
                                <>
                                    <Tool title={t.rename} onClick={() => edit(current.name)}>
                                        <Pencil />
                                    </Tool>
                                    <Tool
                                        title={current.fixed ? t.unpin : t.pin}
                                        onClick={() => patch(current.id, { fixed: !current.fixed })}
                                    >
                                        {current.fixed ? <PinOff /> : <Pin />}
                                    </Tool>
                                    <Tool title={t.duplicate} onClick={() => open(current, { copy: current })}>
                                        <Files />
                                    </Tool>
                                    <Tool title={t.addTab} onClick={() => open(current)}>
                                        <Plus />
                                    </Tool>
                                </>
                            )}
                        </div>
                        {current && (
                            <nav className="line tabs">
                                {sections.map((key) => (
                                    <button aria-pressed={current.view === key} key={key} onClick={() => navigate(key)}>
                                        {t[key]}
                                    </button>
                                ))}
                                <small className="end">
                                    {current.database}.{current.collection}
                                </small>
                            </nav>
                        )}
                        {warning && (
                            <div className="line" role="alert">
                                {warning}
                                <Tool title={t.close} onClick={() => warn('')}>
                                    <X />
                                </Tool>
                            </div>
                        )}
                        {!tabs.length && <EmptyState>{t.choose}</EmptyState>}
                    </>
                )}
                {tabs.flatMap((tab) => {
                    const views: Menu[] = [];
                    if (tab.drafts.documents) views.push('documents');
                    if (tab.drafts.aggregate) views.push('aggregate');
                    if (!performance && active === tab.id && tab.view !== 'documents' && tab.view !== 'aggregate') views.push(tab.view);
                    return views.map((view) => {
                        const visible = !performance && active === tab.id && tab.view === view;
                        const meta = view === 'documents' || view === 'aggregate' ? undefined : view;
                        const section = view === 'aggregate' ? 'aggregate' : 'documents';
                        const draft = tab.drafts[section] ?? newDraft({ database: tab.database, collection: tab.collection });
                        return (
                            <div key={tab.id + ':' + view} className="work" hidden={!visible}>
                                <Workspace
                                    draft={{ ...draft, id: tab.id, fixed: tab.fixed, name: tab.name }}
                                    meta={meta}
                                    selectedIndex={tab.selectedIndex}
                                    inspectIndex={(name) => navigate('indexes', name)}
                                    runOnOpen={tab.runOnOpen}
                                    transfer={transfer}
                                    visible={visible}
                                    collections={
                                        database === tab.database ? all.filter((r) => r.kind === 'collection').map((v) => v.name) : []
                                    }
                                    save={save}
                                    patch={(v) => patch(tab.id, { drafts: { ...tab.drafts, [section]: { ...draft, ...v } } })}
                                    remember={(d) => record((old) => [{ ...d, time: Date.now() }, ...old].slice(0, 30))}
                                />
                            </div>
                        );
                    });
                })}
            </section>
        </main>
    );
}
