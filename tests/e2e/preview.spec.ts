import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { expect, test } from '@playwright/test';

test('preview serves the App in a sandboxed frame', async ({ page }) => {
    const preview = spawn('dory-app', ['preview', '--locale', 'en', '--json'], {
        stdio: ['ignore', 'pipe', 'inherit'],
        signal: AbortSignal.timeout(85_000),
    });
    try {
        for await (const line of createInterface({ input: preview.stdout })) {
            const event = JSON.parse(line);
            if (event.event === 'error') throw Error(event.error.code);
            if (event.event !== 'ready') continue;
            await page.goto(event.data.url);
            await expect(page.frameLocator('iframe[sandbox]').getByRole('heading', { level: 1 })).toBeVisible();
            const frame = page.frameLocator('iframe[sandbox]');
            await expect(frame.locator('tbody tr')).toHaveCount(50);
            await frame.getByRole('button', { name: 'Details 1', exact: true }).click();
            await expect(frame.locator('aside.detail')).toBeVisible();
            await frame.getByRole('button', { name: /Close/ }).click();
            await frame.getByRole('button', { name: /Next page/ }).click();
            await expect(frame.locator('tbody tr')).toHaveCount(25);
            await frame.getByRole('button', { name: 'Aggregations', exact: true }).click();
            await frame.getByRole('button', { name: 'Example' }).click();
            await frame.getByRole('button', { name: /Run/ }).click();
            await expect(frame.locator('tbody tr').first()).toBeVisible();
            await page.locator('#theme').selectOption('dark');
            await page.locator('#locale').selectOption('zh');
            await expect(frame.getByRole('button', { name: '文档', exact: true })).toBeVisible();
            await expect(frame.locator('tbody tr')).toHaveCount(50);
            await frame.getByRole('button', { name: '文档', exact: true }).click();
            await expect(frame.locator('.cm-editor')).toBeVisible();
            await expect(frame.locator('tbody tr')).toHaveCount(50);
            await frame.locator('main').screenshot({ path: 'test-results/workspace.png' });
            for (const locale of ['es', 'ja', 'en']) {
                await page.locator('#locale').selectOption(locale);
                await expect(frame.locator('.dory-root')).toHaveAttribute('lang', locale);
            }
            return;
        }
        throw Error('Preview stopped before ready');
    } finally {
        preview.kill('SIGTERM');
    }
});
