// Reports › Trial balance (spec: "Trial balance"): the company that owns the picked hotel, and one
// month: per account with activity or a balance, the opening balance, the month's debits and
// credits, and the closing balance, by type, with totals that balance. Read from posted journal
// lines only, so it can't drift from the ledger.
//
// Balances are signed: a debit balance positive, a credit balance negative. Income and expense
// balances from before the financial year's start roll into retained earnings for the opening
// column. The financial year is the calendar year (accounting policy, to be confirmed with each
// group's accountant: a group with another year end needs it as configuration).
import {
  ACCOUNT_TYPE_GROUPS,
  ACCOUNT_TYPES,
  type AccountType,
  dec,
  monthFirstDay,
  monthLabel,
  monthLastDay,
  toAmount,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { type Body, col, type Reader, row, table } from '../reports/context.ts'
import type { BookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { loadCompany } from './context.ts'

type Line = {
  id: string
  number: string
  name: string
  type: AccountType
  role: string | null
  before_year: string
  before_month: string
  debits: string
  credits: string
}

const PROFIT_TYPES = new Set<AccountType>(['income', 'expense'])

export async function trialBalance(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  month: string,
): Promise<Body> {
  const company = await loadCompany(db, access, hotel.entityId)
  const from = monthFirstDay(month)
  const to = monthLastDay(month)
  const yearStart = `${month.slice(0, 4)}-01-01`
  const result = await db.execute<Line>(sql`
    select a.id, a.number, a.name, a.type, a.role,
      coalesce(sum(l.debit - l.credit) filter (where j.date < ${yearStart}::date), 0)::text as before_year,
      coalesce(sum(l.debit - l.credit) filter (where j.date >= ${yearStart}::date and j.date < ${from}::date), 0)::text as before_month,
      coalesce(sum(l.debit) filter (where j.date between ${from}::date and ${to}::date), 0)::text as debits,
      coalesce(sum(l.credit) filter (where j.date between ${from}::date and ${to}::date), 0)::text as credits
    from ledger_accounts a
    join ledger_journal_lines l on l.account_id = a.id
    join ledger_journals j on j.id = l.journal_id and j.status = 'posted' and j.date <= ${to}::date
    where a.organization_id = ${access.organizationId}::uuid and a.entity_id = ${company.id}::uuid
    group by a.id
    order by a.number
  `)
  // Last year's profit or loss: into retained earnings' opening.
  const rolled = result.rows
    .filter((l) => PROFIT_TYPES.has(l.type))
    .reduce((sum, l) => sum.plus(l.before_year), dec('0'))
  const lines = result.rows.map((l) => {
    const carried = PROFIT_TYPES.has(l.type) ? dec('0') : dec(l.before_year)
    const opening = carried
      .plus(l.before_month)
      .plus(l.role === 'retained_earnings' ? rolled : dec('0'))
    const closing = opening.plus(l.debits).minus(l.credits)
    return { ...l, opening, closing }
  })
  // Retained earnings may have no lines of its own yet still carry the roll.
  if (!rolled.isZero() && !lines.some((l) => l.role === 'retained_earnings')) {
    const [re] = (
      await db.execute<{ id: string; number: string; name: string }>(sql`
        select id, number, name from ledger_accounts
        where entity_id = ${company.id}::uuid and role = 'retained_earnings'
      `)
    ).rows
    if (re) {
      lines.push({
        ...re,
        type: 'equity',
        role: 'retained_earnings',
        before_year: '0',
        before_month: '0',
        debits: '0',
        credits: '0',
        opening: rolled,
        closing: rolled,
      })
    }
  }
  const shown = lines
    .filter(
      (l) =>
        !l.opening.isZero() ||
        !dec(l.debits).isZero() ||
        !dec(l.credits).isZero() ||
        !l.closing.isZero(),
    )
    .sort((a, b) => a.number.localeCompare(b.number))
  const columns = [
    col('account', 'Account'),
    col('opening', 'Opening balance', 'signed'),
    col('debits', 'Debits', 'money'),
    col('credits', 'Credits', 'money'),
    col('closing', 'Closing balance', 'signed'),
  ]
  const sum = (
    list: typeof shown,
    pick: (l: (typeof shown)[number]) => string | ReturnType<typeof dec>,
  ) => toAmount(list.reduce((s, l) => s.plus(pick(l)), dec('0')))
  const tables = ACCOUNT_TYPES.flatMap((type) => {
    const ofType = shown.filter((l) => l.type === type)
    if (ofType.length === 0) return []
    return [
      table(
        columns,
        ofType.map((l) =>
          row({
            account: `${l.number} ${l.name}`,
            opening: toAmount(l.opening),
            debits: toAmount(l.debits),
            credits: toAmount(l.credits),
            closing: toAmount(l.closing),
          }),
        ),
        {
          title: ACCOUNT_TYPE_GROUPS[type],
          total: {
            account: `Total ${ACCOUNT_TYPE_GROUPS[type].toLowerCase()}`,
            opening: sum(ofType, (l) => l.opening),
            debits: sum(ofType, (l) => l.debits),
            credits: sum(ofType, (l) => l.credits),
            closing: sum(ofType, (l) => l.closing),
          },
          empty: 'No accounts',
        },
      ),
    ]
  })
  const debits = sum(shown, (l) => l.debits)
  const credits = sum(shown, (l) => l.credits)
  const closing = sum(shown, (l) => l.closing)
  const balanced = dec(debits).equals(credits) && dec(closing).isZero()
  return {
    figures: [
      { label: 'Debits', value: debits, kind: 'money', context: monthLabel(month), tone: null },
      { label: 'Credits', value: credits, kind: 'money', context: monthLabel(month), tone: null },
      {
        label: 'Difference',
        value: toAmount(dec(debits).minus(credits)),
        kind: 'money',
        context: balanced ? 'Balances' : 'Does not balance',
        tone: balanced ? 'muted' : 'rose',
      },
    ],
    tables,
    notes: [
      `${company.name}: every hotel of the company, ${monthLabel(month)}.`,
      'Balances are signed: debit balances positive, credit balances negative.',
      `Income and expenses before 1 January ${month.slice(0, 4)} are in retained earnings.`,
    ],
    source: `Posted journals of ${company.name} to ${monthLabel(month)}`,
    empty:
      shown.length === 0 ? `No posted journals for ${company.name} to ${monthLabel(month)}.` : null,
  }
}
