// Brick 12's approval kind `credit_limit` (decision 0027, spec "Approval kind credit_limit"): a
// settlement to the city ledger that takes a corporate account over its credit limit, asked by a
// settler without `credit_limit.exceed`. Evaluated from the stored rows (the client sends the folio,
// whether it is a check-out, and the reason): the folio's balance (with the room nights still to post
// at check-out), the account and its exposure. Value = the amount over the limit. Bound by
// city-ledger/bindings.ts and checked again when the settlement uses it. Approvers are asked in role
// order: GM, finance, group admin, owner; never the requester.
import {
  type CreditLimitTarget,
  dec,
  type FolioApprovalSubject,
  folioLabel,
  type Permission,
  roleLabel,
  toAmount,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { creditLimitBinding } from '../../city-ledger/bindings.ts'
import {
  accountArchived,
  cityLedgerOff,
  naira,
  noCredit,
  notACompanyFolio,
  nothingToSettle,
  SETTLE_ONLY,
  withinCreditLimit,
} from '../../city-ledger/errors.ts'
import { accountFor, settleOption } from '../../city-ledger/settle.ts'
import type { Database } from '../../db/client.ts'
import { folios } from '../../db/schema/folios.ts'
import { guests, reservations, stays } from '../../db/schema/reservations.ts'
import { rooms } from '../../db/schema/rooms.ts'
import { balanceOf, requireMoney } from '../../folios/context.ts'
import { folioNotFound } from '../../folios/errors.ts'
import { prepareCheckOut } from '../../reservations/check-out/check-out.ts'
import { readBookingHotel } from '../../reservations/context.ts'
import { type Access, can, scopeToProperties } from '../../tenancy/access.ts'

type Reader = Pick<Database, 'select' | 'execute'>
type Context = { now: Date; deviceName: string | null }

export const CREDIT_LIMIT = {
  kind: 'credit_limit',
  permission: 'credit_limit.exceed' as Permission,
  valueKind: 'amount_ngn',
} as const

export type EvaluatedCreditLimit = {
  kind: 'credit_limit'
  permission: Permission
  hotel: { id: string; name: string; businessDate: string; timeZone: string }
  value: string
  bindingHash: string
  subject: FolioApprovalSubject
  actionKey: string
  requesterLimit: string | null
  order: 'credit'
  excluded: string | null
  // Over the limit at all (asking is refused when it isn't).
  over: boolean
  accountName: string
}

// The folio named: a company Folio B, or (at check-out, before Folio B is made) the stay's id.
async function resolve(db: Reader, access: Access, folioId: string) {
  const [folio] = await db
    .select()
    .from(folios)
    .where(
      and(
        eq(folios.id, folioId),
        eq(folios.organizationId, access.organizationId),
        scopeToProperties(access, folios.propertyId),
      ),
    )
  if (folio) {
    if (folio.letter !== 'B' || !folio.corporateAccountId) throw notACompanyFolio()
    return {
      stayId: folio.stayId,
      propertyId: folio.propertyId,
      accountId: folio.corporateAccountId,
      folio,
    }
  }
  const [stay] = await db
    .select({ id: stays.id, propertyId: stays.propertyId, billTo: stays.billToAccountId })
    .from(stays)
    .where(
      and(
        eq(stays.id, folioId),
        eq(stays.organizationId, access.organizationId),
        scopeToProperties(access, stays.propertyId),
      ),
    )
  if (!stay) throw folioNotFound()
  if (!stay.billTo) throw notACompanyFolio()
  return { stayId: stay.id, propertyId: stay.propertyId, accountId: stay.billTo, folio: null }
}

async function about(db: Reader, stayId: string) {
  const [row] = await db
    .select({
      number: reservations.number,
      firstName: guests.firstName,
      lastName: guests.lastName,
      roomNumber: rooms.number,
    })
    .from(stays)
    .innerJoin(reservations, eq(reservations.id, stays.reservationId))
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .leftJoin(rooms, eq(rooms.id, stays.roomId))
    .where(eq(stays.id, stayId))
  if (!row) throw folioNotFound()
  return row
}

export async function evaluateCreditLimit(
  db: Reader,
  access: Access,
  target: CreditLimitTarget,
  context: Context,
): Promise<EvaluatedCreditLimit> {
  requireMoney(access, 'city_ledger.settle', SETTLE_ONLY)
  const found = await resolve(db, access, target.folioId)
  const hotel = await readBookingHotel(db, access, found.propertyId)
  const account = await accountFor(db, access.organizationId, found.accountId)
  let bill: string
  if (target.checkOut) {
    // What check-out will settle: Folio B after the room nights it posts.
    const prep = await prepareCheckOut(db, access, { stayId: found.stayId })
    bill = prep.folios.find((f) => f.letter === 'B')?.balance ?? '0.00'
  } else {
    if (!found.folio) throw folioNotFound()
    bill = await balanceOf(db, found.folio.id)
  }
  const option = await settleOption(db, access, {
    hotel,
    accountId: account.id,
    stayId: found.stayId,
    folioId: found.folio?.id ?? null,
    bill,
  })
  if (!option.check) {
    if (account.archivedAt) throw accountArchived(account.name)
    if (dec(account.creditLimit).lessThanOrEqualTo(0)) throw noCredit(account.name, true)
    if (option.blocked?.startsWith('City ledger')) throw cityLedgerOff(hotel.name)
    throw nothingToSettle('B')
  }
  const check = option.check
  const reason = target.reason.trim()
  const who = await about(db, found.stayId)
  const subject: FolioApprovalSubject = {
    folioAction: 'credit_limit',
    hotelName: hotel.name,
    guestName: `${who.firstName} ${who.lastName}`,
    reservationNumber: who.number,
    roomNumber: who.roomNumber,
    folioLabel: folioLabel('B', account.name),
    amount: toAmount(bill),
    what: `Settle to ${account.name}`,
    detail: check.overBy
      ? `${naira(check.overBy)} over its ${naira(check.limit)} limit · owes ${naira(check.owes)}`
      : `Within its ${naira(check.limit)} limit`,
    correction: false,
    reason,
    requesterName: access.userName,
    requesterRole: roleLabel(access.role).toLowerCase(),
    requesterLimit: null,
    deviceName: context.deviceName,
  }
  return {
    kind: 'credit_limit',
    permission: CREDIT_LIMIT.permission,
    hotel,
    value: check.overBy ?? '0.00',
    bindingHash: creditLimitBinding({
      folioId: target.folioId,
      amount: bill,
      accountId: account.id,
      exposureBefore: toAmount(dec(check.owes).plus(check.inHouse)),
      reason,
    }),
    subject,
    actionKey: target.idempotencyKey,
    requesterLimit: null,
    order: 'credit',
    excluded: null,
    over: check.overBy !== null,
    accountName: account.name,
  }
}

// Asking makes sense only over the limit, for a settler who can't go over it themselves.
export function creditLimitNeeded(access: Access, evaluated: EvaluatedCreditLimit): void {
  if (!evaluated.over || can(access, 'credit_limit.exceed')) {
    throw withinCreditLimit(evaluated.accountName, evaluated.over)
  }
}
