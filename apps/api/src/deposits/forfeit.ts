// deposits.forfeit (spec: "Forfeit"): a GM, finance or the owner keeps a cancelled or no-show
// booking's credit as revenue, with a reason, as a `deposit_forfeited` charge equal to the credit
// (taxes backed out as for penalties: a legal check). Needs a personal sign-in, not a PIN session.
import { dec, type PostingView, SYSTEM_CHARGES, taxLines, toAmount } from '@vento/shared'
import { recordAudit } from '../audit/record.ts'
import { rulesInForceFor } from '../finance/taxes.ts'
import {
  balanceOf,
  guestNameOf,
  hashOf,
  holdStay,
  inMoneyTransaction,
  lockFolios,
  type MoneyDb,
  requireMoney,
} from '../folios/context.ts'
import {
  FORFEIT_ONLY,
  folioNotFound,
  forfeitNotAllowed,
  nothingToForfeit,
} from '../folios/errors.ts'
import { getPostingView } from '../folios/one.ts'
import { requireOpenFolio } from '../folios/post.ts'
import { writeCharge } from '../folios/write.ts'
import { findFolio } from '../payments/refund.ts'
import type { Access } from '../tenancy/access.ts'

export async function forfeitDeposit(
  db: MoneyDb,
  access: Access,
  input: { idempotencyKey: string; folioId: string; reason: string },
): Promise<PostingView> {
  requireMoney(access, 'deposit.forfeit', FORFEIT_ONLY)
  const found = await findFolio(db, access, input.folioId)
  const result = await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'forfeit', hash: hashOf(input) },
    async (tx) => {
      const money = await holdStay(tx, access, found.stayId)
      // A group's master folio follows the group, not its first room (brick 14).
      const status = found.letter === 'M' ? money.loaded.reservation.status : money.stay.status
      if (status !== 'cancelled' && status !== 'no_show') throw forfeitNotAllowed()
      const locked = await lockFolios(tx, money.stay.id)
      const folio = locked.find((row) => row.id === found.id)
      if (!folio) throw folioNotFound()
      requireOpenFolio(folio, money.hotel.timeZone)
      const credit = dec(await balanceOf(tx, folio.id)).negated()
      if (credit.lessThanOrEqualTo(0)) throw nothingToForfeit()
      const rules = await rulesInForceFor(tx, access, money.hotel, money.hotel.businessDate)
      const breakdown = taxLines({
        amount: toAmount(credit),
        currency: 'NGN',
        pricing: 'inclusive',
        category: SYSTEM_CHARGES.deposit_forfeited.category,
        rules,
      })
      const posting = await writeCharge(
        tx,
        access,
        { propertyId: money.hotel.id, businessDate: money.hotel.businessDate },
        {
          folioId: folio.id,
          code: 'deposit_forfeited',
          breakdown,
          qty: 1,
          unitGross: breakdown.gross,
          source: 'forfeit',
          description: input.reason.trim().slice(0, 80),
        },
      )
      await recordAudit(tx, access, {
        action: 'deposit.forfeited',
        entityType: 'folio',
        entityId: folio.id,
        propertyId: money.hotel.id,
        businessDate: money.hotel.businessDate,
        reason: input.reason,
        after: {
          reservationId: money.loaded.reservation.id,
          reservationNumber: money.loaded.reservation.number,
          guestName: guestNameOf(money.loaded),
          amount: breakdown.gross,
          postingId: posting.id,
          status: money.stay.status,
        },
      })
      return { propertyId: money.hotel.id, result: { postingId: posting.id } }
    },
  )
  return getPostingView(db, access, result.postingId)
}
