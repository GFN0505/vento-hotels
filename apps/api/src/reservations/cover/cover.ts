// A stay's cover (spec "The rule", decision 0037): what the stay comes to, what the hotel has, what a
// Paystack request waiting brings and what the company covers, worked out by `coverOf`. Read from
// the stay's own folios in the organization; in a transaction (`lock`) the folios are held FOR SHARE
// after the reservation (brick 10's 2d) and the corporate account row FOR NO KEY UPDATE (brick 12's
// 2e, which a company folio's foreign key doesn't block), so two check-ins billed to one account
// can't both spend its last credit.
import {
  type CoverFigures,
  type CoverSnapshot,
  type CoverView,
  coverOf,
  dec,
  roomNightsLetter,
  toAmount,
} from '@vento/shared'
import { and, eq, gt, inArray, ne, sql } from 'drizzle-orm'
import { exposureOf } from '../../corporate/exposure.ts'
import { corporateAccounts } from '../../db/schema/corporate.ts'
import { folios } from '../../db/schema/folios.ts'
import { paymentRequests } from '../../db/schema/paystack.ts'
import { stays } from '../../db/schema/reservations.ts'
import type { Hotel } from '../../finance/context.ts'
import { groupHotelsById } from '../../finance/context.ts'
import type { Reader, Tx } from '../../folios/context.ts'
import { priceNights, totalOf, unpostedNights } from '../../folios/room-nights.ts'
import type { Access } from '../../tenancy/access.ts'
import type { NightRow, StoredTerms } from '../change/load.ts'
import { masterCover } from './master.ts'
import { paymentsOf } from './payments.ts'

export type CoverStay = {
  id: string
  departure: string
  terms: unknown
  routing: 'none' | 'room_nights' | 'everything'
  billToAccountId: string | null
  // A group room routes to its group's master folio when the reservation has one (brick 14).
  reservationId?: string
}

export type StayCover = {
  figures: CoverFigures
  view: CoverView
  unconfirmedTransfers: string
  company: { accountId: string; name: string; amount: string } | null
  // Brick 14: what the group's master folio covers of this room's routed nights.
  master: { folioId: string; name: string; amount: string } | null
}

export type PlannedNight = Pick<NightRow, 'date' | 'soldPrice' | 'extraAdult' | 'mealAllocation'>

type Options = {
  // Inside the check-in, walk-in or change transaction: take the locks.
  lock?: boolean
  // A change not saved yet: the nights the stay would have (those not yet posted are priced).
  nights?: readonly PlannedNight[]
  now?: Date
  // The lists skip the credit check (the sheet makes it): the company covers its routed part.
  credit?: boolean
}

// The routed nights still to come of the account's other guests in house, at every hotel: nights
// from each hotel's business date to departure, not yet posted (the nights before are exposure).
async function nightsToCome(db: Reader, organizationId: string, accountId: string, stayId: string) {
  const others = await db
    .select({
      id: stays.id,
      propertyId: stays.propertyId,
      departure: stays.departure,
      routing: stays.routing,
      terms: stays.terms,
    })
    .from(stays)
    .where(
      and(
        eq(stays.organizationId, organizationId),
        eq(stays.billToAccountId, accountId),
        eq(stays.status, 'checked_in'),
        ne(stays.id, stayId),
      ),
    )
  const routed = others.filter((s) => roomNightsLetter(s.routing) === 'B')
  if (!routed.length) return dec('0')
  const hotels = await groupHotelsById(db, organizationId, [
    ...new Set(routed.map((s) => s.propertyId)),
  ])
  let total = dec('0')
  for (const stay of routed) {
    const hotel = hotels.get(stay.propertyId)
    if (!hotel) continue
    const nights = (await unpostedNights(db, stay.id, stay.departure)).filter(
      (night) => night.date >= hotel.businessDate,
    )
    const priced = await priceNights(
      db,
      { organizationId },
      hotel,
      stay.terms as Pick<StoredTerms, 'pricesIncludeTaxes'>,
      nights,
    )
    total = total.plus(totalOf(priced))
  }
  return total
}

// What the company covers: only a stay routed to an active account that pays for something.
async function companyOf(
  db: Reader | Tx,
  access: Pick<Access, 'organizationId'>,
  stay: CoverStay,
  context: { bBalance: string; unposted: string; total: string; lock: boolean; credit: boolean },
) {
  if (!stay.billToAccountId || stay.routing === 'none') return null
  const query = db
    .select()
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.id, stay.billToAccountId),
        eq(corporateAccounts.organizationId, access.organizationId),
      ),
    )
  const [account] = context.lock ? await query.for('no key update') : await query
  if (!account || account.archivedAt || account.paysFor === 'nothing') return null
  const routed =
    stay.routing === 'everything'
      ? context.total
      : toAmount(dec(context.bBalance).plus(context.unposted))
  if (!context.credit) {
    return {
      accountId: account.id,
      name: account.name,
      routed,
      creditLeft: routed,
      pays: stay.routing,
    }
  }
  const exposure = await exposureOf(db, access.organizationId, account.id, { stayId: stay.id })
  const toCome = await nightsToCome(db, access.organizationId, account.id, stay.id)
  const creditLeft = toAmount(
    dec(account.creditLimit).minus(exposure.owes).minus(exposure.inHouse).minus(toCome),
  )
  return {
    accountId: account.id,
    name: account.name,
    routed,
    creditLeft,
    pays: stay.routing,
  }
}

export async function stayCover(
  db: Reader | Tx,
  access: Pick<Access, 'organizationId'>,
  hotel: Hotel,
  stay: CoverStay,
  options: Options = {},
): Promise<StayCover> {
  const now = options.now ?? new Date()
  const folioQuery = db
    .select({ id: folios.id, letter: folios.letter })
    .from(folios)
    .where(
      and(
        eq(folios.stayId, stay.id),
        eq(folios.organizationId, access.organizationId),
        // A group's master folio sits on its first stay but isn't that guest's (decision 0038).
        ne(folios.letter, 'M'),
      ),
    )
  const stayFolios = options.lock ? await folioQuery.for('share') : await folioQuery
  const money = await paymentsOf(
    db,
    stay.id,
    stayFolios.map((f) => f.id),
    stayFolios.find((f) => f.letter === 'B')?.id ?? null,
  )
  const terms = stay.terms as Pick<StoredTerms, 'pricesIncludeTaxes'>
  // priceNights reads only the date and the prices of a night.
  const nights = options.nights
    ? (options.nights.filter((night) => !money.postedNights.has(night.date)) as NightRow[])
    : await unpostedNights(db, stay.id, stay.departure)
  const unposted = totalOf(await priceNights(db, access, hotel, terms, nights))
  const total = toAmount(dec(money.charges).plus(unposted))

  const waiting = stayFolios.length
    ? await db
        .select({
          kind: paymentRequests.kind,
          applied: paymentRequests.applied,
          expiresAt: paymentRequests.expiresAt,
        })
        .from(paymentRequests)
        .where(
          and(
            inArray(
              paymentRequests.folioId,
              stayFolios.map((f) => f.id),
            ),
            eq(paymentRequests.status, 'waiting'),
            gt(paymentRequests.expiresAt, now),
            // A booking site checkout isn't a guest paying at the desk (Stage 4 brick 2).
            sql`${paymentRequests.kind}::text <> 'checkout'`,
          ),
        )
    : []
  const paystackWaiting = toAmount(waiting.reduce((sum, r) => sum.plus(r.applied), dec('0')))
  // Brick 14: a group room routing to the master folio, with no corporate account, is covered by
  // what the master folio holds (master.ts).
  const master =
    stay.routing !== 'none' && !stay.billToAccountId && stay.reservationId
      ? await masterCover(db, access, hotel, stay.reservationId, stay.id, {
          lock: Boolean(options.lock),
          now,
        })
      : null
  const routedToMaster = master ? (stay.routing === 'everything' ? total : unposted) : null
  const company = await companyOf(db, access, stay, {
    bBalance: money.bBalance,
    unposted,
    total,
    lock: Boolean(options.lock),
    credit: options.credit !== false,
  })
  const figures = coverOf({
    total,
    received: money.received,
    paystackWaiting,
    company: company
      ? { routed: company.routed, creditLeft: company.creditLeft }
      : master && routedToMaster
        ? { routed: routedToMaster, creditLeft: master.holds }
        : null,
  })
  const first = waiting[0]
  return {
    figures,
    unconfirmedTransfers: toAmount(
      money.unconfirmed.reduce((sum, row) => sum.plus(row.amount), dec('0')),
    ),
    company: company
      ? { accountId: company.accountId, name: company.name, amount: figures.company }
      : null,
    master:
      master && !company
        ? { folioId: master.folioId, name: master.name, amount: figures.company }
        : null,
    view: {
      total: figures.total,
      received: figures.received,
      paystackWaiting: figures.paystackWaiting,
      notCovered: figures.notCovered,
      covered: figures.covered,
      payments: money.counted,
      unconfirmed: money.unconfirmed,
      paystack: first
        ? {
            // Checkouts aren't read here (above), so a desk request: a transfer or a card.
            kind: first.kind === 'card' ? ('card' as const) : ('transfer' as const),
            applied: paystackWaiting,
            expiresAt: first.expiresAt.toISOString(),
          }
        : null,
      company: company
        ? {
            accountId: company.accountId,
            name: company.name,
            amount: figures.company,
            creditLeft: company.creditLeft,
            routed: company.routed,
            pays: company.pays === 'everything' ? 'everything' : 'room_nights',
          }
        : null,
      master:
        master && !company
          ? {
              folioId: master.folioId,
              name: master.name,
              amount: figures.company,
              holds: master.holds,
              routed: routedToMaster ?? '0.00',
            }
          : null,
      at: now.toISOString(),
    },
  }
}

// The snapshot kept on the stay and in `stay.checked_in`.
export function coverSnapshot(
  cover: StayCover,
  payLater: CoverSnapshot['payLater'],
): CoverSnapshot {
  return {
    total: cover.figures.total,
    received: cover.figures.received,
    unconfirmedTransfers: cover.unconfirmedTransfers,
    paystackWaiting: cover.figures.paystackWaiting,
    company: cover.company,
    ...(cover.master ? { master: cover.master } : {}),
    notCovered: cover.figures.notCovered,
    payLater,
  }
}

// A change to an in-house stay that raises its total is checked (spec "Where it applies"); before
// arrival, shortening, and moves at the booked price aren't.
export const changeRaisesInHouse = (priced: {
  stay: { status: string }
  totals: { total: string }
  beforeTotal: string
}) =>
  priced.stay.status === 'checked_in' && dec(priced.totals.total).greaterThan(priced.beforeTotal)

// The cover the stay would have after a change not saved yet (the quote and the approval).
export async function changeCover(
  db: Reader,
  access: Pick<Access, 'organizationId'>,
  hotel: Hotel,
  priced: {
    stay: CoverStay & { status: string }
    input: { departure: string }
    nights: readonly PlannedNight[]
    totals: { total: string }
    beforeTotal: string
  },
): Promise<StayCover | null> {
  if (!changeRaisesInHouse(priced)) return null
  return stayCover(
    db,
    access,
    hotel,
    { ...priced.stay, departure: priced.input.departure },
    { nights: priced.nights },
  )
}
