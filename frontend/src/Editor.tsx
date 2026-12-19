import { useMemo, useRef } from 'react';
import { Search } from 'lucide-react';
import { QueryEditor, type QueryEditorHandle } from '@getdory/app-ui/monaco';
import { operators, initialFind } from './model';
import { useText } from './ui';

const keywords = [
    ...operators,
    ...Object.keys(initialFind),
    'from',
    'localField',
    'foreignField',
    'as',
    '$and',
    '$or',
    '$nor',
    '$not',
    '$eq',
    '$ne',
    '$gt',
    '$gte',
    '$lt',
    '$lte',
    '$in',
    '$nin',
    '$exists',
    '$type',
    '$elemMatch',
    '$size',
    '$all',
    '$regex',
    '$expr',
    '$sum',
    '$avg',
    '$min',
    '$max',
    '$first',
    '$last',
    '$push',
    '$addToSet',
    '$oid',
    '$date',
    '$numberInt',
    '$numberLong',
    '$numberDouble',
    '$numberDecimal',
];

export default function Editor({
    value,
    onChange,
    onRun,
    fields = [],
    name,
}: {
    value: string;
    onChange: (s: string) => void;
    onRun: () => void;
    fields?: string[];
    name: string;
}) {
    const suggestions = useMemo(() => [...new Set([...fields, ...keywords, ...fields.map((field) => '$' + field)])], [fields]);
    return (
        <div className="queryEditor">
            <QueryEditor value={value} onChange={onChange} onRun={onRun} suggestions={suggestions} ariaLabel={name} />
        </div>
    );
}

export function ReadOnlyJson({ value, name = 'JSON' }: { value: string; name?: string }) {
    const editor = useRef<QueryEditorHandle>(null);
    const t = useText();
    return (
        <div className="readJson">
            <button type="button" className="findJson" aria-label={t.findJson + ' · JSON'} onClick={() => editor.current?.find()}>
                <Search />
                {t.findJson}
            </button>
            <QueryEditor ref={editor} value={value} readOnly ariaLabel={name} />
        </div>
    );
}
