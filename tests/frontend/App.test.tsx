import { act, waitFor, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { DoryProvider } from '@getdory/app-ui';
import App from '../../frontend/src/App';
const sent = vi.hoisted(() => vi.fn());
afterEach(() => {
    cleanup();
    sent.mockClear();
});
vi.mock('../../frontend/src/Editor', () => ({ default: () => null }));
const sidebar = vi.hoisted(() => ({
    enabled: false,
    register: vi.fn(),
}));
vi.mock('@getdory/app-sdk', () => ({
    createDoryApp: async () => ({
        app: {
            ready: async () => {},
            registerNavigation: sidebar.register,
            getContext: async () => ({ sidebarNavigation: sidebar.enabled, locale: 'en', connectionName: 'Local' }),
            onThemeChange() {},
            dispose() {},
        },
        storage: { get: async () => ({}), set: async () => {} },
        driver: {
            invoke: async (method: string, args: unknown) => {
                sent(method, args);
                if (method === 'listDatabases') return ['shop'];
                if (method === 'listCollections') return [{ name: 'orders', kind: 'collection' }];
                if (method === 'nextPage') return { rows: [{ _id: 'order-2' }], took: 1 };
                if (method === 'find' || method === 'aggregate') return { rows: [{ _id: 'order-1' }], cursor: 'more', took: 2 };
                return { rows: [{ _id: 'order-1' }], took: 2 };
            },
        },
    }),
}));
test('view a document without sending another query', async () => {
    render(
        <DoryProvider apiVersion={2}>
            <App />
        </DoryProvider>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Details 1' }));
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(sent.mock.calls.filter(([method]) => method === 'find')).toHaveLength(1);
});

test('export downloads only the visible cursor page without rerunning the query', async () => {
    render(
        <DoryProvider apiVersion={2}>
            <App />
        </DoryProvider>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Next page' }));
    await screen.findByRole('button', { name: 'Details 2' });
    await user.click(screen.getByRole('button', { name: 'Export' }));
    await user.click(screen.getByRole('button', { name: 'JSONL' }));
    expect(sent).toHaveBeenCalledWith('downloadFile', { filename: 'orders.jsonl', content: '{"_id":"order-2"}' });
    expect(sent.mock.calls.filter(([method]) => method === 'find')).toHaveLength(1);
});

test('host pages preserve the selected collection and its local query views', async () => {
    sidebar.enabled = true;
    sidebar.register.mockImplementation((_menu, _select, visible) => {
        visible(true);
        return () => {};
    });
    try {
        render(
            <DoryProvider apiVersion={2}>
                <App />
            </DoryProvider>,
        );
        await screen.findByRole('button', { name: 'Details 1' });
        await waitFor(() => expect(sidebar.register.mock.lastCall?.[0].active).toBe('collections'));
        expect(sidebar.register.mock.lastCall?.[0].items.map((item: { id: string }) => item.id)).toEqual(['collections', 'performance']);
        const user = userEvent.setup();
        const resourceTabs = () => document.querySelectorAll('.openTabs button[aria-pressed]');
        await user.click(within(document.querySelector<HTMLElement>('.workTabs')!).getByRole('button', { name: 'Duplicate' }));
        expect(resourceTabs()[1].textContent).toContain('(2)');
        await user.click(screen.getByRole('button', { name: 'Aggregations' }));
        expect(resourceTabs()).toHaveLength(2);
        expect(resourceTabs()[1].getAttribute('aria-pressed')).toBe('true');
        await user.click(resourceTabs()[0]);
        expect(screen.getByRole('button', { name: 'Documents', pressed: true })).toBeTruthy();
        await user.click(resourceTabs()[1]);
        expect(screen.getByRole('button', { name: 'Aggregations', pressed: true })).toBeTruthy();
        act(() => sidebar.register.mock.lastCall?.[1]('performance'));
        expect(resourceTabs()).toHaveLength(0);
        act(() => sidebar.register.mock.lastCall?.[1]('collections'));
        expect(resourceTabs()[1].getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByRole('button', { name: 'Aggregations', pressed: true })).toBeTruthy();
        act(() => sidebar.register.mock.lastCall?.[2](false));
        expect(screen.getByRole('button', { name: 'Collections', pressed: true })).toBeTruthy();
    } finally {
        sidebar.enabled = false;
        sidebar.register.mockReset();
    }
});
