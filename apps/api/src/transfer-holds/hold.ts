// Holding a booking for a transfer (decision 0053): called in the transaction that made the
// reservation (bookInTx took its inventory locks, so the nights are booked and can't be oversold),
// with the deposit the booking stored. Records the hold with the account as the guest is told it,
// queues "How to pay by transfer" (once per channel) and audits it. A booking made from a chat can
// call this the same way, with source `chat` and its own actor.
import { type TransferHoldSource, toAmount } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import { reservations } from '../db/schema/reservations.ts'
import { transferHolds } from '../db/schema/transfer-holds.ts'
import { queueMessages } from '../guest-messages/queue.ts'
import { type HoldRow, NO_TRANSFER_ACCOUNT, type Tx, transferAccountFor } from './context.ts'

export type HoldAsk = {
  organizationId: string
  propertyId: string
  // The hotel's owning company: the account shown must be one of its own.
  entityId: string
  liveSince: string | null
  reservationId: string
  source: TransferHoldSource
  kind: 'deposit' | 'full'
  amount: string
  holdUntil: Date
  // The booking site's chosen account, or null for the hotel's guest transfer account.
  accountId: string | null
  // "Booking site", or the person who booked from the chat.
  actorName: string
}

export class NoTransferAccount extends Error {
  constructor() {
    super(NO_TRANSFER_ACCOUNT)
  }
}

export async function holdForTransferInTx(tx: Tx, ask: HoldAsk): Promise<HoldRow> {
  const account = await transferAccountFor(tx, ask, ask.accountId)
  if (!account) throw new NoTransferAccount()
  const [reservation] = await tx
    .select({ number: reservations.number, businessDate: reservations.bookedOnBusinessDate })
    .from(reservations)
    .where(eq(reservations.id, ask.reservationId))
  if (!reservation) throw new Error('transfer hold without its reservation')
  const amount = toAmount(ask.amount)
  const [hold] = await tx
    .insert(transferHolds)
    .values({
      organizationId: ask.organizationId,
      propertyId: ask.propertyId,
      reservationId: ask.reservationId,
      source: ask.source,
      kind: ask.kind,
      amount,
      bankAccountId: account.id,
      bankName: account.bankName,
      accountNumber: account.accountNumber,
      accountName: account.accountName,
      holdUntil: ask.holdUntil,
    })
    .returning()
  if (!hold) throw new Error('transfer hold not saved')
  await queueMessages(tx, { reservationId: ask.reservationId, kind: 'transfer_instructions' })
  await recordSystemAudit(
    tx,
    ask.organizationId,
    {
      action: 'transfer_hold.created',
      entityType: 'transfer_hold',
      entityId: hold.id,
      propertyId: ask.propertyId,
      businessDate: reservation.businessDate,
      after: {
        reservationNumber: reservation.number,
        source: ask.source,
        kind: ask.kind,
        amount,
        account: `${account.bankName} ••••${account.accountNumber.slice(-4)}`,
        holdUntil: ask.holdUntil.toISOString(),
        liveProperty: ask.liveSince !== null,
      },
    },
    ask.actorName,
  )
  return hold
}
