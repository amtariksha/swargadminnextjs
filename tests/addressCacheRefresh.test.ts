/**
 * A customer's address list is cached under the id the page passed: the
 * customer page uses the string from its URL, the order forms a number.
 * Saving an address has to refresh both, or the customer page keeps showing
 * the old list and staff add the same address twice.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { useAddAddress, useDeleteAddress, useUpdateAddress } from '@/hooks/useData';

const post = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
    ...await importOriginal<typeof import('@/lib/api')>(),
    POST: post,
}));

type AddressMutation = ReturnType<typeof useAddAddress>;

const CUSTOMER_PAGE_LIST = ['user-addresses', '501'];
const ORDER_FORM_LIST = ['user-addresses', 501];

/** Runs the hook's mutation against a client that has both lists cached. */
async function saveWith(useAddressMutation: () => AddressMutation, body: Record<string, unknown>): Promise<QueryClient> {
    const client = new QueryClient();
    client.setQueryData(CUSTOMER_PAGE_LIST, []);
    client.setQueryData(ORDER_FORM_LIST, []);
    let save: AddressMutation['mutateAsync'] | undefined;
    const Probe = () => {
        save = useAddressMutation().mutateAsync;
        return null;
    };
    renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Probe)));
    await save?.(body);
    return client;
}

describe('address lists after a change', () => {
    it.each([
        ['adding', useAddAddress, { user_id: 501, name: 'Test Customer' }],
        ['editing', useUpdateAddress, { id: 88, user_id: 501, name: 'Test Customer' }],
        ['deleting', useDeleteAddress, { id: 88 }],
    ])('refreshes the customer page and the order forms after %s an address', async (_case, useAddressMutation, body) => {
        post.mockReset().mockResolvedValue({ response: 200 });
        const client = await saveWith(useAddressMutation, body);
        expect(post).toHaveBeenCalledTimes(1);
        expect(client.getQueryState(CUSTOMER_PAGE_LIST)?.isInvalidated).toBe(true);
        expect(client.getQueryState(ORDER_FORM_LIST)?.isInvalidated).toBe(true);
    });
});
