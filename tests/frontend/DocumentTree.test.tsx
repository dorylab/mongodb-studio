import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { DocumentTree } from '../../frontend/src/DocumentTree';

afterEach(cleanup);

test('tree paths omit the result row, preserve array indices and keep BSON scalars lossless', async () => {
    const user = userEvent.setup();
    const act = vi.fn();
    const long = { $numberLong: '9223372036854775807' };
    const doc = { _id: { $oid: '0123456789abcdef01234567' }, items: [{ id: long }] };
    render(<DocumentTree data={[doc]} documents act={act} />);
    expect(screen.getByTitle('_id').textContent).toContain('ObjectId');
    const items = screen.getByRole('button', { name: 'items' });
    items.focus();
    await user.keyboard('{Enter}');
    const element = screen.getByRole('button', { name: '0' });
    element.focus();
    await user.keyboard(' ');
    const value = screen.getByTitle('items.0.id');
    expect(value.textContent).toContain('Int64');
    expect(value.textContent).toContain(long.$numberLong);
    expect(screen.queryByText('$numberLong:')).toBeNull();
    await user.click(value);
    await user.click(screen.getByRole('button', { name: 'Include' }));
    expect(act).toHaveBeenCalledWith('include', 'items.0.id', long);
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    expect(JSON.parse(await navigator.clipboard.readText())).toEqual(long);
});

test('single-document actions keep the full nested path and value', async () => {
    const user = userEvent.setup();
    const act = vi.fn();
    const price = { $numberDecimal: '15.3500' };
    render(<DocumentTree data={{ sale: { price } }} act={act} />);
    await user.click(screen.getByTitle('sale.price'));
    await user.click(screen.getByRole('button', { name: 'Exclude' }));
    await user.click(screen.getByRole('button', { name: 'Project' }));
    expect(act.mock.calls).toEqual([
        ['exclude', 'sale.price', price],
        ['project', 'sale.price', price],
    ]);
});

test('empty objects and arrays remain visible even with the root hidden', () => {
    const { rerender, container } = render(<DocumentTree data={{}} />);
    expect(container.textContent).toBe('{}');
    rerender(<DocumentTree data={[]} />);
    expect(container.textContent).toBe('[]');
});

test('long arrays expand by keyboard and keep their real indices', async () => {
    const user = userEvent.setup();
    const act = vi.fn();
    render(<DocumentTree data={{ items: Array.from({ length: 105 }, (_, index) => index) }} act={act} />);
    expect(screen.queryByTitle('items.61')).toBeNull();
    screen.getByRole('button', { name: /46 \.\.\. 95/ }).focus();
    await user.keyboard('{Enter}');
    await user.click(screen.getByTitle('items.61'));
    await user.click(screen.getByRole('button', { name: 'Include' }));
    expect(act).toHaveBeenCalledWith('include', 'items.61', 61);
});
