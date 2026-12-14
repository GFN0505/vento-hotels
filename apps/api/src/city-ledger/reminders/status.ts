// Resend's delivery events for statements and reminders (spec: "Log"): the existing webhook
// (/webhooks/messages/resend) finds the row by Resend's id only and changes only its status, so no
// payload reaches another group's data. `sent` moves to `delivered` or `failed`; nothing moves back.
// An event that beat the sender's write waits in guest_message_early_statuses (as a guest
// message's does) and is applied when the sender records Resend's id.
import { and, eq } from 'drizzle-orm'
import type { Database } from '../../db/client.ts'
import { cityLedgerMessages } from '../../db/schema/city-ledger.ts'
import { guestMessageEarlyStatuses } from '../../db/schema/guest-messages.ts'

type Writer = Pick<Database, 'update'>
export type DeliveryUpdate = { status: 'delivered' | 'read' | 'failed'; reason?: string; at: Date }

// True when the id is one of ours and the row moved. An "opened" event isn't shown in the log.
export async function moveCityLedgerStatus(
  db: Writer,
  providerMessageId: string,
  update: DeliveryUpdate,
): Promise<boolean> {
  if (update.status === 'read') return false
  const changed = await db
    .update(cityLedgerMessages)
    .set(
      update.status === 'delivered'
        ? { status: 'delivered', deliveredAt: update.at }
        : { status: 'failed', failedAt: update.at, reason: update.reason ?? 'Not delivered' },
    )
    .where(
      and(
        eq(cityLedgerMessages.providerMessageId, providerMessageId),
        eq(cityLedgerMessages.status, 'sent'),
      ),
    )
    .returning({ id: cityLedgerMessages.id })
  return changed.length > 0
}

// Whether Resend's id names one of our rows (in any status), so the webhook doesn't keep it as an
// early event for a guest message.
export async function cityLedgerMessageKnown(
  db: Pick<Database, 'select'>,
  providerMessageId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: cityLedgerMessages.id })
    .from(cityLedgerMessages)
    .where(eq(cityLedgerMessages.providerMessageId, providerMessageId))
  return Boolean(row)
}

// After the sender records Resend's id: the events that arrived first, delivered before failed.
export async function applyEarlyCityLedgerStatuses(
  tx: Pick<Database, 'update' | 'delete'>,
  providerMessageId: string,
): Promise<void> {
  const early = await tx
    .delete(guestMessageEarlyStatuses)
    .where(
      and(
        eq(guestMessageEarlyStatuses.channel, 'email'),
        eq(guestMessageEarlyStatuses.providerMessageId, providerMessageId),
      ),
    )
    .returning()
  const order: Record<string, number> = { delivered: 1, read: 2, failed: 3 }
  for (const event of early.sort((a, b) => (order[a.status] ?? 0) - (order[b.status] ?? 0))) {
    if (event.status !== 'delivered' && event.status !== 'failed') continue
    await moveCityLedgerStatus(tx, providerMessageId, {
      status: event.status,
      at: event.at,
      ...(event.reason ? { reason: event.reason } : {}),
    })
  }
}
