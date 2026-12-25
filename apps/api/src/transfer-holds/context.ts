// Pay by transfer (decision 0053, spec: docs/specs/stage-6-pay-by-transfer.md): what the hold
// service shares. The account a hotel's guests are told to transfer to (the booking site's choice,
// else the hotel's guest transfer account), who acts when no person does (the booking site, or
// "System" for the release job), and the errors the desk sees.
import { ORPCError } from '@orpc/server'
import { featuresOn, type TransferAccount } from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import { siteAccess } from '../booking-site/access.ts'
import type { Database } from '../db/client.ts'
import { bankAccounts } from '../db/schema/finance.ts'
import { transferHolds } from '../db/schema/transfer-holds.ts'
import { methodSettings } from '../finance/payment-methods.ts'
import type { Access } from '../tenancy/access.ts'

export type Reader = Pick<Database, 'select'>
export type HoldRow = typeof transferHolds.$inferSelect
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

export const SYSTEM_ACTOR = 'System'
export const NO_TRANSFER_ACCOUNT =
  "Add the hotel's guest transfer account in Settings › Payments first."

// The account guests are shown: a naira account of the hotel's own company, not archived. `chosen`
// is the booking site's pick; without one, the hotel's guest transfer account.
export async function transferAccountFor(
  db: Reader,
  hotel: { organizationId: string; propertyId: string; entityId: string },
  chosen: string | null,
): Promise<(TransferAccount & { id: string }) | null> {
  const id =
    chosen ?? (await methodSettings(db, hotel.propertyId)).bank_transfer.guestTransferAccountId
  if (!id) return null
  const [account] = await db
    .select({
      id: bankAccounts.id,
      bankName: bankAccounts.bankName,
      accountNumber: bankAccounts.accountNumber,
      accountName: bankAccounts.accountName,
    })
    .from(bankAccounts)
    .where(
      and(
        eq(bankAccounts.organizationId, hotel.organizationId),
        eq(bankAccounts.entityId, hotel.entityId),
        eq(bankAccounts.id, id),
        eq(bankAccounts.currency, 'NGN'),
        isNull(bankAccounts.archivedAt),
      ),
    )
  return account ?? null
}

// Who a hold acts as when no person does: that one hotel, reservation.manage only, by name.
export function holdAccess(organizationId: string, propertyId: string, actorName: string): Access {
  return {
    ...siteAccess(organizationId, propertyId, featuresOn(new Map(), true)),
    userName: actorName,
  }
}

export const holdNotFound = () =>
  new ORPCError('NOT_FOUND', { message: "We couldn't find that booking's transfer." })

export const holdEnded = (status: HoldRow['status'], number: string) => {
  if (status === 'confirmed') {
    return new ORPCError('CONFLICT', {
      message: `${number}'s transfer is already confirmed.`,
      data: { code: 'TRANSFER_CONFIRMED' },
    })
  }
  if (status === 'released') {
    return new ORPCError('CONFLICT', {
      message: `${number} was released because the transfer wasn't confirmed in time. Rebook it, then take the payment on the new booking.`,
      data: { code: 'TRANSFER_RELEASED' },
    })
  }
  return new ORPCError('CONFLICT', {
    message: `${number} isn't waiting for a transfer any more: it was cancelled, checked in or paid another way.`,
    data: { code: 'TRANSFER_ENDED' },
  })
}

// The hold of a reservation, FOR UPDATE: always after the reservation's own lock (the cancel
// service and the money services take that first), so confirm and release never interleave.
export async function lockHold(tx: Tx, reservationId: string): Promise<HoldRow | null> {
  const [row] = await tx
    .select()
    .from(transferHolds)
    .where(eq(transferHolds.reservationId, reservationId))
    .for('update')
  return row ?? null
}
