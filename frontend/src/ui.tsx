import { useState, type ReactNode } from 'react';
import { useMessages, useDoryContext, Button } from '@getdory/app-ui';
import { Copy, Check } from 'lucide-react';
import { messages } from './messages';
export const useText = () => useMessages(messages);
export function useGrants() {
    const context = useDoryContext();
    return (method: string) => context.methods?.includes(method) ?? true;
}
export function Tool({
    title,
    children,
    onClick,
    active,
    disabled,
}: {
    title: string;
    children: ReactNode;
    onClick: () => void;
    active?: boolean;
    disabled?: boolean;
}) {
    return (
        <button className="tool" title={title} aria-label={title} aria-pressed={active} disabled={disabled} onClick={onClick}>
            {children}
        </button>
    );
}
export function CopyButton({ text }: { text: string }) {
    const t = useText();
    const [status, update] = useState('');
    async function copy() {
        try {
            await navigator.clipboard.writeText(text);
            update('done');
        } catch {
            const box = document.createElement('textarea');
            box.value = text;
            document.body.append(box);
            box.select();
            try {
                update(document.execCommand('copy') ? 'done' : 'fallback');
            } catch {
                update('fallback');
            } finally {
                box.remove();
            }
        }
        setTimeout(() => update((s) => (s === 'done' ? '' : s)), 1300);
    }
    return (
        <>
            <Tool title={t.copy} onClick={() => void copy()}>
                {status === 'done' ? <Check /> : <Copy />}
            </Tool>
            {status === 'fallback' && (
                <textarea
                    readOnly
                    aria-label={t.copy}
                    autoFocus
                    onFocus={(e) => e.target.select()}
                    value={text}
                    onBlur={() => update('')}
                />
            )}
        </>
    );
}
export function Failure({ error, retry }: { error: unknown; retry?: () => void }) {
    const t = useText();
    const codes: Record<string, string> = {
        MESSAGE_TOO_LARGE: t.large,
        INVALID_QUERY: t.invalidQuery,
        CURSOR_EXPIRED: t.expired,
        FORBIDDEN: t.denied,
        QUERY_TIMEOUT: t.timeout,
        CANCELLED: t.cancelled,
        AUTH_FAILED: t.denied,
    };
    const code = error instanceof Error ? error.message : String(error);
    return (
        <div role="alert" className="line">
            {codes[code] ?? t.failed}
            {retry && (
                <Button variant="outline" onClick={retry}>
                    {t.retry}
                </Button>
            )}
        </div>
    );
}
