// Settle master folio (spec: "Settle master folio"): once no room of the group is booked or in house,
// a master folio at ₦0.00 is marked settled. With a balance it goes to the corporate account's city
// ledger through brick 12's settlement (cityLedger.settleFolio), or a payment or refund comes first.
// Locks as every folio command: the hotel (2), the reservation (2b), the folio (2d).
import { dec, type SettleMasterInput, settleMasterSchema } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { recordAuditMany } from '../../audit/record.ts'
import { folios } from '../../db/schema/folios.ts'
import { paymentRequests } from '../../db/schema/paystack.ts'
import {
  balanceOf,
  hashOf,
  holdStay,
  inMoneyTransaction,
  type MoneyDb,
  requireMoney,
} from '../../folios/context.ts'
import { CHECK_OUT_ONLY, folioNotFound, naira, transferNotConfirmed } from '../../folios/errors.ts'
import { folioSummaries } from '../../folios/views.ts'
import { requireNotClosing } from '../../night-audit/guard.ts'
import { stillWaiting } from '../../paystack/errors.ts'
import type { Access } from '../../tenancy/access.ts'
import { reservationHotel } from '../change/load.ts'
import { masterNotSettleable, noMasterFolio } from './errors.ts'
import { masterSettleBlocked } from './read.ts'

export async function settleMaster(
  db: MoneyDb,
  access: Access,
  raw: SettleMasterInput,
): Promise<{ folioId: string; status: 'open' | 'settled' | 'closed' }> {
  requireMoney(access, 'stay.check_out', CHECK_OUT_ONLY)
  const input = settleMasterSchema.parse(raw)
  await reservationHotel(db, access, input.reservationId)
  const [found] = await db
    .select({ id: folios.id, stayId: folios.stayId })
    .from(folios)
    .where(
      and(
        eq(folios.organizationId, access.organizationId),
        eq(folios.reservationId, input.reservationId),
        eq(folios.letter, 'M'),
      ),
    )
  if (!found) throw noMasterFolio()
  return inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'settle_master', hash: hashOf(input) },
    async (tx) => {
      const money = await holdStay(tx, access, found.stayId)
      await requireNotClosing(tx, money.hotel)
      const [folio] = await tx.select().from(folios).where(eq(folios.id, found.id)).for('update')
      if (!folio) throw folioNotFound()
      if (folio.status !== 'open') {
        return { propertyId: money.hotel.id, result: { folioId: folio.id, status: folio.status } }
      }
      const blocked = masterSettleBlocked(money.loaded.stays.map((s) => s.status))
      if (blocked) throw masterNotSettleable(blocked)
      // As at check-out: no transfer still to confirm, no Paystack payment still waiting.
      const summary = (await folioSummaries(tx, [folio])).get(folio.id)
      const unconfirmed = summary?.unconfirmed ?? []
      const first = unconfirmed[0]
      if (first) {
        throw transferNotConfirmed(
          first.amount,
          null,
          unconfirmed.map((u) => u.paymentId),
        )
      }
      const [waiting] = await tx
        .select({ gross: paymentRequests.gross, kind: paymentRequests.kind })
        .from(paymentRequests)
        .where(and(eq(paymentRequests.folioId, folio.id), eq(paymentRequests.status, 'waiting')))
      if (waiting) throw stillWaiting(waiting.gross, waiting.kind)
      const balance = await balanceOf(tx, folio.id)
      if (!dec(balance).isZero()) {
        throw masterNotSettleable(
          dec(balance).isNegative()
            ? `The master folio has ${naira(dec(balance).abs().toFixed(2))} credit. Refund it first.`
            : `The master folio still has ${naira(balance)} to pay. Take payment${folio.corporateAccountId ? ' or settle it to the city ledger' : ''}.`,
        )
      }
      const now = new Date()
      await tx
        .update(folios)
        .set({
          status: 'settled',
          settledAt: now,
          settledBusinessDate: money.hotel.businessDate,
          updatedAt: now,
        })
        .where(eq(folios.id, folio.id))
      await recordAuditMany(tx, access, [
        {
          action: 'folio.settled',
          entityType: 'folio',
          entityId: folio.id,
          propertyId: money.hotel.id,
          businessDate: money.hotel.businessDate,
          after: {
            folioId: folio.id,
            folio: 'M',
            number: folio.number,
            reservationNumber: money.loaded.reservation.number,
            groupName: money.loaded.reservation.groupName,
            balance,
          },
        },
      ])
      return {
        propertyId: money.hotel.id,
        result: { folioId: folio.id, status: 'settled' as const },
      }
    },
  )
}
