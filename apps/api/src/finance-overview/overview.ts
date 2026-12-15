// finance.overview (spec: docs/specs/stage-5-finance-home.md): the money at a glance for one hotel
// or every hotel the member may see. Read only, a handful of aggregate queries:
// - Money in / out / profit: posted ledger lines on income and expense accounts tagged with the
//   hotels, as the P&L report reads them (ledger/pnl.ts); lines with no hotel only for All hotels and
//   only for a company all of whose hotels are in access (the report's company total rule).
// - Cash in the bank: the ledger balance of the accounts the company's bank accounts are mapped to,
//   as of the period's end, only for companies wholly in access; petty cash: the floats' entries now.
// - Owed to us: the corporate accounts list's Owes segment, summed (corporate/read.ts).
// - We owe: approved and part-paid bills less payments, with the Bills page's due this week and
//   overdue (payables/bill-view.ts).
import {
  addDays,
  addMonths,
  BILL_READERS,
  CITY_LEDGER_READERS,
  CORPORATE_READERS,
  dec,
  FINANCE_OVERVIEW_READERS,
  type FinanceOverview,
  type FinanceOverviewInput,
  financeOverviewInputSchema,
  monthFirstDay,
  monthLastDay,
  PETTY_CASH_READERS,
  type Permission,
  toAmount,
} from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { owedInView } from '../corporate/read.ts'
import { type GroupHotel, groupHotels } from '../corporate/scope.ts'
import { bills, pettyCashEntries, pettyCashFloats } from '../db/schema/payables.ts'
import { today } from '../finance/context.ts'
import type { Reader } from '../folios/context.ts'
import { noLedgerPermission, personalSignIn } from '../ledger/errors.ts'
import { openOf } from '../payables/sql.ts'
import {
  type Access,
  can,
  requireFeature,
  requireListableHotel,
  scopeToProperties,
} from '../tenancy/access.ts'
import { hotelNotFound } from '../tenancy/errors.ts'

export const OVERVIEW_ONLY = 'Only finance, the owner and your GM can open the money overview.'

const canAny = (access: Access, list: readonly Permission[]) => list.some((p) => can(access, p))
const ids = (list: readonly string[]) => sql`${sql.param([...list])}::uuid[]`

type Period = FinanceOverview['period']

// This month from the 1st through the last closed business date (the ledger posts at night audit);
// before the month's first close, last month in full. Last month: the same days, or all of it.
export function periodOf(businessDate: string, closed: string | null): Period {
  const current = businessDate.slice(0, 7)
  const partial = closed !== null && closed >= monthFirstDay(current)
  const month = partial ? current : addMonths(current, -1)
  const to = partial ? (closed as string) : monthLastDay(month)
  const before = addMonths(month, -1)
  const lastOfBefore = monthLastDay(before)
  const sameDay = `${before}-${to.slice(8)}`
  return {
    month,
    from: monthFirstDay(month),
    to,
    wholeMonth: !partial,
    previous: {
      month: before,
      from: monthFirstDay(before),
      to: partial && sameDay < lastOfBefore ? sameDay : lastOfBefore,
    },
  }
}

async function lastClosed(
  db: Reader,
  organizationId: string,
  hotelIds: readonly string[],
): Promise<string | null> {
  const result = await db.execute<{ closed: string | null }>(sql`
    select max(dc.business_date)::text as closed
    from day_closes dc join properties p on p.id = dc.property_id
    where dc.organization_id = ${organizationId}::uuid and dc.property_id = any(${ids(hotelIds)})
      and dc.business_date <= p.business_date`)
  return result.rows[0]?.closed ?? null
}

type PnlRow = {
  in_now: string
  out_now: string
  in_before: string
  out_before: string
  posted: boolean
}

async function profitAndLoss(
  db: Reader,
  organizationId: string,
  scope: { entityIds: string[]; hotelIds: string[]; wholeEntities: string[] },
  period: Period,
): Promise<NonNullable<FinanceOverview['profitAndLoss']>> {
  const now = sql`j.date between ${period.from}::date and ${period.to}::date`
  const before = sql`j.date between ${period.previous.from}::date and ${period.previous.to}::date`
  const result = await db.execute<PnlRow>(sql`
    select
      coalesce(sum(l.credit - l.debit) filter (where a.type = 'income' and ${now}), 0)::text as in_now,
      coalesce(sum(l.debit - l.credit) filter (where a.type = 'expense' and ${now}), 0)::text as out_now,
      coalesce(sum(l.credit - l.debit) filter (where a.type = 'income' and ${before}), 0)::text as in_before,
      coalesce(sum(l.debit - l.credit) filter (where a.type = 'expense' and ${before}), 0)::text as out_before,
      count(*) filter (where ${now}) > 0 as posted
    from ledger_journal_lines l
    join ledger_journals j on j.id = l.journal_id and j.status = 'posted'
    join ledger_accounts a on a.id = l.account_id and a.type in ('income', 'expense')
    where l.organization_id = ${organizationId}::uuid
      and l.entity_id = any(${ids(scope.entityIds)})
      and j.date between ${period.previous.from}::date and ${period.to}::date
      and (l.property_id = any(${ids(scope.hotelIds)})
        or l.entity_id = any(${ids(scope.wholeEntities)}))`)
  const row = result.rows[0]
  const figures = (moneyIn = '0', moneyOut = '0') => ({
    moneyIn: toAmount(moneyIn),
    moneyOut: toAmount(moneyOut),
    profit: toAmount(dec(moneyIn).minus(moneyOut)),
  })
  return {
    current: figures(row?.in_now, row?.out_now),
    previous: figures(row?.in_before, row?.out_before),
    posted: row?.posted ?? false,
  }
}

async function bankBalances(
  db: Reader,
  organizationId: string,
  entityIds: readonly string[],
  asOf: string,
): Promise<Map<string, string>> {
  if (entityIds.length === 0) return new Map()
  const result = await db.execute<{ entity_id: string; balance: string }>(sql`
    select l.entity_id, coalesce(sum(l.debit - l.credit), 0)::text as balance
    from ledger_journal_lines l
    join ledger_journals j on j.id = l.journal_id and j.status = 'posted'
    where l.organization_id = ${organizationId}::uuid
      and l.entity_id = any(${ids(entityIds)})
      and j.date <= ${asOf}::date
      and l.account_id in (
        select m.account_id from ledger_mappings m
        where m.organization_id = ${organizationId}::uuid and m.kind = 'bank_account'
          and m.entity_id = any(${ids(entityIds)}))
    group by l.entity_id`)
  return new Map(result.rows.map((r) => [r.entity_id, toAmount(r.balance)]))
}

// Petty cash and bills are scoped as their own pages scope them (the member's properties, or the
// chosen hotel), not by the active hotels above: a float or bill at an archived hotel still shows on
// its page, so it counts on the tile too.
const scopedTo = (access: Access, column: AnyPgColumn, propertyId: string | null) =>
  and(scopeToProperties(access, column), propertyId ? eq(column, propertyId) : undefined)

async function pettyCash(
  db: Reader,
  access: Access,
  propertyId: string | null,
): Promise<{ balance: string; floats: number }> {
  const [row] = await db
    .select({
      balance: sql<string>`coalesce(sum(${pettyCashEntries.amount}), 0)::text`,
      floats: sql<number>`count(distinct ${pettyCashFloats.id})::int`,
    })
    .from(pettyCashFloats)
    .leftJoin(pettyCashEntries, eq(pettyCashEntries.pettyCashId, pettyCashFloats.id))
    .where(
      and(
        eq(pettyCashFloats.organizationId, access.organizationId),
        scopedTo(access, pettyCashFloats.propertyId, propertyId),
      ),
    )
  return { balance: toAmount(row?.balance ?? '0'), floats: Number(row?.floats ?? 0) }
}

async function weOwe(
  db: Reader,
  access: Access,
  propertyId: string | null,
): Promise<NonNullable<FinanceOverview['weOwe']>> {
  // Calendar dates in Lagos, as the Bills page counts them, so the tile matches its filters.
  const now = today()
  const [row] = await db
    .select({
      total: sql<string>`coalesce(sum(${openOf}), 0)::text`,
      week: sql<string>`coalesce(sum(${openOf}) filter (where ${bills.dueDate} between ${now}::date and ${addDays(now, 7)}::date), 0)::text`,
      overdue: sql<string>`coalesce(sum(${openOf}) filter (where ${bills.dueDate} < ${now}::date), 0)::text`,
    })
    .from(bills)
    .where(
      and(
        eq(bills.organizationId, access.organizationId),
        scopedTo(access, bills.propertyId, propertyId),
        inArray(bills.status, ['approved', 'part_paid']),
      ),
    )
  return {
    total: toAmount(row?.total ?? '0'),
    dueThisWeek: toAmount(row?.week ?? '0'),
    overdue: toAmount(row?.overdue ?? '0'),
    today: now,
  }
}

type InView = {
  hotels: GroupHotel[]
  companies: { id: string; name: string; wholeCompany: boolean }[]
}

async function inView(db: Reader, access: Access, propertyId: string | null): Promise<InView> {
  // Another group's hotel, an unknown id and one outside access are all "not found".
  if (propertyId) await requireListableHotel(db, access, propertyId)
  const group = await groupHotels(db, access.organizationId)
  const sees = (id: string) => access.allProperties || access.propertyIds.includes(id)
  const hotels = group.filter((h) => (propertyId ? h.id === propertyId : sees(h.id)))
  if (hotels.length === 0) throw hotelNotFound()
  const companies = [...new Map(hotels.map((h) => [h.entityId, h.entityName])).entries()].map(
    ([id, name]) => ({
      id,
      name,
      wholeCompany: group.filter((h) => h.entityId === id).every((h) => sees(h.id)),
    }),
  )
  return { hotels, companies }
}

export async function financeOverview(
  db: Reader,
  access: Access,
  raw: FinanceOverviewInput,
): Promise<FinanceOverview> {
  requireFeature(access, 'finance')
  // Like every ledger read, refused in a PIN session.
  if (access.deviceId) throw personalSignIn()
  if (!canAny(access, FINANCE_OVERVIEW_READERS)) throw noLedgerPermission(OVERVIEW_ONLY)
  const input = financeOverviewInputSchema.parse(raw)
  const { hotels, companies } = await inView(db, access, input.propertyId)
  const hotelIds = hotels.map((h) => h.id)
  const latest = hotels.map((h) => h.businessDate).sort()[hotels.length - 1] as string
  const period = periodOf(latest, await lastClosed(db, access.organizationId, hotelIds))
  const whole = companies.filter((c) => c.wholeCompany)
  const ledger = can(access, 'ledger.view')
  const petty = canAny(access, PETTY_CASH_READERS)
  const owed =
    access.features.includes('front_desk') &&
    canAny(access, CITY_LEDGER_READERS) &&
    canAny(access, CORPORATE_READERS)
  const [pnl, banks, pettyNow, owedNow, oweNow] = await Promise.all([
    canAny(access, ['ledger.view', 'pnl.view'])
      ? profitAndLoss(
          db,
          access.organizationId,
          {
            entityIds: companies.map((c) => c.id),
            hotelIds,
            // All hotels: a whole company's every line, those with no hotel too (the report's
            // company total).
            wholeEntities: input.propertyId ? [] : whole.map((c) => c.id),
          },
          period,
        )
      : null,
    ledger
      ? bankBalances(
          db,
          access.organizationId,
          whole.map((c) => c.id),
          period.to,
        )
      : null,
    petty ? pettyCash(db, access, input.propertyId) : null,
    owed ? owedInView(db, access, input.propertyId ?? undefined) : null,
    canAny(access, BILL_READERS) ? weOwe(db, access, input.propertyId) : null,
  ])
  const bank = banks
    ? {
        companies: companies.map((c) => ({
          entityId: c.id,
          name: c.name,
          balance: c.wholeCompany ? (banks.get(c.id) ?? '0.00') : null,
        })),
        total: toAmount([...banks.values()].reduce((sum, b) => sum.plus(b), dec('0'))),
      }
    : null
  return {
    propertyId: input.propertyId,
    currency: 'NGN',
    hotels: hotels.map((h) => ({ id: h.id, name: h.name, entityId: h.entityId })),
    companies,
    period,
    profitAndLoss: pnl,
    cash: bank || pettyNow ? { bank, pettyCash: pettyNow } : null,
    owedToUs: owedNow,
    weOwe: oweNow,
  }
}
