// finance.overview (spec: docs/specs/stage-5-finance-home.md): the money at a glance for one hotel
// or every hotel the member may see. Read only, a handful of aggregate queries:
// - Sales / costs / profit (moneyIn, moneyOut: earned and incurred, not cash): posted ledger lines
//   on income and expense accounts tagged with the hotels, as the P&L report reads them
//   (ledger/pnl.ts) but without opening balances; lines with no hotel only for All hotels and only
//   for a company all of whose hotels are in access (the report's company total rule). Beside them:
//   income held in Suspense, and wages or cost of sales the period has none of.
// - Cash in the bank: the ledger balance of the accounts the company's bank accounts are mapped to,
//   to the company's current business date, only for companies wholly in access, with how far the
//   statements are signed off; petty cash: the floats' entries now.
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
  WAGE_ACCOUNT_NUMBERS,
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

// Who reads the overview, and so Ask Vento's profit tool: the finance switch, a personal sign-in
// (refused in a PIN session, like every ledger read) and finance, the owner or the GM.
export function requireOverview(access: Access): void {
  requireFeature(access, 'finance')
  if (access.deviceId) throw personalSignIn()
  if (!canAny(access, FINANCE_OVERVIEW_READERS)) throw noLedgerPermission(OVERVIEW_ONLY)
}

// The sales, costs and profit tiles also need the ledger or the P&L report.
export const PNL_READERS: readonly Permission[] = ['ledger.view', 'pnl.view']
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

export async function lastClosed(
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
  posted_before: boolean
  wages: boolean
  food_sales: string
  food_costs: boolean
}

export type PnlScope = { entityIds: string[]; hotelIds: string[]; wholeEntities: string[] }

// The lines a scope counts: the hotels' own, and for All hotels every line of a whole company
// (those with no hotel too, the P&L report's company total).
const inScope = (organizationId: string, scope: PnlScope) => sql`
  l.organization_id = ${organizationId}::uuid
  and l.entity_id = any(${ids(scope.entityIds)})
  and (l.property_id = any(${ids(scope.hotelIds)}) or l.entity_id = any(${ids(scope.wholeEntities)}))`

// Food and drink: the line's USALI department, else its account's (as the P&L report groups them).
const FOOD_AND_DRINK = sql`coalesce(l.department, a.department) in ('food', 'beverage')`

export async function profitAndLoss(
  db: Reader,
  organizationId: string,
  scope: PnlScope,
  period: Period,
): Promise<NonNullable<FinanceOverview['profitAndLoss']>> {
  const now = sql`j.date between ${period.from}::date and ${period.to}::date`
  const before = sql`j.date between ${period.previous.from}::date and ${period.previous.to}::date`
  const wages = sql`a.number in (${sql.join(
    WAGE_ACCOUNT_NUMBERS.map((n) => sql`${n}`),
    sql`, `,
  )})`
  // Opening balances are left out: a go-live trial balance can carry the year's income and
  // expenses to date, which aren't this month's trading.
  const result = await db.execute<PnlRow>(sql`
    select
      coalesce(sum(l.credit - l.debit) filter (where a.type = 'income' and ${now}), 0)::text as in_now,
      coalesce(sum(l.debit - l.credit) filter (where a.type = 'expense' and ${now}), 0)::text as out_now,
      coalesce(sum(l.credit - l.debit) filter (where a.type = 'income' and ${before}), 0)::text as in_before,
      coalesce(sum(l.debit - l.credit) filter (where a.type = 'expense' and ${before}), 0)::text as out_before,
      count(*) filter (where ${now}) > 0 as posted,
      count(*) filter (where ${before}) > 0 as posted_before,
      count(*) filter (where a.type = 'expense' and ${wages} and ${now}) > 0 as wages,
      coalesce(sum(l.credit - l.debit) filter (where a.type = 'income' and ${FOOD_AND_DRINK} and ${now}), 0)::text as food_sales,
      count(*) filter (where a.type = 'expense' and ${FOOD_AND_DRINK} and ${now}) > 0 as food_costs
    from ledger_journal_lines l
    join ledger_journals j on j.id = l.journal_id and j.status = 'posted' and j.source <> 'opening'
    join ledger_accounts a on a.id = l.account_id and a.type in ('income', 'expense')
    where ${inScope(organizationId, scope)}
      and j.date between ${period.previous.from}::date and ${period.to}::date`)
  const row = result.rows[0]
  const figures = (moneyIn = '0', moneyOut = '0') => ({
    moneyIn: toAmount(moneyIn),
    moneyOut: toAmount(moneyOut),
    profit: toAmount(dec(moneyIn).minus(moneyOut)),
  })
  const posted = row?.posted ?? false
  return {
    current: figures(row?.in_now, row?.out_now),
    previous: figures(row?.in_before, row?.out_before),
    posted,
    previousPosted: row?.posted_before ?? false,
    booksStart: await booksStartIn(db, organizationId, scope),
    suspense: await suspenseIn(db, organizationId, scope, period),
    openingLeftOut: await openingIn(db, organizationId, scope, period),
    missing: {
      wages: posted && !row?.wages,
      costOfSales: dec(row?.food_sales ?? '0').greaterThan(0) && !row?.food_costs,
    },
  }
}

// The first posted journal date of the lines in scope, any account and source.
async function booksStartIn(
  db: Reader,
  organizationId: string,
  scope: PnlScope,
): Promise<string | null> {
  const result = await db.execute<{ first: string | null }>(sql`
    select min(j.date)::text as first
    from ledger_journal_lines l
    join ledger_journals j on j.id = l.journal_id and j.status = 'posted'
    where ${inScope(organizationId, scope)}`)
  return result.rows[0]?.first ?? null
}

// Opening balances on income or expense accounts in scope dated in the month: left out of the tiles,
// but in the month of the P&L report the figures open, so the overview says so.
async function openingIn(
  db: Reader,
  organizationId: string,
  scope: PnlScope,
  period: Period,
): Promise<boolean> {
  const result = await db.execute<{ found: boolean }>(sql`
    select exists (
      select 1 from ledger_journal_lines l
      join ledger_journals j on j.id = l.journal_id and j.status = 'posted' and j.source = 'opening'
      join ledger_accounts a on a.id = l.account_id and a.type in ('income', 'expense')
      where ${inScope(organizationId, scope)}
        and j.date between ${period.from}::date and ${monthLastDay(period.month)}::date
    ) as found`)
  return result.rows[0]?.found ?? false
}

// Income waiting in Suspense (a charge code with no account at night audit): the net credit of the
// period's Suspense lines in scope. Lines Suspense holds for an unmapped payment method, tax or
// terminal are left out (they aren't sales); a manual journal moving money out of Suspense counts
// against it.
async function suspenseIn(
  db: Reader,
  organizationId: string,
  scope: PnlScope,
  period: Period,
): Promise<NonNullable<FinanceOverview['profitAndLoss']>['suspense']> {
  const result = await db.execute<{ entity_id: string; amount: string }>(sql`
    select l.entity_id, sum(l.credit - l.debit)::text as amount
    from ledger_journal_lines l
    join ledger_journals j on j.id = l.journal_id and j.status = 'posted'
    join ledger_accounts a on a.id = l.account_id and a.role = 'suspense'
    where ${inScope(organizationId, scope)}
      and j.date between ${period.from}::date and ${period.to}::date
      and (l.unmapped_kind is null or l.unmapped_kind = 'charge_code')
    group by l.entity_id
    having sum(l.credit - l.debit) > 0
    order by 2 desc, 1`)
  const [top] = result.rows
  if (!top) return null
  const amount = result.rows.reduce((sum, r) => sum.plus(r.amount), dec('0'))
  return { amount: toAmount(amount), entityId: top.entity_id }
}

// The company -> business date pairs the bank figures run to.
const upTo = (asOf: ReadonlyMap<string, string>) =>
  sql.join(
    [...asOf].map(([entity, date]) => sql`(${entity}::uuid, ${date}::date)`),
    sql`, `,
  )

// Every posted line of the bank accounts' ledger accounts to the company's current business date:
// a bank payment, charge or tax remittance posts on its own date, so the balance doesn't wait for
// night audit (and agrees with the month's trial balance).
async function bankBalances(
  db: Reader,
  organizationId: string,
  asOf: ReadonlyMap<string, string>,
): Promise<Map<string, string>> {
  if (asOf.size === 0) return new Map()
  const result = await db.execute<{ entity_id: string; balance: string }>(sql`
    with upto(entity_id, as_of) as (values ${upTo(asOf)})
    select l.entity_id, coalesce(sum(l.debit - l.credit), 0)::text as balance
    from ledger_journal_lines l
    join upto u on u.entity_id = l.entity_id
    join ledger_journals j on j.id = l.journal_id and j.status = 'posted'
    where l.organization_id = ${organizationId}::uuid
      and j.date <= u.as_of
      and l.account_id in (
        select m.account_id from ledger_mappings m
        where m.organization_id = ${organizationId}::uuid and m.kind = 'bank_account'
          and m.entity_id = l.entity_id)
    group by l.entity_id`)
  return new Map(result.rows.map((r) => [r.entity_id, toAmount(r.balance)]))
}

// How far each company's bank accounts are matched with their statements (brick 7's sign off): the
// last day of the latest month signed for every mapped account the balance can hold money in (an
// active one, or an archived one whose ledger account still has a balance), the same accounts the
// balance reads; null if any has no signed month.
async function reconciledTo(
  db: Reader,
  organizationId: string,
  asOf: ReadonlyMap<string, string>,
): Promise<Map<string, string | null>> {
  if (asOf.size === 0) return new Map()
  const result = await db.execute<{ entity_id: string; month: string | null }>(sql`
    with upto(entity_id, as_of) as (values ${upTo(asOf)})
    select entity_id, case when bool_or(month is null) then null else min(month) end as month
    from (
      select a.entity_id, (select max(r.month) from bank_reconciliations r
        where r.bank_account_id = a.id) as month
      from bank_accounts a
      join upto u on u.entity_id = a.entity_id
      join ledger_mappings m on m.entity_id = a.entity_id and m.kind = 'bank_account'
        and m.key = a.id::text
      where a.organization_id = ${organizationId}::uuid
        and (a.archived_at is null or coalesce((
          select sum(l.debit - l.credit) from ledger_journal_lines l
          join ledger_journals j on j.id = l.journal_id and j.status = 'posted'
          where l.entity_id = a.entity_id and l.account_id = m.account_id and j.date <= u.as_of
        ), 0) <> 0)
    ) signed
    group by entity_id`)
  return new Map(result.rows.map((r) => [r.entity_id, r.month ? monthLastDay(r.month) : null]))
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
  // Each company's current business date: the latest of its active hotels'.
  companyDates: Map<string, string>
}

export async function inView(
  db: Reader,
  access: Access,
  propertyId: string | null,
): Promise<InView> {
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
  const companyDates = new Map<string, string>()
  for (const h of group) {
    const seen = companyDates.get(h.entityId)
    if (!seen || h.businessDate > seen) companyDates.set(h.entityId, h.businessDate)
  }
  return { hotels, companies, companyDates }
}

export async function financeOverview(
  db: Reader,
  access: Access,
  raw: FinanceOverviewInput,
): Promise<FinanceOverview> {
  requireOverview(access)
  const input = financeOverviewInputSchema.parse(raw)
  const { hotels, companies, companyDates } = await inView(db, access, input.propertyId)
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
  const bankDates = new Map(whole.map((c) => [c.id, companyDates.get(c.id) ?? latest]))
  const [pnl, banks, matched, pettyNow, owedNow, oweNow] = await Promise.all([
    canAny(access, PNL_READERS)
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
    ledger ? bankBalances(db, access.organizationId, bankDates) : null,
    ledger ? reconciledTo(db, access.organizationId, bankDates) : null,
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
          reconciledTo: c.wholeCompany ? (matched?.get(c.id) ?? null) : null,
          asOf: c.wholeCompany ? (bankDates.get(c.id) ?? null) : null,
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
