import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppActions } from '@/components/desk/actions/AppActions';
import type { DeskActionContext, DeskActionPlacement } from '@/lib/desk/action-context';
import { NEXT_MORNING_FOLLOW_UP_HHMM } from '@/lib/desk/constants';
import { ticketActionBody } from '@/lib/desk/contracts';
import {
    buildAppLinkBody, buildAppOrderBody, buildSubscriptionBody, deskPageHref, deskReturnPlan, parseDeskReturn,
    pickAppLinkReply, readChatSendResult, readDeskReturn, recordAndReturn, subscriptionChanges,
    type DeskReturnResult,
} from '@/lib/desk/desk-return';

const T = '3f0c2a5e-8b1d-4c3e-9f2a-1b2c3d4e5f60';
const C = '9b2f4c1a-6d3e-4f5a-8b7c-0d1e2f3a4b5c';
const M = '5a6b7c8d-1e2f-4a3b-9c4d-5e6f7a8b9c0d';
const S = '2026-10-17T10:42:11.123456+00:00';
const S_ENCODED = '2026-10-17T10%3A42%3A11.123456%2B00%3A00';
const N1 = new Date('2026-10-17T18:29:59Z'); // IST 17 Oct 23:59:59
const N2 = new Date('2026-10-17T18:30:00Z'); // IST 18 Oct 00:00
const RET = { ticketId: T, seen: S };
const parse = (query: string) => parseDeskReturn(new URLSearchParams(query));
const passes = (body: unknown) => ticketActionBody.safeParse(body).success;

describe('parseDeskReturn', () => {
    it.each([
        ['R1', `desk_ticket=${T}&desk_seen=${S_ENCODED}`, S],
        ['R2', `desk_ticket=${T}&desk_seen=`, null],
        ['R3', `desk_ticket=${T}`, null],
        ['R4 unencoded plus', `desk_ticket=${T}&desk_seen=${S}`, null],
        ['R5 date only', `desk_ticket=${T}&desk_seen=2026-10-17`, null],
        ['R6', `desk_ticket=${T}&desk_seen=2026-10-17T10%3A42%3A11Z`, '2026-10-17T10:42:11Z'],
        ['R9 full new-order query', `user_id=501&desk_ticket=${T}&desk_seen=${S_ENCODED}`, S],
    ])('%s', (_name, query, seen) => {
        expect(parse(query)).toEqual({ ticketId: T, seen });
    });

    it.each([`desk_seen=${S_ENCODED}`, 'user_id=5', '', 'desk_ticket=abc', 'desk_ticket=', 'desk_ticket=41'])(
        'R7/R8 %j is not a Desk link', (query) => { expect(parse(query)).toBeNull(); },
    );

    it('R10 readDeskReturn is null without a window', () => { expect(readDeskReturn()).toBeNull(); });
});

describe('deskPageHref', () => {
    const h1 = deskPageHref({ page: 'new_order', userId: 501 }, T, S);
    const h2 = deskPageHref({ page: 'edit_order', orderId: 27486 }, T, null);
    it('H1 and H2 build the two links', () => {
        expect(h1).toBe(`/orders/new?user_id=501&desk_ticket=${T}&desk_seen=${S_ENCODED}`);
        expect(h2).toBe(`/orders/27486?desk_ticket=${T}&desk_seen=`);
    });
    it('H3 and H4 round-trip byte for byte', () => {
        expect(parse(h1.split('?')[1])).toEqual({ ticketId: T, seen: S });
        expect(parse(h2.split('?')[1])).toEqual({ ticketId: T, seen: null });
    });
});

const B = {
    qty: 2, order_amount: 128, status: 1, order_status: 0, subscription_type: 3,
    start_date: '2026-10-01', end_date: null, address_id: 55,
};
const D1 = { id: 7, qty: 2, order_amount: 128, status: 1, order_status: 0, start_date: '2026-10-01', address_id: 55 };
const D2 = { ...D1, qty: 3, order_amount: 192 };

describe('subscriptionChanges', () => {
    it.each<[string, Record<string, unknown> | null, Record<string, unknown>, string[]]>([
        ['D1', B, D1, ['no_change']],
        ['D2', B, D2, ['qty', 'order_amount']],
        ['D3', B, { ...D1, order_status: 1 }, ['order_status']],
        ['D4', B, { ...D1, end_date: '' }, ['no_change']],
        ['D5', B, { ...D1, end_date: '2026-12-31' }, ['end_date']],
        ['D6', B, { ...D1, subscription_type: 4 }, ['subscription_type']],
        ['D7', { ...B, start_date: '2026-10-01T00:00:00.000Z' }, D1, ['no_change']],
        ['D8', { ...B, qty: '2' }, D1, ['no_change']],
        ['D9', B, { ...D1, address_id: Number.NaN }, ['address_id']],
        ['D10', null, { id: 7, qty: 2 }, ['qty']],
        ['D11 fixed order', B, { id: 7, address_id: 9, qty: 5 }, ['qty', 'address_id']],
        ['D12 id is never a change', B, { id: 7 }, ['no_change']],
    ])('%s', (_name, before, payload, expected) => {
        expect(subscriptionChanges(before, payload)).toEqual(expected);
    });
});

const SAVED = { orderId: '27486' as unknown, productId: 12 as unknown, subscriptionType: 3 as unknown, startDate: '2026-10-18' as unknown, orderAmount: 64 as unknown };
const O1 = {
    client_action_id: C, seen_inbound_at: S, resolve: true, action_type: 'app_order_created', ref_type: 'order',
    ref_id: '27486', amount: 64,
    data: { order_id: 27486, product_id: 12, subscription_type: 3, start_date: '2026-10-18', affects_tomorrow: true },
};
const order = (change: Partial<typeof SAVED> = {}, now = N1, ret: { ticketId: string; seen: string | null } = RET) =>
    buildAppOrderBody(ret, { ...SAVED, ...change }, { clientActionId: C, now });

describe('buildAppOrderBody', () => {
    it('O1 builds the exact body', () => {
        expect(order()).toEqual(O1);
        expect(passes(order())).toBe(true);
    });
    it.each([
        ['O2', '2026-10-19', N1, '2026-10-19', false],
        ['O3', '2026-10-19', N2, '2026-10-19', true],
        ['O4', '2026-10-20', N2, '2026-10-20', false],
        ['O5 past', '2026-10-17', N1, '2026-10-17', true],
        ['O6 empty', '', N1, null, true],
        ['O7 impossible date', '2026-02-30', N1, null, true],
    ])('%s start date and the tomorrow rule', (_name, startDate, now, start, affects) => {
        const body = order({ startDate }, now);
        expect(body?.data).toMatchObject({ start_date: start, affects_tomorrow: affects });
        expect(passes(body)).toBe(true);
    });
    it.each([27486, ' 27486 '])('O8/O9 order id %j', (orderId) => { expect(order({ orderId })).toEqual(O1); });
    it.each([null, '0', 'abc', 1.5, '12345678901234567890'])('O10 order id %j is refused', (orderId) => {
        expect(order({ orderId })).toBeNull();
    });
    it.each([0, undefined])('O11 product id %j is refused', (productId) => { expect(order({ productId })).toBeNull(); });
    it.each([[0.1 * 3, 0.3], [99.999, 100], [0, 0]])('O12-O14 amount %d becomes %d', (orderAmount, amount) => {
        expect(order({ orderAmount })?.amount).toBe(amount);
        expect(passes(order({ orderAmount }))).toBe(true);
    });
    it.each([-1, Number.NaN, 1_000_001, '64'])('O15 amount %j is refused', (orderAmount) => {
        expect(order({ orderAmount })).toBeNull();
    });
    it.each([[1, 1], [2, 2], [4, 4], [5, null], [0, null], [null, null]])('O16/O17 type %j becomes %j', (subscriptionType, type) => {
        expect(order({ subscriptionType })?.data.subscription_type).toBe(type);
    });
    it('O18 keeps a null token', () => {
        const body = order({}, N1, { ticketId: T, seen: null });
        expect(body?.seen_inbound_at).toBeNull();
        expect(passes(body)).toBe(true);
    });
    it('O19 makes its own client action id', () => {
        const body = buildAppOrderBody(RET, SAVED, { now: N1 });
        expect(body?.client_action_id).toMatch(/^[0-9a-f-]{36}$/);
        expect(passes(body)).toBe(true);
    });
});

describe('buildSubscriptionBody', () => {
    const build = (orderId: unknown, payload: Record<string, unknown>, seen: string | null = S) =>
        buildSubscriptionBody({ ticketId: T, seen }, { orderId, before: B, payload }, { clientActionId: C });
    it('U1 builds the exact body', () => {
        expect(build('27486', D2)).toEqual({
            client_action_id: C, seen_inbound_at: S, resolve: true, action_type: 'subscription_updated',
            ref_type: 'order_update', ref_id: `order:27486:${C}`, amount: null,
            data: { order_id: 27486, changes: ['qty', 'order_amount'], affects_tomorrow: true },
        });
        expect(passes(build('27486', D2))).toBe(true);
    });
    it('U2 and U4', () => {
        expect(build('27486', D1)?.data.changes).toEqual(['no_change']);
        expect(build('27486', D1, null)?.seen_inbound_at).toBeNull();
        expect(passes(build('27486', D1, null))).toBe(true);
    });
    it.each(['x', undefined, '0'])('U3 order id %j is refused', (orderId) => { expect(build(orderId, D1)).toBeNull(); });
});

describe('buildAppLinkBody', () => {
    it('L1 and L2 send no hold', () => {
        const body = buildAppLinkBody(S, M, { clientActionId: C });
        expect(body).toEqual({
            client_action_id: C, seen_inbound_at: S, resolve: false, action_type: 'app_link_sent',
            ref_type: 'message', ref_id: M, amount: null, data: { message_id: M },
        });
        expect(passes(body)).toBe(true);
        expect(buildAppLinkBody(null, M, { clientActionId: C })?.seen_inbound_at).toBeNull();
    });
    it.each(['abc', null, 42])('L3 message id %j is refused', (id) => { expect(buildAppLinkBody(S, id)).toBeNull(); });
});

describe('pickAppLinkReply', () => {
    it.each<[string, unknown, string | null]>([
        ['Q1 empty', [], null], ['Q1 null', null, null], ['Q1 object', {}, null], ['Q1 text', 'x', null],
        ['Q2', [{ title: 'Greeting', body: 'Hi', shortcut: 'hi' }, { title: 'Download', body: 'Get the app: X', shortcut: 'applink' }], 'Get the app: X'],
        ['Q3', [{ title: 'D', body: 'B1', shortcut: '/AppLink' }], 'B1'],
        ['Q4', [{ title: 'D', body: 'B2', shortcut: 'app' }], 'B2'],
        ['Q5', [{ title: 'App link (Android)', body: 'B3' }], 'B3'],
        ['Q6 shortcut beats title', [{ title: 'App link', body: 'T1' }, { title: 'Other', body: 'S1', shortcut: 'applink' }], 'S1'],
        ['Q7 blank body', [{ title: 'App link', body: '   ', shortcut: 'applink' }], null],
        ['Q8', [{ title: 'Apply now', body: 'B4', shortcut: 'apply' }], null],
    ])('%s', (_name, replies, expected) => { expect(pickAppLinkReply(replies)).toBe(expected); });
});

describe('readChatSendResult', () => {
    it('W1 sent', () => { expect(readChatSendResult(200, { id: M, status: 'sent' })).toEqual({ ok: true, messageId: M }); });
    it.each<[string, number, unknown, string]>([
        ['W2', 200, { id: M, status: 'failed', failureReason: 'MSG91 error: 24 hour window closed' }, 'WhatsApp did not accept the message (MSG91 error: 24 hour window closed). Nothing was recorded.'],
        ['W3', 200, { id: M, status: 'failed' }, 'WhatsApp did not accept the message (no reason given). Nothing was recorded.'],
        ['W4', 400, { error: 'No integrated number configured.' }, 'WhatsApp send failed (No integrated number configured.). Nothing was recorded.'],
        ['W5', 500, null, 'WhatsApp send failed (HTTP 500). Nothing was recorded.'],
        ['W6', 401, { error: 'Unauthorized' }, 'WhatsApp send failed (Unauthorized). Nothing was recorded.'],
        ['W7 no id', 200, { status: 'sent' }, 'WhatsApp send returned no message id. Nothing was recorded.'],
        ['W7 bad id', 200, { id: 'abc', status: 'sent' }, 'WhatsApp send returned no message id. Nothing was recorded.'],
        ['W8 long reason', 200, { id: M, status: 'failed', failureReason: 'x'.repeat(500) }, `WhatsApp did not accept the message (${'x'.repeat(200)}). Nothing was recorded.`],
    ])('%s', (_name, status, body, text) => { expect(readChatSendResult(status, body)).toEqual({ ok: false, text }); });
});

const done = (outcome: string, fellBack: string | null) => ({
    kind: 'done', fellBack, response: { ticket: { id: T, ticket_no: 41 }, action: { id: 1 }, outcome, replayed: false, flagged: null },
}) as unknown as DeskReturnResult;
const failed = (code: string | null, message: string | null) => ({ kind: 'failed', code, message }) as unknown as DeskReturnResult;
const notRecorded = (what: string, why: string) =>
    `${what} was saved, but Desk could not record it on the ticket (${why}). Open the ticket and resolve it there.`;

describe('deskReturnPlan', () => {
    const ORDER = 'app_order_created' as const;
    const SUB = 'subscription_updated' as const;
    const conflict = { kind: 'conflict', ticket: { id: T, ticket_no: 41 } } as unknown as DeskReturnResult;
    it.each<[string, typeof ORDER | typeof SUB | null, DeskReturnResult, string, string, string]>([
        ['P1', ORDER, done('resolved', null), '/desk?ticket=41', 'success', 'The new order is recorded on ticket #41 and the ticket is closed.'],
        ['P2', SUB, done('held', null), '/desk?ticket=41', 'warning', `The subscription change is recorded on ticket #41. Tomorrow's delivery list was already generated, so the ticket is on hold until ${NEXT_MORNING_FOLLOW_UP_HHMM} tomorrow to check the delivery.`],
        ['P3', ORDER, done('recorded', null), '/desk?ticket=41', 'success', 'The new order is recorded on ticket #41.'],
        ['P4', ORDER, done('recorded', 'category_required'), '/desk?ticket=41', 'warning', 'The new order is recorded on ticket #41, but the ticket is still open: Pick a category first. Then resolve it.'],
        ['P5', SUB, done('recorded', 'delivery_link_required'), '/desk?ticket=41', 'warning', 'The subscription change is recorded on ticket #41, but the ticket is still open: Say whether a delivery matches. Then resolve it.'],
        ['P6', ORDER, conflict, '/desk?ticket=41', 'warning', 'The new order is recorded on ticket #41, but the customer wrote again. Read the new message, then resolve the ticket.'],
        ['P7', ORDER, failed('ui_disabled', 'x'), '/desk', 'error', notRecorded('The new order', 'Desk is switched off')],
        ['P8', SUB, failed('internal_error', 'Network error'), '/desk', 'error', notRecorded('The subscription change', 'Network error')],
        ['P9', ORDER, failed(null, null), '/desk', 'error', notRecorded('The new order', 'unknown error')],
        ['P10', null, failed(null, 'the saved record could not be read'), '/desk', 'error', notRecorded('The change', 'the saved record could not be read')],
    ])('%s', (_name, actionType, result, href, tone, text) => {
        expect(deskReturnPlan(actionType, result)).toEqual({ href, tone, text });
    });
});

describe('recordAndReturn', () => {
    const fetchMock = vi.fn();
    const router = { push: vi.fn(), replace: vi.fn() };
    const ok = (outcome: string) => [200, { ok: true, data: { ticket: { id: T, ticket_no: 41 }, action: { id: 1 }, outcome, replayed: false, flagged: null } }] as const;
    const refuse = (status: number, code: string, data?: unknown) => [status, { ok: false, error: { code, message: 'boom' }, data }] as const;
    const answers = (...list: ReadonlyArray<readonly [number, unknown]>) => {
        for (const [status, body] of list) fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
    };
    const sent = (call: number) => JSON.parse((fetchMock.mock.calls[call][1] as RequestInit).body as string) as unknown;
    const run = (body = order()) => recordAndReturn(RET, body, router);

    beforeEach(() => { vi.stubGlobal('fetch', fetchMock); });
    afterEach(() => { vi.unstubAllGlobals(); fetchMock.mockReset(); router.push.mockReset(); router.replace.mockReset(); });

    it('G1 leaves the page before it posts, then opens the ticket', async () => {
        answers(ok('resolved'));
        await run();
        expect(router.push.mock.calls).toEqual([['/desk']]);
        expect(router.push.mock.invocationCallOrder[0]).toBeLessThan(fetchMock.mock.invocationCallOrder[0]);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(String(fetchMock.mock.calls[0][0])).toMatch(new RegExp(`/api/desk/tickets/${T}/actions$`));
        expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('POST');
        expect(sent(0)).toEqual(O1);
        expect(router.replace.mock.calls).toEqual([['/desk?ticket=41']]);
    });
    it('G2 retries once without resolving, with the same client action id', async () => {
        answers(refuse(422, 'category_required'), ok('recorded'));
        await run();
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(sent(1)).toEqual({ ...O1, resolve: false });
        expect(router.replace.mock.calls).toEqual([['/desk?ticket=41']]);
    });
    it('G4 a newer customer message still opens the ticket', async () => {
        answers(refuse(409, 'new_customer_message', { ticket: { id: T, ticket_no: 41 }, action: { id: 1 } }));
        await run();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(router.replace.mock.calls).toEqual([['/desk?ticket=41']]);
    });
    it.each([
        ['G3', [refuse(500, 'internal_error')], 1],
        ['G6', [refuse(400, 'validation_failed')], 1],
        ['G8', [refuse(422, 'category_required'), refuse(422, 'category_required')], 2],
    ] as const)('%s a failure stays on /desk', async (_name, list, calls) => {
        answers(...list);
        await run();
        expect(fetchMock).toHaveBeenCalledTimes(calls);
        expect(router.push.mock.calls).toEqual([['/desk']]);
        expect(router.replace).not.toHaveBeenCalled();
    });
    it('G5 an unreadable record posts nothing', async () => {
        await run(null);
        expect(fetchMock).not.toHaveBeenCalled();
        expect(router.push.mock.calls).toEqual([['/desk']]);
        expect(router.replace).not.toHaveBeenCalled();
    });
    it('G7 an offline post never throws', async () => {
        fetchMock.mockRejectedValueOnce(new Error('offline'));
        await expect(run()).resolves.toBeUndefined();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(router.replace).not.toHaveBeenCalled();
    });
});

describe('AppActions offers', () => {
    const SUBSCRIPTION = { at: 'subscription', subscription: { order_id: 27486, subscription_type: 3 } } as unknown as DeskActionPlacement;
    const html = (placement: DeskActionPlacement, kind: string, money: boolean, userId: number | null = 501): string => {
        const ctx = {
            ticket: { id: T, conversation_id: 'c1', customer_phone: '919900000000', integrated_number: null },
            detail: { conversation: null }, category: null, seenInboundAt: S, me: { money }, onRecorded: () => undefined,
            snapshot: { match: { kind }, profile: userId === null ? null : { user_id: userId } },
        } as unknown as DeskActionContext;
        const slot = createElement(AppActions, { ctx, placement });
        return renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, slot));
    };
    const href = (value: string) => `href="${value.replaceAll('&', '&amp;')}"`;

    it('A1 a matched customer gets both order links with the ticket and the seen token', () => {
        expect(html({ at: 'bar' }, 'exact', true)).toContain(href(deskPageHref({ page: 'new_order', userId: 501 }, T, S)));
        expect(html(SUBSCRIPTION, 'exact', true)).toContain(href(deskPageHref({ page: 'edit_order', orderId: 27486 }, T, S)));
    });
    it('A2 a staff match is never offered an order action', () => {
        expect(html({ at: 'bar' }, 'staff', true)).not.toMatch(/New app order|\/orders\//);
        expect(html(SUBSCRIPTION, 'staff', true)).toBe('');
    });
    it('A3 money:false keeps only the app link', () => {
        expect(html({ at: 'bar' }, 'exact', false)).not.toMatch(/New app order|\/orders\//);
        expect(html({ at: 'bar' }, 'exact', false)).toContain('App link');
        expect(html(SUBSCRIPTION, 'exact', false)).toBe('');
    });
    it('A4 no customer yet: the new-order chip has no link', () => {
        const bar = html({ at: 'bar' }, 'none', true, null);
        expect(bar).toContain('Pick or link the customer first');
        expect(bar).not.toContain('/orders/');
    });
    it('A5 renders nothing at the placements of other units', () => {
        expect(html({ at: 'match' }, 'exact', true)).toBe('');
    });
});
