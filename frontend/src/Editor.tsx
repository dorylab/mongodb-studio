import { useEffect, useRef } from 'react';
import { EditorView, basicSetup } from 'codemirror';
import { json, jsonParseLinter } from '@codemirror/lang-json';
import { linter } from '@codemirror/lint';
export default function Editor({ value, onChange }: { value: string; onChange: (s: string) => void }) {
    const mount = useRef<HTMLDivElement>(null);
    const editor = useRef<EditorView | null>(null);
    useEffect(() => {
        const view = new EditorView({
            parent: mount.current!,
            extensions: [
                basicSetup,
                json(),
                linter(jsonParseLinter()),
                EditorView.lineWrapping,
                EditorView.updateListener.of((u) => {
                    if (u.docChanged) onChange(u.state.doc.toString());
                }),
            ],
        });
        editor.current = view;
        return () => {
            view.destroy();
            editor.current = null;
        };
    }, [onChange]);
    useEffect(() => {
        const view = editor.current;
        if (view && view.state.doc.toString() !== value) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
    }, [value]);
    return <div ref={mount} className="editor" />;
}
