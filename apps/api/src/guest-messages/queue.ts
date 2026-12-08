// Queueing a message (spec: "Acceptance criteria › Main path"): called in the transaction that makes
// it due (a booking confirmed, a site payment, the scheduler), so nothing is queued for a booking
// that rolls back. Only when the hotel has that message on. One row per channel: the phone on
// WhatsApp when the hotel's number is connected and the template approved, else SMS; the email
// too. The unique key (reservation, kind, channel) makes a second queueing a no-op, whoever does it.
import type { GuestMessageChannel, GuestMessageKind } from '@vento/shared'
import type { Database } from '../db/client.ts'
import { guestMessages } from '../db/schema/guest-messages.ts'
import { loadFacts, templateTexts } from './facts.ts'

type Writer = Pick<Database, 'select' | 'insert' | 'execute'>

export const NO_CONTACT = 'No phone or email'
export const OPTED_OUT = 'Asked not to get review requests'

export function whatsappReady(
  settings: { whatsappStatus: string } | null,
  templateStatus: string,
): boolean {
  return settings?.whatsappStatus === 'connected' && templateStatus === 'approved'
}

// Returns how many rows were added (0 when off, or already queued).
export async function queueMessages(
  tx: Writer,
  ask: { reservationId: string; kind: GuestMessageKind; sendAfter?: Date },
): Promise<number> {
  const facts = await loadFacts(tx, ask.reservationId)
  if (!facts) return 0
  if (!templateTexts(facts, ask.kind).on) return 0
  if (ask.kind === 'review_request' && !facts.settings?.reviewLink) return 0
  const base = {
    organizationId: facts.reservation.organizationId,
    propertyId: facts.reservation.propertyId,
    reservationId: facts.reservation.id,
    guestId: facts.reservation.guestId,
    kind: ask.kind,
    sendAfter: ask.sendAfter ?? new Date(),
  }
  const { phone, email } = facts.guest
  if (ask.kind === 'review_request' && facts.guest.optedOutAt) {
    return insert(tx, [{ ...base, channel: null, status: 'skipped', reason: OPTED_OUT }])
  }
  if (!phone && !email) {
    return insert(tx, [{ ...base, channel: null, status: 'skipped', reason: NO_CONTACT }])
  }
  const channels: GuestMessageChannel[] = []
  if (phone)
    channels.push(
      whatsappReady(facts.settings, templateTexts(facts, ask.kind).whatsappStatus)
        ? 'whatsapp'
        : 'sms',
    )
  if (email) channels.push('email')
  return insert(
    tx,
    channels.map((channel) => ({ ...base, channel, status: 'queued' as const })),
  )
}

async function insert(tx: Writer, rows: (typeof guestMessages.$inferInsert)[]): Promise<number> {
  const added = await tx
    .insert(guestMessages)
    .values(rows)
    .onConflictDoNothing()
    .returning({ id: guestMessages.id })
  return added.length
}
