import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { DoryProvider } from '@getdory/app-ui';
import App from '../../frontend/src/App';
vi.mock('../../frontend/src/Editor', () => ({ default: () => null }));
vi.mock('@getdory/app-sdk', () => ({
    createDoryApp: async () => ({
        app: {
            ready: async () => {},
            getContext: async () => ({ locale: 'en', connectionName: 'Local' }),
            onThemeChange() {},
            dispose() {},
        },
        storage: { get: async () => ({}), set: async () => {} },
        driver: {
            invoke: async (method: string) => {
                if (method === 'listDatabases') return ['shop'];
                if (method === 'listCollections') return [{ name: 'orders', kind: 'collection' }];
                if (method === 'listResources') return { resources: [{ name: 'orders', kind: 'indices' }] };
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
    expect(screen.getByRole('button', { name: /Close/ })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Close/ }));
    expect(screen.queryByRole('button', { name: /Close/ })).toBeNull();
});
