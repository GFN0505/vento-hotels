// The nights night audit posts (spec: "Step 3: post room and tax"): every night dated on or before
// the business date D of a stay in house, without an unreversed charge (decision 0033's index). Nights
// from before brick 13 shipped, or a failed earlier audit, are caught up the same way. A night after
// D is never posted. Read by the preview (priced once with the rules of every date) and by the
// posting pass (which re-reads each stay under its locks).
import {
  dec,
  type NightTaxes,
  nightTaxes,
  type Routing,
  roomNightsLetter,
  toAmount,
} from '@vento/shared'
import { and, asc, eq, getTableColumns, inArray, isNull, lte } from 'drizzle-orm'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { folios, roomNightCharges } from '../db/schema/folios.ts'
import { stayNights, stays } from '../db/schema/reservations.ts'
import type { Hotel } from '../finance/context.ts'
import { rulesByNight } from '../finance/taxes.ts'
import type { StoredTerms } from '../reservations/change/load.ts'
import type { Access } from '../tenancy/access.ts'
import type { Reader } from './context.ts'

type NightRow = typeof stayNights.$inferSelect

export async function pendingNights(
  db: Reader,
  access: Pick<Access, 'organizationId'>,
  hotel: { id: string },
  through: string,
) {
  return db
    .select({
      night: getTableColumns(stayNights),
      routing: stays.routing,
      billToAccountId: stays.billToAccountId,
      terms: stays.terms,
    })
    .from(stayNights)
    .innerJoin(stays, eq(stays.id, stayNights.stayId))
    .leftJoin(
      roomNightCharges,
      and(
        eq(roomNightCharges.stayNightId, stayNights.id),
        isNull(roomNightCharges.reversalPostingId),
      ),
    )
    .where(
      and(
        eq(stays.organizationId, access.organizationId),
        eq(stays.propertyId, hotel.id),
        eq(stays.status, 'checked_in'),
        lte(stayNights.date, through),
        isNull(roomNightCharges.id),
      ),
    )
    .orderBy(asc(stays.id), asc(stayNights.date))
}

// The stays with a night still to post, in id order (the posting pass's work list).
export async function pendingStayIds(
  db: Reader,
  access: Pick<Access, 'organizationId'>,
  hotel: { id: string },
  through: string,
): Promise<string[]> {
  const rows = await pendingNights(db, access, hotel, through)
  return [...new Set(rows.map((row) => row.night.stayId))]
}

type Priced = { stayId: string; routing: Routing; billTo: string | null; taxes: NightTaxes }

const add = (a: string, b: string) => toAmount(dec(a).plus(b))

export const emptyPreview = () => ({
  stays: 0,
  nights: 0,
  roomNet: '0.00',
  mealNet: '0.00',
  taxes: [] as { name: string; ratePercent: string; amount: string }[],
  rounding: '0.00',
  gross: '0.00',
  toGuest: '0.00',
  toCompany: '0.00',
  companies: [] as { accountName: string; stays: number; gross: string }[],
})

// What step 3 will post: rooms, nights, the room and meals parts before taxes, each tax, the total,
// and the split between guest folios and company folios (by account).
export async function previewOf(db: Reader, access: Pick<Access, 'organizationId'>, hotel: Hotel) {
  const rows = await pendingNights(db, access, hotel, hotel.businessDate)
  const empty = emptyPreview()
  if (rows.length === 0) return empty
  const rules = await rulesByNight(
    db,
    access,
    hotel,
    rows.map((row) => row.night.date),
  )
  // A stay billed to an account sends its nights to Folio B when routing says so (check-out's rule:
  // without an account, a routing to B with no Folio B yet stays on A).
  const withB = new Set(
    (
      await db
        .select({ stayId: folios.stayId })
        .from(folios)
        .where(
          and(
            eq(folios.organizationId, access.organizationId),
            eq(folios.propertyId, hotel.id),
            eq(folios.letter, 'B'),
          ),
        )
    ).map((row) => row.stayId),
  )
  const priced: Priced[] = rows.map((row) => ({
    stayId: row.night.stayId,
    routing: row.routing,
    billTo: row.billToAccountId,
    taxes: nightTaxes(
      row.night as NightRow,
      rules.get(row.night.date) ?? [],
      (row.terms as StoredTerms).pricesIncludeTaxes,
    ),
  }))
  const names = new Map<string, string>()
  const accountIds = [...new Set(priced.map((p) => p.billTo).filter((id): id is string => !!id))]
  if (accountIds.length) {
    const accounts = await db
      .select({ id: corporateAccounts.id, name: corporateAccounts.name })
      .from(corporateAccounts)
      .where(
        and(
          eq(corporateAccounts.organizationId, access.organizationId),
          inArray(corporateAccounts.id, accountIds),
        ),
      )
    for (const account of accounts) names.set(account.id, account.name)
  }
  const out = { ...empty, stays: new Set(priced.map((p) => p.stayId)).size, nights: priced.length }
  const taxes = new Map<string, { name: string; ratePercent: string; amount: string }>()
  const companies = new Map<string, { accountName: string; stays: Set<string>; gross: string }>()
  for (const p of priced) {
    out.roomNet = add(out.roomNet, p.taxes.room.net)
    if (p.taxes.meal) out.mealNet = add(out.mealNet, p.taxes.meal.net)
    out.rounding = add(out.rounding, p.taxes.rounding)
    out.gross = add(out.gross, p.taxes.gross)
    for (const line of [...p.taxes.room.lines, ...(p.taxes.meal?.lines ?? [])]) {
      const key = `${line.name}|${line.ratePercent}`
      const was = taxes.get(key) ?? {
        name: line.name,
        ratePercent: line.ratePercent,
        amount: '0.00',
      }
      taxes.set(key, { ...was, amount: add(was.amount, line.amount) })
    }
    const toB = roomNightsLetter(p.routing) === 'B' && (p.billTo !== null || withB.has(p.stayId))
    if (toB && p.billTo) {
      out.toCompany = add(out.toCompany, p.taxes.gross)
      const company = companies.get(p.billTo) ?? {
        accountName: names.get(p.billTo) ?? 'Company',
        stays: new Set<string>(),
        gross: '0.00',
      }
      company.stays.add(p.stayId)
      company.gross = add(company.gross, p.taxes.gross)
      companies.set(p.billTo, company)
    } else {
      out.toGuest = add(out.toGuest, p.taxes.gross)
    }
  }
  out.taxes = [...taxes.values()]
  out.companies = [...companies.values()].map((c) => ({
    accountName: c.accountName,
    stays: c.stays.size,
    gross: c.gross,
  }))
  return out
}
