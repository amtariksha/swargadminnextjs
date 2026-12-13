'use client';

// Sends the customer-app link as a WhatsApp message (chat/send), then records app_link_sent: the ticket goes on
// hold. chat/send answers 200 for a provider failure too, so only readChatSendResult decides what was sent. When
// the send worked but the record did not, `pending` keeps the body and "Record again" re-posts it unchanged; closing
// then asks first, because the next open starts a new message.

import { useState, type ReactNode } from 'react';
import { Smartphone } from 'lucide-react';
import { textareaClassName } from '@/components/FormField';
import type { DeskActionContext } from '@/lib/desk/action-context';
import { useTicketAction } from '@/lib/desk/action-mutations';
import { APP_LINK_FOLLOW_UP_DAYS } from '@/lib/desk/constants';
import { describeDeskError } from '@/lib/desk/desk-query';
import { buildAppLinkBody, pickAppLinkReply, readChatSendResult, type AppLinkBody } from '@/lib/desk/desk-return';
import { wfetch } from '@/lib/whatsapp/wfetch';
import { ActionDrawer } from './ActionDrawer';
import { CloseGuardDialog, useCloseGuard } from './OpsRecord';

type Phase = 'idle' | 'sending' | 'recording';

const TRIGGER = 'inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50';
const MAX_TEXT = 1000;
const HINT_NONE = 'No quick reply with the shortcut /applink. Type the message.';
const HINT_FAILED = 'Could not load the quick replies. Type the message.';

async function readJson(response: Response): Promise<unknown> {
    try {
        return await response.json();
    } catch {
        // An HTML error page: readChatSendResult reports the HTTP status instead.
        return null;
    }
}

function primaryLabel(phase: Phase, recordOnly: boolean): string {
    if (phase === 'sending') return 'Sending…';
    if (phase === 'recording') return 'Recording…';
    return recordOnly ? 'Record again' : 'Send link';
}

export function AppLinkButton({ ctx }: { ctx: DeskActionContext }): ReactNode {
    const [open, setOpen] = useState(false);
    const [seen, setSeen] = useState<string | null>(null);
    const [text, setText] = useState('');
    const [hint, setHint] = useState('');
    const [error, setError] = useState('');
    const [phase, setPhase] = useState<Phase>('idle');
    const [pending, setPending] = useState<AppLinkBody | null>(null);
    const action = useTicketAction(ctx.ticket.id);
    const guard = useCloseGuard(null, () => setOpen(false), pending !== null);

    const { conversation } = ctx.detail;
    const phone = conversation?.contact.phone ?? ctx.ticket.customer_phone;
    const conversationId = ctx.ticket.conversation_id;
    const integratedNumber = conversation?.integrated_number ?? ctx.ticket.integrated_number ?? undefined;

    if (!conversationId || !phone) {
        return (
            <button type="button" disabled title="This ticket has no WhatsApp conversation" className={TRIGGER}>
                <Smartphone className="h-3.5 w-3.5" /> App link
            </button>
        );
    }

    const loadText = async () => {
        try {
            const response = await wfetch('/api/whatsapp/quick-replies');
            const reply = pickAppLinkReply(await readJson(response));
            if (reply === null) setHint(HINT_NONE);
            else setText((current) => (current === '' ? reply.slice(0, MAX_TEXT) : current));
        } catch {
            setHint(HINT_FAILED);
        }
    };

    const start = () => {
        setSeen(ctx.seenInboundAt);
        setError('');
        setHint('');
        setPending(null);
        setOpen(true);
        if (text === '') void loadText();
    };

    const record = async (body: AppLinkBody) => {
        setPhase('recording');
        setError('');
        try {
            const outcome = await action.mutateAsync(body);
            setPending(null);
            setText('');
            setOpen(false);
            ctx.onRecorded(outcome);
        } catch (cause) {
            const why = cause instanceof Error ? describeDeskError(cause).text : 'Unknown error.';
            setError(`The link was sent, but Desk could not record it: ${why} Press "Record again".`);
        } finally {
            setPhase('idle');
        }
    };

    const send = async () => {
        setPhase('sending');
        setError('');
        let body: AppLinkBody | null = null;
        try {
            const response = await wfetch('/api/whatsapp/chat/send', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ to: phone, contentType: 'text', text: text.trim(), conversationId, integratedNumber }),
            });
            const result = readChatSendResult(response.status, await readJson(response));
            if (result.ok) body = buildAppLinkBody(seen, result.messageId);
            else setError(result.text);
        } catch {
            setError('WhatsApp send failed (network error). Nothing was recorded.');
        }
        if (body === null) {
            setPhase('idle');
            return;
        }
        setPending(body);
        await record(body);
    };

    // This button stays mounted after a close, so the guard must be reset too.
    const closeAnyway = () => {
        guard.cancel();
        setOpen(false);
    };

    const busy = phase !== 'idle';
    return (
        <>
            <button type="button" onClick={start} className={TRIGGER}>
                <Smartphone className="h-3.5 w-3.5" /> App link
            </button>
            <ActionDrawer title="Send the app link" open={open} onClose={guard.requestClose} closable={!busy && !guard.confirming} suspended={guard.confirming}>
                <div className="space-y-3 text-sm text-slate-300">
                    <p>Sends this WhatsApp message to the customer and puts the ticket on hold for {APP_LINK_FOLLOW_UP_DAYS} days.</p>
                    <textarea
                        aria-label="Message"
                        className={textareaClassName}
                        rows={5}
                        maxLength={MAX_TEXT}
                        value={text}
                        disabled={busy || pending !== null}
                        onChange={(event) => setText(event.target.value)}
                    />
                    {hint ? <p className="text-xs text-slate-500">{hint}</p> : null}
                    {error ? <p className="text-sm text-red-400">{error}</p> : null}
                    <div className="flex gap-2">
                        <button type="button" disabled={busy} onClick={guard.requestClose}
                            className="flex-1 rounded-xl bg-slate-800 px-3 py-2 disabled:opacity-50">
                            Cancel
                        </button>
                        <button type="button" disabled={busy || (pending === null && text.trim() === '')}
                            onClick={() => { void (pending === null ? send() : record(pending)); }}
                            className="flex-1 rounded-xl bg-green-600 px-3 py-2 text-white disabled:opacity-50">
                            {primaryLabel(phase, pending !== null)}
                        </button>
                    </div>
                </div>
                <CloseGuardDialog guard={guard} onDone={closeAnyway}
                    message="The link was sent to the customer but this is not on the ticket. Sending it again later sends a second message. Close anyway?" />
            </ActionDrawer>
        </>
    );
}
