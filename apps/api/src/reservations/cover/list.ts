// The Arrivals list's cover cell for many stays at once (spec "Lists"): one query each for the folios,
// their money, the nights still to post, the Paystack requests waiting and the corporate accounts,
// then `coverOf` per stay in memory. Company credit isn't checked here (the sheet does): an active
// account that pays for something covers its routed part.
import { type CoverFigures, coverOf, dec, nightTaxes, toAmount } from '@vento/shared'
import { and, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm'
import { corporateAccounts } from '../../db/schema/corporate.ts'
import { folios, roomNightCharges } from '../../db/schema/folios.ts'
import { paymentRequests } from '../../db/schema/paystack.ts'
import { stayNights } from '../../db/schema/reservations.ts'
import type { Hotel } from '../../finance/context.ts'
import { rulesByNight } from '../../finance/taxes.ts'
import type { Reader } from '../../folios/context.ts'
import type { Access } from '../../tenancy/access.ts'
import type { CoverStay } from './cover.ts'
import { type MasterCover, masterCover } from './master.ts'
import { moneyOfStay, moneyRows } from './payments.ts'

export type ListCover = { figures: CoverFigures; companyName: string | null }

export async function listCovers(
  db: Reader,
  access: Access,
  hotel: Hotel,
  list: readonly CoverStay[],
  now = new Date(),
): Promise<Map<string, ListCover>> {
  const out = new Map<string, ListCover>()
  if (list.length === 0) return out
  const ids = list.map((s) => s.id)
  const folioRows = await db
    .select({ id: folios.id, stayId: folios.stayId, letter: folios.letter })
    .from(folios)
    .where(
      and(
        inArray(folios.stayId, ids),
        eq(folios.organizationId, access.organizationId),
        // A group's master folio covers through masterCover below, not as a stay's own folio.
        ne(folios.letter, 'M'),
      ),
    )
  const folioIds = folioRows.map((f) => f.id)
  const [read, nights, waiting, accounts] = await Promise.all([
    moneyRows(db, ids, folioIds),
    db
      .select({
        stayId: stayNights.stayId,
        date: stayNights.date,
        soldPrice: stayNights.soldPrice,
        extraAdult: stayNights.extraAdult,
        mealAllocation: stayNights.mealAllocation,
      })
      .from(stayNights)
      .leftJoin(
        roomNightCharges,
        and(
          eq(roomNightCharges.stayNightId, stayNights.id),
          isNull(roomNightCharges.reversalPostingId),
        ),
      )
      .where(and(inArray(stayNights.stayId, ids), isNull(roomNightCharges.id))),
    folioIds.length
      ? db
          .select({ folioId: paymentRequests.folioId, applied: paymentRequests.applied })
          .from(paymentRequests)
          .where(
            and(
              inArray(paymentRequests.folioId, folioIds),
              eq(paymentRequests.status, 'waiting'),
              gt(paymentRequests.expiresAt, now),
              sql`${paymentRequests.kind}::text <> 'checkout'`,
            ),
          )
      : [],
    (() => {
      const accountIds = [
        ...new Set(list.map((s) => s.billToAccountId).filter((id): id is string => Boolean(id))),
      ]
      return accountIds.length
        ? db
            .select({
              id: corporateAccounts.id,
              name: corporateAccounts.name,
              paysFor: corporateAccounts.paysFor,
              archivedAt: corporateAccounts.archivedAt,
            })
            .from(corporateAccounts)
            .where(
              and(
                inArray(corporateAccounts.id, accountIds),
                eq(corporateAccounts.organizationId, access.organizationId),
              ),
            )
        : []
    })(),
  ])
  // Brick 14: what each group's master folio holds, for its rooms that route to it.
  const masters = new Map<string, MasterCover | null>()
  for (const stay of list) {
    if (stay.routing === 'none' || stay.billToAccountId || !stay.reservationId) continue
    if (!masters.has(stay.reservationId)) {
      masters.set(
        stay.reservationId,
        await masterCover(db, access, hotel, stay.reservationId, null, { now }),
      )
    }
  }
  const rules = nights.length
    ? await rulesByNight(db, access, hotel, [...new Set(nights.map((n) => n.date))])
    : new Map()
  for (const stay of list) {
    const mine = folioRows.filter((f) => f.stayId === stay.id)
    const money = moneyOfStay(
      read,
      stay.id,
      mine.map((f) => f.id),
      mine.find((f) => f.letter === 'B')?.id ?? null,
    )
    const inclusive = (stay.terms as { pricesIncludeTaxes: boolean }).pricesIncludeTaxes
    const unposted = nights
      .filter((n) => n.stayId === stay.id && n.date < stay.departure)
      .reduce(
        (sum, n) => sum.plus(nightTaxes(n, rules.get(n.date) ?? [], inclusive).gross),
        dec('0'),
      )
    const total = toAmount(dec(money.charges).plus(unposted))
    const folioSet = new Set(mine.map((f) => f.id))
    const paystack = waiting
      .filter((w) => folioSet.has(w.folioId))
      .reduce((sum, w) => sum.plus(w.applied), dec('0'))
    const account = accounts.find((a) => a.id === stay.billToAccountId)
    const company =
      account && stay.routing !== 'none' && !account.archivedAt && account.paysFor !== 'nothing'
        ? stay.routing === 'everything'
          ? total
          : toAmount(dec(money.bBalance).plus(unposted))
        : null
    const master = stay.reservationId ? masters.get(stay.reservationId) : null
    const routedToMaster = master
      ? stay.routing === 'everything'
        ? total
        : toAmount(unposted)
      : null
    const figures = coverOf({
      total,
      received: money.received,
      paystackWaiting: toAmount(paystack),
      company: company
        ? { routed: company, creditLeft: company }
        : master && routedToMaster
          ? { routed: routedToMaster, creditLeft: master.holds }
          : null,
    })
    out.set(stay.id, {
      figures,
      companyName:
        account && dec(figures.company).greaterThan(0)
          ? account.name
          : master && dec(figures.company).greaterThan(0)
            ? 'the master folio'
            : null,
    })
  }
  return out
}
