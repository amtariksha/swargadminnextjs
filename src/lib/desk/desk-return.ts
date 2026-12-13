// Return hook of the two order pages opened from a Desk ticket (?desk_ticket=…&desk_seen=…), and the
// pure builders of the three action bodies P4c records. No React. The only window reads are
// readDeskReturn() and currentPath(); everything else depends on its arguments alone.

import { toast } from 'sonner';
import { newClientActionId, postTicketAction, type ActionPostOutcome } from './action-client';
import { addIstDays, isIstDate, istToday } from './business-hours';
import { NEXT_MORNING_FOLLOW_UP_HHMM } from './constants';
import { seenInboundAt, ticketIdSchema, type DeskErrorCode, type TicketActionBody } from './contracts';
import { DeskClientError } from './desk-query';
import { deskErrorText } from './ticket-labels';
import type { TicketActionResponse, TicketView } from './types';

export type AppOrderBody = Extract<TicketActionBody, { action_type: 'app_order_created' }>;
export type SubscriptionBody = Extract<TicketActionBody, { action_type: 'subscription_updated' }>;
export type AppLinkBody = Extract<TicketActionBody, { action_type: 'app_link_sent' }>;
export type PageActionBody = AppOrderBody | SubscriptionBody;

export interface DeskReturn { ticketId: string; seen: string | null }
export interface DeskReturnRouter { push: (href: string) => void; replace: (href: string) => void }
export interface BuildOptions { clientActionId?: string; now?: Date }
export interface AppOrderSaved {
    orderId: unknown; productId: unknown; subscriptionType: unknown; startDate: unknown; orderAmount: unknown;
}
export interface SubscriptionSaved {
    orderId: unknown;
    before: Readonly<Record<string, unknown>> | null;
    payload: Readonly<Record<string, unknown>>;
}
export type DeskPageTarget = { page: 'new_order'; userId: number } | { page: 'edit_order'; orderId: number };
export type DeskReturnResult =
    | { kind: 'done'; response: TicketActionResponse; fellBack: DeskErrorCode | null }
    | { kind: 'conflict'; ticket: TicketView }
    | { kind: 'failed'; code: DeskErrorCode | null; message: string | null };
export interface DeskReturnPlan { href: string; tone: 'success' | 'warning' | 'error'; text: string }
export type ChatSendResult = { ok: true; messageId: string } | { ok: false; text: string };

export const DESK_TICKET_PARAM = 'desk_ticket';
export const DESK_SEEN_PARAM = 'desk_seen';
export const SUBSCRIPTION_CHANGE_FIELDS = [
    'qty', 'order_amount', 'status', 'order_status', 'subscription_type', 'start_date', 'end_date', 'address_id',
] as const;
export const NO_CHANGE = 'no_change';
export const APP_LINK_SHORTCUTS: readonly string[] = ['applink', 'app'];
const FALLBACK_CODES: readonly DeskErrorCode[] = [
    'category_required', 'resolution_code_required', 'note_required', 'delivery_link_required',
];
const MONEY_MAX = 1_000_000;
const REASON_MAX = 200;
const WHAT: Record<PageActionBody['action_type'], string> = {
    app_order_created: 'The new order',
    subscription_updated: 'The subscription change',
};

// ── Parsing ────────────────────────────────────────────────────────────────
function positiveIntOf(value: unknown): number | null {
    const text = typeof value === 'string' ? value.trim() : null;
    const n = typeof value === 'number' ? value : text !== null && /^[0-9]+$/.test(text) ? Number(text) : Number.NaN;
    return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function moneyOf(value: unknown): number | null {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
    const rounded = Math.round(value * 100) / 100;
    return rounded <= MONEY_MAX ? rounded : null;
}

function subscriptionTypeOf(value: unknown): 1 | 2 | 3 | 4 | null {
    const n = positiveIntOf(value);
    return n === 1 || n === 2 || n === 3 || n === 4 ? n : null;
}

function uuidOf(value: unknown): string | null {
    return typeof value === 'string' && ticketIdSchema.safeParse(value).success ? value : null;
}

export function parseDeskReturn(params: URLSearchParams): DeskReturn | null {
    const ticketId = uuidOf(params.get(DESK_TICKET_PARAM));
    if (ticketId === null) return null;
    const raw = params.get(DESK_SEEN_PARAM);
    const seen = raw !== null && raw !== '' && seenInboundAt.safeParse(raw).success ? raw : null;
    return { ticketId, seen };
}

/** Called inside a submit handler only. null on the server and when the page was not opened from Desk. */
export function readDeskReturn(): DeskReturn | null {
    if (typeof window === 'undefined') return null;
    return parseDeskReturn(new URLSearchParams(window.location.search));
}

export function deskPageHref(target: DeskPageTarget, ticketId: string, seen: string | null): string {
    const tail = `${DESK_TICKET_PARAM}=${encodeURIComponent(ticketId)}&${DESK_SEEN_PARAM}=${encodeURIComponent(seen ?? '')}`;
    return target.page === 'new_order'
        ? `/orders/new?user_id=${target.userId}&${tail}`
        : `/orders/${target.orderId}?${tail}`;
}

// ── Bodies ─────────────────────────────────────────────────────────────────
export function buildAppOrderBody(ret: DeskReturn, saved: AppOrderSaved, opts: BuildOptions = {}): AppOrderBody | null {
    const orderId = positiveIntOf(saved.orderId);
    const productId = positiveIntOf(saved.productId);
    const amount = moneyOf(saved.orderAmount);
    if (orderId === null || productId === null || amount === null) return null;
    const startDate = isIstDate(saved.startDate) ? saved.startDate : null;
    const tomorrow = addIstDays(istToday(opts.now ?? new Date()), 1);
    return {
        client_action_id: opts.clientActionId ?? newClientActionId(),
        seen_inbound_at: ret.seen,
        resolve: true,
        action_type: 'app_order_created',
        ref_type: 'order',
        ref_id: String(orderId),
        amount,
        data: {
            order_id: orderId,
            product_id: productId,
            subscription_type: subscriptionTypeOf(saved.subscriptionType),
            start_date: startDate,
            affects_tomorrow: startDate === null || startDate <= tomorrow,
        },
    };
}

function normalized(field: string, value: unknown): string {
    if (value === null || value === undefined || value === '') return '';
    if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
    const text = String(value).trim();
    if ((field === 'start_date' || field === 'end_date') && /^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
    const n = Number(text);
    return text !== '' && Number.isFinite(n) ? String(n) : text;
}

export function subscriptionChanges(
    before: Readonly<Record<string, unknown>> | null,
    payload: Readonly<Record<string, unknown>>,
): string[] {
    const changed = SUBSCRIPTION_CHANGE_FIELDS.filter(
        (field) => field in payload && normalized(field, before?.[field]) !== normalized(field, payload[field]),
    );
    return changed.length > 0 ? [...changed] : [NO_CHANGE];
}

export function buildSubscriptionBody(
    ret: DeskReturn, saved: SubscriptionSaved, opts: BuildOptions = {},
): SubscriptionBody | null {
    const orderId = positiveIntOf(saved.orderId);
    if (orderId === null) return null;
    const clientActionId = opts.clientActionId ?? newClientActionId();
    return {
        client_action_id: clientActionId,
        seen_inbound_at: ret.seen,
        resolve: true,
        action_type: 'subscription_updated',
        ref_type: 'order_update',
        ref_id: `order:${orderId}:${clientActionId}`,
        amount: null,
        data: { order_id: orderId, changes: subscriptionChanges(saved.before, saved.payload), affects_tomorrow: true },
    };
}

export function buildAppLinkBody(seen: string | null, messageId: unknown, opts: BuildOptions = {}): AppLinkBody | null {
    const id = uuidOf(messageId);
    if (id === null) return null;
    return {
        client_action_id: opts.clientActionId ?? newClientActionId(),
        seen_inbound_at: seen,
        resolve: false,
        action_type: 'app_link_sent',
        ref_type: 'message',
        ref_id: id,
        amount: null,
        data: { message_id: id },
    };
}

// ── App link helpers ───────────────────────────────────────────────────────
interface ReplyLike { title: string; body: string; shortcut: string }

function replyOf(value: unknown): ReplyLike | null {
    if (typeof value !== 'object' || value === null) return null;
    const record = value as Record<string, unknown>;
    if (typeof record.body !== 'string' || record.body.trim() === '') return null;
    return {
        body: record.body,
        title: typeof record.title === 'string' ? record.title : '',
        shortcut: typeof record.shortcut === 'string' ? record.shortcut : '',
    };
}

export function pickAppLinkReply(replies: unknown): string | null {
    if (!Array.isArray(replies)) return null;
    const usable = replies.map(replyOf).filter((reply): reply is ReplyLike => reply !== null);
    const key = (reply: ReplyLike): string => reply.shortcut.trim().toLowerCase().replace(/^\//, '');
    const byShortcut = usable.find((reply) => APP_LINK_SHORTCUTS.includes(key(reply)));
    const byTitle = usable.find((reply) => reply.title.toLowerCase().includes('app link'));
    return (byShortcut ?? byTitle)?.body ?? null;
}

export function readChatSendResult(status: number, body: unknown): ChatSendResult {
    const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
    if (status < 200 || status >= 300) {
        const why = typeof record.error === 'string' && record.error !== '' ? record.error.slice(0, REASON_MAX) : `HTTP ${status}`;
        return { ok: false, text: `WhatsApp send failed (${why}). Nothing was recorded.` };
    }
    if (record.status === 'failed') {
        const why = typeof record.failureReason === 'string' && record.failureReason !== ''
            ? record.failureReason.slice(0, REASON_MAX) : 'no reason given';
        return { ok: false, text: `WhatsApp did not accept the message (${why}). Nothing was recorded.` };
    }
    const messageId = uuidOf(record.id);
    if (messageId === null) return { ok: false, text: 'WhatsApp send returned no message id. Nothing was recorded.' };
    return { ok: true, messageId };
}

// ── Recording and the way back ─────────────────────────────────────────────
function reasonOf(code: DeskErrorCode | null, message: string | null): string {
    const fallback = message !== null && message !== '' ? message : 'unknown error';
    return (code === null ? fallback : deskErrorText(code, fallback)).replace(/\.$/, '');
}

export function deskReturnPlan(actionType: PageActionBody['action_type'] | null, result: DeskReturnResult): DeskReturnPlan {
    const what = actionType === null ? 'The change' : WHAT[actionType];
    if (result.kind === 'failed') {
        const why = reasonOf(result.code, result.message);
        return { href: '/desk', tone: 'error', text: `${what} was saved, but Desk could not record it on the ticket (${why}). Open the ticket and resolve it there.` };
    }
    const n = result.kind === 'conflict' ? result.ticket.ticket_no : result.response.ticket.ticket_no;
    const href = `/desk?ticket=${n}`;
    if (result.kind === 'conflict') {
        return { href, tone: 'warning', text: `${what} is recorded on ticket #${n}, but the customer wrote again. Read the new message, then resolve the ticket.` };
    }
    if (result.response.outcome === 'resolved') {
        return { href, tone: 'success', text: `${what} is recorded on ticket #${n} and the ticket is closed.` };
    }
    if (result.response.outcome === 'held') {
        return { href, tone: 'warning', text: `${what} is recorded on ticket #${n}. Tomorrow's delivery list was already generated, so the ticket is on hold until ${NEXT_MORNING_FOLLOW_UP_HHMM} tomorrow to check the delivery.` };
    }
    if (result.fellBack !== null) {
        return { href, tone: 'warning', text: `${what} is recorded on ticket #${n}, but the ticket is still open: ${deskErrorText(result.fellBack, 'Complete the ticket.')} Then resolve it.` };
    }
    return { href, tone: 'success', text: `${what} is recorded on ticket #${n}.` };
}

function failedOf(error: unknown): DeskReturnResult {
    if (error instanceof DeskClientError) return { kind: 'failed', code: error.code, message: error.message };
    return { kind: 'failed', code: null, message: error instanceof Error ? error.message : null };
}

function resultOf(outcome: ActionPostOutcome, fellBack: DeskErrorCode | null): DeskReturnResult {
    return outcome.kind === 'done'
        ? { kind: 'done', response: outcome.response, fellBack }
        : { kind: 'conflict', ticket: outcome.ticket };
}

async function postWithFallback(ticketId: string, body: PageActionBody): Promise<DeskReturnResult> {
    try {
        return resultOf(await postTicketAction(ticketId, body), null);
    } catch (error) {
        const code = error instanceof DeskClientError ? error.code : null;
        if (code === null || !FALLBACK_CODES.includes(code)) return failedOf(error);
        try {
            return resultOf(await postTicketAction(ticketId, { ...body, resolve: false }), code);
        } catch (retryError) {
            return failedOf(retryError);
        }
    }
}

function currentPath(): string | null {
    return typeof window === 'undefined' ? null : window.location.pathname;
}

/** Never throws. Goes to /desk at once (the order page unmounts: no second submit), then records. */
export async function recordAndReturn(ret: DeskReturn, body: PageActionBody | null, router: DeskReturnRouter): Promise<void> {
    const leftFrom = currentPath();
    router.push('/desk');
    const toastId = toast.loading('Recording on the Desk ticket…');
    const result: DeskReturnResult = body === null
        ? { kind: 'failed', code: null, message: 'the saved record could not be read' }
        : await postWithFallback(ret.ticketId, body);
    const plan = deskReturnPlan(body === null ? null : body.action_type, result);
    if (plan.tone === 'success') toast.success(plan.text, { id: toastId });
    else if (plan.tone === 'warning') toast.warning(plan.text, { id: toastId, duration: 10_000 });
    else toast.error(plan.text, { id: toastId, duration: 15_000 });
    const now = currentPath();
    if (plan.href !== '/desk' && (now === null || now === '/desk' || now === leftFrom)) router.replace(plan.href);
}
