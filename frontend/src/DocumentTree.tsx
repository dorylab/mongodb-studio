import { useState, type KeyboardEvent } from 'react';
import { useAppLocale } from '@getdory/app-ui';
import { JSONTree, type KeyPath, type StylingValue } from 'react-json-tree';
import { object, label, pretty, typeOf } from './model';
import { CopyButton, useText } from './ui';

// The library renders a range as a clickable div instead of a field label.
const itemRange: StylingValue = (style, expanded) =>
    expanded
        ? style
        : {
              ...style,
              role: 'button',
              tabIndex: 0,
              onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
                  if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      event.currentTarget.click();
                  }
              },
          };

const theme = {
    itemRange,
    base00: 'transparent',
    base03: 'var(--quiet)',
    base07: 'var(--fg)',
    base08: 'var(--quiet)',
    base09: 'var(--code-number,var(--chart-1,var(--brand)))',
    base0B: 'var(--brand)',
    base0D: 'var(--fg)',
    tree: { margin: 0, padding: 0 },
    rootNodeChildren: { listStyle: 'none' },
    nestedNodeChildren: { borderLeft: 'var(--line)', paddingLeft: '0.55em' },
};
const bson: Record<string, string> = {
    oid: 'ObjectId',
    date: 'Date',
    numberInt: 'Int32',
    numberLong: 'Int64',
    numberDecimal: 'Decimal128',
    numberDouble: 'Double',
    binary: 'Binary',
    timestamp: 'Timestamp',
    regularExpression: 'RegExp',
    minKey: 'MinKey',
    maxKey: 'MaxKey',
    symbol: 'Symbol',
    undefined: 'Undefined',
    code: 'Code',
};
function atomic(value: unknown) {
    return object(value) && Object.keys(value).length === 1 && Object.hasOwn(bson, typeOf(value));
}
export type Action = (kind: 'include' | 'exclude' | 'project' | 'asc' | 'desc', field: string, value?: unknown) => void;

export function DocumentTree({ data, act, documents = false }: { data: unknown; act?: Action; documents?: boolean }) {
    const locale = useAppLocale(),
        t = useText();
    const [selected, select] = useState('');
    if (Array.isArray(data) ? !data.length : object(data) && !Object.keys(data).length)
        return <div className="jsonTree mono">{pretty(data)}</div>;
    const title = (path: KeyPath) => {
        if (documents && path.length === 1 && Array.isArray(data)) {
            const item = data[Number(path[0])];
            return item?._id !== undefined ? label(item._id, locale) : '#' + (Number(path[0]) + 1).toLocaleString(locale);
        }
        return String(path[0] ?? '');
    };
    return (
        <div className="jsonTree mono">
            <JSONTree
                data={data}
                theme={theme}
                invertTheme={false}
                hideRoot
                collectionLimit={50}
                shouldExpandNodeInitially={(path, _data, level) => (documents ? level === 1 && Number(path[0]) === 0 : level < 2)}
                isCustomNode={atomic}
                getItemString={(_type, value, indicator) => (
                    <small>
                        {indicator} {(Array.isArray(value) ? value.length : Object.keys(value as object).length).toLocaleString(locale)}
                    </small>
                )}
                labelRenderer={(path, _type, expanded, expandable) =>
                    expandable ? (
                        <button type="button" className="jsonKey" aria-label={title(path)} aria-expanded={expanded}>
                            {title(path)}
                        </button>
                    ) : path.length ? (
                        <span>{title(path)}:</span>
                    ) : null
                }
                valueRenderer={(formatted, value, ...path) => {
                    // react-json-tree supplies leaf-first keys. Omit only the outer result row index.
                    const parts = path
                        .slice()
                        .reverse()
                        .slice(documents ? 1 : 0);
                    const field = parts.join('.');
                    const id = JSON.stringify(path);
                    const custom = atomic(value);
                    const content = custom ? (
                        <>
                            <small>{bson[typeOf(value)]}</small>
                            {label(value, locale)}
                        </>
                    ) : (
                        String(formatted)
                    );
                    if (!act || !field) return <span>{content}</span>;
                    return (
                        <>
                            <button
                                className="jsonValue"
                                type="button"
                                title={field}
                                aria-expanded={selected === id}
                                onClick={() => select(selected === id ? '' : id)}
                            >
                                {content}
                            </button>
                            {selected === id && (
                                <span className="line wrap jsonActions">
                                    <code>{field}</code>
                                    {(['include', 'exclude', 'project'] as const).map((kind) => (
                                        <button key={kind} type="button" onClick={() => act(kind, field, value)}>
                                            {t[kind]}
                                        </button>
                                    ))}
                                    <CopyButton text={pretty(value)} />
                                </span>
                            )}
                        </>
                    );
                }}
            />
        </div>
    );
}
