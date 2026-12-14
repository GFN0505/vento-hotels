// Reports › Account detail (spec: "Account detail report"): one account of the picked hotel's
// company for a month: the opening balance, each posted line (date, journal, hotel, memo, debit,
// credit) with the running balance, and the closing balance. Balances are signed as on the trial
// balance (debit positive); an income or expense account opens with its year to date, and retained
// earnings carries last year's profit, so the closing figures agree with the trial balance.
import {
  dec,
  MAX_REPORT_ROWS,
  monthFirstDay,
  monthLabel,
  monthLastDay,
  toAmount,
} from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import { ledgerAccounts } from '../db/schema/ledger.ts'
import { type Body, col, type Reader, row, table } from '../reports/context.ts'
import type { BookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { loadCompany } from './context.ts'
import { accountNotFound } from './errors.ts'

export type AccountBody = Body & { account: { id: string; label: string } }

type Line = {
  date: string
  number: string | null
  hotel: string | null
  memo: string
  debit: string
  credit: string
}

async function openingOf(
  db: Reader,
  account: typeof ledgerAccounts.$inferSelect,
  from: string,
): Promise<ReturnType<typeof dec>> {
  const yearStart = `${from.slice(0, 4)}-01-01`
  const profit = account.type === 'income' || account.type === 'expense'
  const result = await db.execute<{ v: string }>(sql`
    select coalesce(sum(l.debit - l.credit), 0)::text as v
    from ledger_journal_lines l join ledger_journals j on j.id = l.journal_id and j.status = 'posted'
    where l.organization_id = ${account.organizationId}::uuid and l.account_id = ${account.id}::uuid
      and j.date < ${from}::date
      ${profit ? sql`and j.date >= ${yearStart}::date` : sql``}
  `)
  let opening = dec(result.rows[0]?.v ?? '0')
  if (account.role === 'retained_earnings') {
    const rolled = await db.execute<{ v: string }>(sql`
      select coalesce(sum(l.debit - l.credit), 0)::text as v
      from ledger_journal_lines l join ledger_journals j on j.id = l.journal_id and j.status = 'posted'
      join ledger_accounts a on a.id = l.account_id and a.type in ('income', 'expense')
      where l.organization_id = ${account.organizationId}::uuid
        and l.entity_id = ${account.entityId}::uuid and j.date < ${yearStart}::date
    `)
    opening = opening.plus(rolled.rows[0]?.v ?? '0')
  }
  return opening
}

export async function accountDetail(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  month: string,
  accountId: string | undefined,
): Promise<AccountBody> {
  const company = await loadCompany(db, access, hotel.entityId)
  const [account] = await db
    .select()
    .from(ledgerAccounts)
    .where(
      and(
        eq(ledgerAccounts.organizationId, access.organizationId),
        eq(ledgerAccounts.entityId, company.id),
        accountId ? eq(ledgerAccounts.id, accountId) : undefined,
      ),
    )
    .orderBy(asc(ledgerAccounts.number))
    .limit(1)
  if (!account) throw accountNotFound()
  const label = `${account.number} ${account.name}`
  const from = monthFirstDay(month)
  const to = monthLastDay(month)
  const opening = await openingOf(db, account, from)
  const lines = (
    await db.execute<Line>(sql`
      select j.date::text as date, j.number, p.name as hotel, coalesce(l.memo, j.memo) as memo,
        l.debit::text as debit, l.credit::text as credit
      from ledger_journal_lines l
      join ledger_journals j on j.id = l.journal_id and j.status = 'posted'
      left join properties p on p.id = l.property_id
      where l.organization_id = ${access.organizationId}::uuid and l.account_id = ${account.id}::uuid
        and j.date between ${from}::date and ${to}::date
      order by j.date, j.number, l.line_no
      limit ${MAX_REPORT_ROWS + 1}
    `)
  ).rows
  let running = opening
  let debits = dec('0')
  let credits = dec('0')
  const rows = lines.slice(0, MAX_REPORT_ROWS).map((l) => {
    running = running.plus(l.debit).minus(l.credit)
    debits = debits.plus(l.debit)
    credits = credits.plus(l.credit)
    return row({
      date: l.date,
      journal: l.number,
      hotel: l.hotel,
      memo: l.memo,
      debit: dec(l.debit).isZero() ? null : toAmount(l.debit),
      credit: dec(l.credit).isZero() ? null : toAmount(l.credit),
      balance: toAmount(running),
    })
  })
  const closing = running
  const columns = [
    col('date', 'Date', 'date'),
    col('journal', 'Journal'),
    col('hotel', 'Hotel'),
    col('memo', 'Memo'),
    col('debit', 'Debit', 'money'),
    col('credit', 'Credit', 'money'),
    col('balance', 'Balance', 'signed'),
  ]
  const money = (label: string, value: ReturnType<typeof dec>, kind: 'money' | 'signed') => ({
    label,
    value: toAmount(value),
    kind,
    context: monthLabel(month),
    tone: null,
  })
  return {
    account: { id: account.id, label },
    figures: [
      money('Opening balance', opening, 'signed'),
      money('Debits', debits, 'money'),
      money('Credits', credits, 'money'),
      money('Closing balance', closing, 'signed'),
    ],
    tables: [
      table(columns, rows, {
        title: label,
        total: {
          date: null,
          journal: null,
          hotel: null,
          memo: 'Closing balance',
          debit: toAmount(debits),
          credit: toAmount(credits),
          balance: toAmount(closing),
        },
        empty: `No lines in ${monthLabel(month)}`,
      }),
    ],
    notes: [
      `${company.name}, ${label}, ${monthLabel(month)}.`,
      'Balances are signed: debit balances positive, credit balances negative.',
    ],
    source: `Posted journals of ${company.name}`,
    empty: null,
    truncated: lines.length > MAX_REPORT_ROWS,
  }
}
