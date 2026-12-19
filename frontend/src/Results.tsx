import { useState, useRef, useEffect } from 'react';
import { useAppLocale, useDory, Select, EmptyState } from '@getdory/app-ui';
import {
    ChevronLeft,
    ChevronRight,
    X,
    Columns3,
    ArrowUpNarrowWide,
    ArrowDownWideNarrow,
    Pin,
    PinOff,
    GitCompareArrows,
    ChartColumn,
    Braces,
    Table2,
    ListTree,
    Download,
    PanelRightOpen,
} from 'lucide-react';
import { type Draft, type Mode, type Page, type Row, typeOf, object, pretty, primitive, download, label } from './model';
import { CopyButton, Failure, Tool, useGrants, useText } from './ui';

import { ReadOnlyJson } from './Editor';
import { DocumentTree, type Action } from './DocumentTree';

function Compare({ rows }: { rows: Row[] }) {
    const t = useText(),
        locale = useAppLocale();
    const keys = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
    return (
        <div className="scroll">
            <table className="compare">
                <thead>
                    <tr>
                        <th>{t.field}</th>
                        <th>A</th>
                        <th>B</th>
                    </tr>
                </thead>
                <tbody>
                    {keys.map((key) => (
                        <tr key={key} data-changed={JSON.stringify(rows[0][key]) !== JSON.stringify(rows[1][key])}>
                            <th>{key}</th>
                            {rows.map((r, i) => (
                                <td key={i}>
                                    {object(r[key]) || Array.isArray(r[key]) ? (
                                        <DocumentTree data={r[key]} />
                                    ) : (
                                        <code>{label(r[key], locale)}</code>
                                    )}
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
function Chart({ rows, columns }: { rows: Row[]; columns: string[] }) {
    const t = useText(),
        locale = useAppLocale();
    const numeric = columns.filter((k) => rows.some((row) => typeof primitive(row[k]) === 'number'));
    const [x, setX] = useState(columns.find((k) => !numeric.includes(k) && k !== '_id') ?? columns[0]);
    const [y, setY] = useState(numeric.find((k) => !/(^id$|_id$|Id$|ID$)/.test(k)) ?? numeric[0]);
    if (!numeric.length) return <EmptyState>{t.noNumbers}</EmptyState>;
    const entries = rows.flatMap((row, i) => {
        const v = primitive(row[y]);
        return typeof v === 'number' && Number.isFinite(v) ? [{ name: label(row[x] ?? i + 1, locale), v }] : [];
    });
    const max = Math.max(1, ...entries.map(({ v }) => Math.abs(v)));
    return (
        <div className="scroll">
            <div className="line wrap strip">
                <label>
                    {t.category}
                    <Select value={x} onChange={(e) => setX(e.target.value)}>
                        {columns.map((k) => (
                            <option key={k}>{k}</option>
                        ))}
                    </Select>
                </label>
                <label>
                    {t.value}
                    <Select value={y} onChange={(e) => setY(e.target.value)}>
                        {numeric.map((k) => (
                            <option key={k}>{k}</option>
                        ))}
                    </Select>
                </label>
                <small>{t.pageOnly}</small>
            </div>
            <div className="bars">
                {entries.map(({ name, v }, i) => (
                    <div className="line" key={i}>
                        <span title={name}>{name}</span>
                        <div className="grow">
                            <i data-negative={v < 0} style={{ width: (Math.abs(v) / max) * 100 + '%' }} />
                        </div>
                        <b>{v.toLocaleString(locale)}</b>
                    </div>
                ))}
            </div>
        </div>
    );
}
const modes = [
    ['table', Table2],
    ['tree', ListTree],
    ['json', Braces],
    ['chart', ChartColumn],
] as const;
type Props = {
    page: Page;
    draft: Draft;
    patch: (v: Partial<Draft>) => void;
    start: number;
    prev?: () => void;
    next?: () => void;
    action: Action;
    stale: boolean;
};
export default function Results({ page, draft, patch, start, prev, next, action, stale }: Props) {
    const t = useText(),
        locale = useAppLocale(),
        api = useDory(),
        can = useGrants();
    const { rows, took } = page;
    const [selected, inspect] = useState<number>();
    const [rawDetails, showRaw] = useState(false);
    const [cell, focus] = useState<string>();
    const [chosen, choose] = useState<number[]>([]);
    const [panel, show] = useState<'columns' | 'export' | 'compare'>();
    const [error, warn] = useState<unknown>();
    const [busy, lock] = useState(false);
    const [scroll, position] = useState(0);
    const [height, resize] = useState(600);
    const table = useRef<HTMLDivElement>(null);
    const { mode, hidden, pinned } = draft;
    const keys = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
    const columns = [...pinned.filter((k) => keys.includes(k)), ...keys.filter((k) => !pinned.includes(k))].filter(
        (k) => !hidden.includes(k),
    );
    const row = selected === undefined ? undefined : rows[selected];
    const change = (mode: Mode) => {
        patch({ mode });
        inspect(undefined);
        show(undefined);
        position(0);
    };
    function toggle(key: string, list: 'hidden' | 'pinned') {
        const set = draft[list];
        patch({ [list]: set.includes(key) ? set.filter((k) => k !== key) : [...set, key] });
    }
    const invoke = async (job: () => Promise<void>) => {
        lock(true);
        warn(undefined);
        try {
            await job();
            show(undefined);
        } catch (e) {
            warn(e);
        } finally {
            lock(false);
        }
    };
    const name = draft.collection.replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 70) || 'result';
    function exportFile(format: string) {
        const content = download(rows, columns, format);
        return api.driver.invoke<void>('downloadFile', { filename: name + '.' + format, content });
    }
    useEffect(() => {
        const el = table.current;
        if (!el || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(() => resize(el.clientHeight));
        observer.observe(el);
        return () => observer.disconnect();
    }, [mode, panel]);
    // Each cursor page is bounded. Render only visible rows on very wide result pages.
    const virtual = columns.length > 20 || rows.length > 50;
    const from = virtual ? Math.max(0, Math.floor(scroll / 33) - 5) : 0;
    const to = virtual ? Math.min(rows.length, from + Math.ceil(height / 33) + 11) : rows.length;
    const selectedRows = chosen.map((i) => rows[i]);
    const details = (i: number, key?: string) => {
        inspect(i);
        focus(key);
    };
    return (
        <section className="resultPane">
            <div className="line strip wrap resultTools">
                {modes.map(([key, Icon]) => (
                    <Tool key={key} title={t[key]} active={key === mode} onClick={() => change(key)}>
                        <Icon />
                    </Tool>
                ))}
                {mode === 'table' && (
                    <>
                        <Tool
                            title={t.columns}
                            active={panel === 'columns'}
                            onClick={() => show(panel === 'columns' ? undefined : 'columns')}
                        >
                            <Columns3 />
                        </Tool>
                        <Tool
                            title={t.compare}
                            active={panel === 'compare'}
                            disabled={chosen.length !== 2}
                            onClick={() => show(panel === 'compare' ? undefined : 'compare')}
                        >
                            <GitCompareArrows />
                        </Tool>
                    </>
                )}
                {can('downloadFile') && (
                    <Tool title={t.export} active={panel === 'export'} onClick={() => show(panel === 'export' ? undefined : 'export')}>
                        <Download />
                    </Tool>
                )}
                <small className="end" role="status">
                    {rows.length ? (start + 1).toLocaleString(locale) + '–' + (start + rows.length).toLocaleString(locale) : '0'} {t.rows} ·{' '}
                    {took.toLocaleString(locale)} ms
                </small>
                <Tool title={t.prev} disabled={!prev} onClick={() => prev?.()}>
                    <ChevronLeft />
                </Tool>
                <Tool title={t.next} disabled={!next} onClick={() => next?.()}>
                    <ChevronRight />
                </Tool>
            </div>
            {stale && <div className="notice">{t.stale}</div>}
            {!!error && <Failure error={error} />}
            {panel === 'columns' && (
                <div className="line wrap strip colPicker">
                    {keys.map((k) => (
                        <div className="line" key={k}>
                            <label>
                                <input type="checkbox" checked={!hidden.includes(k)} onChange={() => toggle(k, 'hidden')} />
                                {k}
                            </label>
                            <Tool title={pinned.includes(k) ? t.unpin : t.pin} onClick={() => toggle(k, 'pinned')}>
                                {pinned.includes(k) ? <PinOff /> : <Pin />}
                            </Tool>
                        </div>
                    ))}
                </div>
            )}
            {panel === 'export' && (
                <div className="line wrap strip">
                    <small>{t.exportNote}</small>
                    {['csv', 'json', 'jsonl'].map((ext) => (
                        <button
                            key={ext}
                            disabled={busy || (ext === 'csv' && !columns.length)}
                            onClick={() => void invoke(() => exportFile(ext))}
                        >
                            {ext.toUpperCase()}
                        </button>
                    ))}
                </div>
            )}
            <div className="results">
                {panel === 'compare' && chosen.length === 2 ? (
                    <Compare rows={selectedRows} />
                ) : !rows.length ? (
                    <EmptyState>{t.noMatch}</EmptyState>
                ) : mode === 'table' ? (
                    <div
                        ref={table}
                        className="scroll"
                        onScroll={(e) => {
                            if (virtual) position(e.currentTarget.scrollTop);
                        }}
                    >
                        <table className="grid">
                            <thead>
                                <tr>
                                    <th>#</th>
                                    {columns.map((k) => (
                                        <th
                                            key={k}
                                            data-pin={pinned.includes(k)}
                                            style={pinned.includes(k) ? { left: 80 + columns.indexOf(k) * 170 } : undefined}
                                        >
                                            <span>{k}</span>
                                            <Tool title={t.asc + ' ' + k} onClick={() => action('asc', k)}>
                                                <ArrowUpNarrowWide />
                                            </Tool>
                                            <Tool title={t.desc + ' ' + k} onClick={() => action('desc', k)}>
                                                <ArrowDownWideNarrow />
                                            </Tool>
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {!!from && (
                                    <tr aria-hidden="true">
                                        <td colSpan={columns.length + 1} style={{ height: from * 33 }} />
                                    </tr>
                                )}
                                {rows.slice(from, to).map((item, n) => {
                                    const i = from + n;
                                    return (
                                        <tr key={i} data-selected={selected === i || chosen.includes(i)}>
                                            <td>
                                                <input
                                                    type="checkbox"
                                                    aria-label={t.compare + ' ' + (start + i + 1)}
                                                    checked={chosen.includes(i)}
                                                    disabled={!chosen.includes(i) && chosen.length === 2}
                                                    onChange={(e) =>
                                                        choose(e.target.checked ? [...chosen, i] : chosen.filter((v) => v !== i))
                                                    }
                                                />
                                                <button onClick={() => details(i)} aria-label={t.inspect + ' ' + (start + i + 1)}>
                                                    {(start + i + 1).toLocaleString(locale)} <PanelRightOpen />
                                                </button>
                                            </td>
                                            {columns.map((k) => {
                                                const value = item[k],
                                                    kind = typeOf(value);
                                                return (
                                                    <td
                                                        key={k}
                                                        data-pin={pinned.includes(k)}
                                                        style={pinned.includes(k) ? { left: 80 + columns.indexOf(k) * 170 } : undefined}
                                                    >
                                                        <button
                                                            data-kind={kind}
                                                            title={kind + ' · ' + label(value, locale).slice(0, 400)}
                                                            onClick={() => details(i, k)}
                                                        >
                                                            {label(value, locale).slice(0, 256)}
                                                        </button>
                                                    </td>
                                                );
                                            })}
                                        </tr>
                                    );
                                })}
                                {to < rows.length && (
                                    <tr aria-hidden="true">
                                        <td colSpan={columns.length + 1} style={{ height: (rows.length - to) * 33 }} />
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                ) : mode === 'chart' ? (
                    <Chart rows={rows} columns={keys} />
                ) : mode === 'json' ? (
                    <div className="rawResult">
                        <div className="line strip">
                            <b className="grow">Extended JSON</b>
                            <CopyButton text={pretty(rows)} />
                        </div>
                        <ReadOnlyJson name={t.results + ' · JSON'} value={pretty(rows)} />
                    </div>
                ) : (
                    <div className="scroll">
                        <DocumentTree data={rows} act={action} documents />
                    </div>
                )}
                {row && panel !== 'compare' && (
                    <aside className="detail">
                        <div className="line strip">
                            <b className="grow">{t.inspect}</b>
                            <button aria-pressed={!rawDetails} onClick={() => showRaw(false)}>
                                {t.tree}
                            </button>
                            <button aria-pressed={rawDetails} onClick={() => showRaw(true)}>
                                JSON
                            </button>
                            <CopyButton text={pretty(row)} />
                            <Tool title={t.close} onClick={() => inspect(undefined)}>
                                <X />
                            </Tool>
                        </div>
                        {cell && !rawDetails && (
                            <div className="cellValue">
                                <div className="line">
                                    <b>{cell}</b>
                                    <small>{typeOf(row[cell])}</small>
                                    <CopyButton text={pretty(row[cell]) ?? ''} />
                                </div>
                                <code>{label(row[cell], locale)}</code>
                                <div className="line wrap">
                                    {(['include', 'exclude', 'project'] as const).map((key) => (
                                        <button
                                            disabled={row[cell] === undefined && key !== 'project'}
                                            key={key}
                                            onClick={() => action(key, cell, row[cell])}
                                        >
                                            {t[key]}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                        {rawDetails ? (
                            <ReadOnlyJson value={pretty(row)} name={t.inspect + ' · JSON'} />
                        ) : (
                            <DocumentTree key={selected} data={row} act={action} />
                        )}
                    </aside>
                )}
            </div>
        </section>
    );
}
