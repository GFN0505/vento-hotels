// A corporate account's exposure (spec: "Credit check", owner's answer to question 1): what it owes
// with every company of the group + the in-house charges on its other open company folios at every
// hotel (their balances, plus room nights already slept and not yet posted: nights before each
// hotel's business date, until brick 13 posts them nightly) + the bill being settled. Group-wide
// whatever the reader's hotels, because the limit is. In-house charges are read without locks: the
// limit is enforced when credit is given (the settlement), which is serialized on the account row
// (lock 2e). `creditCheck` is pure.
import {
  type CreditCheck,
  creditLeft,
  creditStatus,
  dec,
  formatAccountNumber,
  roomNightsLetter,
  toAmount,
} from '@vento/shared'
import { and, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm'
import { owedByAccount } from '../city-ledger/balances.ts'
import { folios } from '../db/schema/folios.ts'
import { stays } from '../db/schema/reservations.ts'
import { groupHotelsById } from '../finance/context.ts'
import type { Reader } from '../folios/context.ts'
import { priceNights, totalOf, unpostedNights } from '../folios/room-nights.ts'
import type { StoredTerms } from '../reservations/change/load.ts'

export type ExposureParts = { owes: string; inHouse: string }

export type AccountForCredit = {
  id: string
  name: string
  number: number
  creditLimit: string
}

// The check the Settle step shows and the server enforces: within, or over (and how the settler
// may go over: with their own `credit_limit.exceed` and a reason, or by asking).
export function creditCheck(
  account: AccountForCredit,
  parts: ExposureParts,
  thisBill: string,
  canExceed: boolean,
): CreditCheck {
  const exposure = toAmount(dec(parts.owes).plus(parts.inHouse).plus(thisBill))
  const over = dec(exposure).minus(account.creditLimit)
  const isOver = over.greaterThan(0)
  return {
    accountId: account.id,
    accountName: account.name,
    accountNumber: formatAccountNumber(account.number),
    limit: toAmount(account.creditLimit),
    owes: toAmount(parts.owes),
    inHouse: toAmount(parts.inHouse),
    thisBill: toAmount(thisBill),
    exposure,
    left: creditLeft(exposure, account.creditLimit),
    overBy: isOver ? toAmount(over) : null,
    status: creditStatus(exposure, account.creditLimit),
    over: isOver ? (canExceed ? 'exceed' : 'ask') : null,
  }
}

// In-house charges for one account, leaving out the stay being settled (its bill is `thisBill`).
export async function inHouseCharges(
  db: Reader,
  organizationId: string,
  accountId: string,
  except: { stayId?: string; folioId?: string } = {},
): Promise<string> {
  // Open company folios: their posted balance.
  const open = await db
    .select({
      balance: sql<string>`coalesce((select sum(p.gross) from folio_postings p where p.folio_id = ${folios.id}), 0)::numeric(14,2)::text`,
    })
    .from(folios)
    .where(
      and(
        eq(folios.organizationId, organizationId),
        eq(folios.corporateAccountId, accountId),
        eq(folios.status, 'open'),
        ...(except.folioId ? [ne(folios.id, except.folioId)] : []),
        // The stay's own folios; a group's master folio on that stay is the group's (brick 14).
        ...(except.stayId
          ? [sql`(${folios.stayId} <> ${except.stayId} or ${folios.letter} = 'M')`]
          : []),
      ),
    )
  let total = open.reduce((sum, row) => sum.plus(row.balance), dec('0'))
  // Guests in house billed to the account: nights slept and not yet posted to its folio.
  const inHouse = await db
    .select({
      id: stays.id,
      propertyId: stays.propertyId,
      routing: stays.routing,
      terms: stays.terms,
    })
    .from(stays)
    .where(
      and(
        eq(stays.organizationId, organizationId),
        eq(stays.billToAccountId, accountId),
        eq(stays.status, 'checked_in'),
        isNotNull(stays.billToAccountId),
        ...(except.stayId ? [ne(stays.id, except.stayId)] : []),
      ),
    )
  const routed = inHouse.filter((s) => roomNightsLetter(s.routing) === 'B')
  if (routed.length) {
    const hotels = await groupHotelsById(db, organizationId, [
      ...new Set(routed.map((s) => s.propertyId)),
    ])
    for (const stay of routed) {
      const hotel = hotels.get(stay.propertyId)
      if (!hotel) continue
      const nights = await unpostedNights(db, stay.id, hotel.businessDate)
      const priced = await priceNights(
        db,
        { organizationId },
        hotel,
        stay.terms as Pick<StoredTerms, 'pricesIncludeTaxes'>,
        nights,
      )
      total = total.plus(totalOf(priced))
    }
  }
  return toAmount(total)
}

export async function exposureOf(
  db: Reader,
  organizationId: string,
  accountId: string,
  except: { stayId?: string; folioId?: string } = {},
): Promise<ExposureParts> {
  const [owes, inHouse] = await Promise.all([
    owedByAccount(db, organizationId, [accountId]),
    inHouseCharges(db, organizationId, accountId, except),
  ])
  return { owes: owes.get(accountId) ?? '0.00', inHouse }
}

// Exposure for many accounts at once (the list's meters): owed + in-house, without a bill.
export async function exposures(
  db: Reader,
  organizationId: string,
  accountIds: readonly string[],
): Promise<Map<string, string>> {
  const owed = await owedByAccount(db, organizationId, accountIds)
  const out = new Map<string, string>()
  // Only accounts with something in house need the slower read.
  const busy = accountIds.length
    ? await db
        .select({ id: stays.billToAccountId })
        .from(stays)
        .where(
          and(
            eq(stays.organizationId, organizationId),
            inArray(stays.billToAccountId, [...accountIds]),
            eq(stays.status, 'checked_in'),
          ),
        )
    : []
  const openFolios = accountIds.length
    ? await db
        .select({ id: folios.corporateAccountId })
        .from(folios)
        .where(
          and(
            eq(folios.organizationId, organizationId),
            inArray(folios.corporateAccountId, [...accountIds]),
            eq(folios.status, 'open'),
          ),
        )
    : []
  const needs = new Set([...busy, ...openFolios].map((row) => row.id).filter(Boolean))
  for (const id of accountIds) {
    const inHouse = needs.has(id) ? await inHouseCharges(db, organizationId, id) : '0.00'
    out.set(id, toAmount(dec(owed.get(id) ?? '0').plus(inHouse)))
  }
  return out
}
