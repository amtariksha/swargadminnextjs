'use client';

// New app order, edit subscription, app link. The first two open the existing order pages with ?desk_ticket=…;
// the page records the action on save and comes back to Desk (lib/desk/desk-return.ts). `offerOrders` is false for
// money:false callers and for a staff number; the app link is the one action a money:false caller may record.

import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { Pencil, ShoppingCart } from 'lucide-react';
import type { ReactNode } from 'react';
import type { DeskActionContext, DeskActionSlotProps } from '@/lib/desk/action-context';
import { deskPageHref } from '@/lib/desk/desk-return';
import { isStaffMatch } from '@/lib/desk/ops-actions';
import { snapshotKeys } from '@/lib/desk/snapshot-client';
import type { SnapshotSubscription } from '@/lib/desk/types';
import { AppLinkButton } from './AppLinkButton';

const SUBSCRIPTION_TYPE_LABEL: Record<SnapshotSubscription['subscription_type'], string> = {
    1: 'One Time', 2: 'Custom', 3: 'Daily', 4: 'Alternative',
};
const CHIP = 'inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-200';

/**
 * The order page saves outside the pane, so nothing refreshes the pane afterwards: without this, coming back
 * within SNAPSHOT_STALE_MS shows the customer as they were before the order or edit, which invites doing it twice.
 */
function useExpireSnapshot(): () => void {
    const queryClient = useQueryClient();
    return () => { void queryClient.invalidateQueries({ queryKey: snapshotKeys.all(), refetchType: 'none' }); };
}

function NewAppOrderLink({ ctx }: { ctx: DeskActionContext }) {
    const expireSnapshot = useExpireSnapshot();
    const userId = ctx.snapshot.profile?.user_id ?? null;
    if (userId === null) {
        return (
            <span className={`${CHIP} cursor-not-allowed opacity-50`} title="Pick or link the customer first">
                <ShoppingCart className="h-3.5 w-3.5" /> New app order
            </span>
        );
    }
    return (
        <Link href={deskPageHref({ page: 'new_order', userId }, ctx.ticket.id, ctx.seenInboundAt)}
            onClick={expireSnapshot}
            className={`${CHIP} hover:bg-slate-700`}
            title="Opens the order form; saving it records the order on this ticket and brings you back">
            <ShoppingCart className="h-3.5 w-3.5" /> New app order
        </Link>
    );
}

function EditSubscriptionLink({ ctx, subscription }: { ctx: DeskActionContext; subscription: SnapshotSubscription }) {
    const expireSnapshot = useExpireSnapshot();
    const label = SUBSCRIPTION_TYPE_LABEL[subscription.subscription_type];
    return (
        <Link href={deskPageHref({ page: 'edit_order', orderId: subscription.order_id }, ctx.ticket.id, ctx.seenInboundAt)}
            onClick={expireSnapshot}
            className="inline-flex items-center gap-1 text-xs text-purple-300 hover:underline"
            title={`Edit the ${label} order #${subscription.order_id}; saving it records the change on this ticket`}>
            <Pencil className="h-3 w-3" /> Edit
        </Link>
    );
}

export function AppActions({ ctx, placement }: DeskActionSlotProps): ReactNode {
    const offerOrders = ctx.me.money && !isStaffMatch(ctx.snapshot);
    if (placement.at === 'bar') {
        return (
            <>
                {offerOrders ? <NewAppOrderLink ctx={ctx} /> : null}
                <AppLinkButton ctx={ctx} />
            </>
        );
    }
    if (placement.at === 'subscription' && offerOrders) {
        return <EditSubscriptionLink ctx={ctx} subscription={placement.subscription} />;
    }
    return null;
}
