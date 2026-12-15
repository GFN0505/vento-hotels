// A bank account's reconciliation for a month (spec: "Reconciliation"), from what is recorded now:
// the ledger balance of its ledger account at month end (L); the statement's closing balance (C);
// Vento's bank movements dated in the month or before with no statement line dated by month end
// (money in and money out not yet on the statement); lines on the statement by month end whose Vento
// record is dated after it (posted later: a timing item, listed so the arithmetic closes); and the
// statement lines nobody matched or posted. Difference = C + in − out − later − L, which leaves the
// statement lines not yet in Vento (signed).
//
// Vento's bank movements are those that post to the account's ledger account: desk transfers taken
// into it (in the ledger once their day is closed and posted), city ledger receipts on its lines,
// bill payments, petty cash top-ups and tax remittances from it, bank charges and card settlements posted from its
// lines. Anything before the company's opening balances is in the opening balance, not an item.
// A line set aside as other income or not a hotel payment is explained but not in the ledger: it
// shows in the difference until finance posts a journal for it.
import {
  dec,
  ledgerDateLabel,
  monthLastDay,
  type ReconciliationFigures,
  type ReconciliationItem,
  type ReconciliationLine,
  reconciliationDifference,
  toAmount,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { type Closing, currentClosing } from './balances.ts'
import type { BankAccount, Reader } from './context.ts'

type Rows<T> = Promise<T[]>
const run = async <T extends Record<string, unknown>>(db: Reader, query: ReturnType<typeof sql>) =>
  (await db.execute<T>(query)).rows

const EPOCH = '1900-01-01'

// A night audit journal of the payment's hotel and day, posted in the company's ledger.
const DAY_POSTED = (entityId: string) => sql`exists (select 1 from ledger_journals j
  where j.entity_id = ${entityId}::uuid and j.source = 'night_audit' and j.status = 'posted'
    and j.property_id = p.property_id and j.business_date = p.business_date)`

export async function ledgerBalance(
  db: Reader,
  ledgerAccountId: string,
  through: string,
): Promise<string> {
  const [row] = await run<{ balance: string | null }>(
    db,
    sql`select sum(l.debit - l.credit)::text as balance from ledger_journal_lines l
      join ledger_journals j on j.id = l.journal_id
      where l.account_id = ${ledgerAccountId}::uuid and j.status = 'posted' and j.date <= ${through}::date`,
  )
  return toAmount(row?.balance ?? '0')
}

type PaymentRow = {
  id: string
  direction: 'in' | 'out'
  amount: string
  date: string
  reference: string | null
  reverses_id: string | null
  property_id: string
  hotel: string
  stay_id: string | null
}

// Desk transfers into the account (and their voids), in the ledger by month end, not on a line
// dated by month end. A void and the payment it cancels, both in, cancel out and are left out.
function deskTransfers(
  db: Reader,
  account: BankAccount,
  from: string,
  to: string,
): Rows<PaymentRow> {
  return run<PaymentRow>(
    db,
    sql`select p.id, p.direction, p.amount_ngn::text as amount, p.business_date::text as date,
        p.reference, p.reverses_id, p.property_id, h.name as hotel, f.stay_id
      from payments p
      join properties h on h.id = p.property_id
      left join folios f on f.id = p.folio_id
      where p.bank_account_id = ${account.id}::uuid and p.method = 'bank_transfer'
        and p.business_date > ${from}::date and p.business_date <= ${to}::date
        and ${DAY_POSTED(account.company.id)}
        and not exists (select 1 from payment_matches m
          join payment_match_lines ml on ml.match_id = m.id and ml.released_at is null
          join statement_lines sl on sl.id = ml.statement_line_id
          where m.payment_id = p.id and m.unmatched_at is null and sl.line_date <= ${to}::date)
      order by p.business_date, p.id`,
  )
}

type RecordRow = {
  id: string
  kind: 'bill_payment' | 'top_up' | 'tax_remittance' | 'payroll_payment'
  amount: string
  date: string
  words: string
  opens_id: string
  property_id: string | null
}

// Bill payments (net) and petty cash top-ups from the account dated by month end, not reversed by
// then, not linked to a line dated by month end.
function moneyOutRecords(
  db: Reader,
  account: BankAccount,
  from: string,
  to: string,
): Rows<RecordRow> {
  return run<RecordRow>(
    db,
    sql`select bp.id, 'bill_payment' as kind, bp.net::text as amount, bp.paid_on::text as date,
        concat_ws(' · ', s.name, b.supplier_invoice_number,
          case when bp.reference is not null then 'ref ' || bp.reference end) as words,
        b.id as opens_id, bp.property_id
      from bill_payments bp
      join bills b on b.id = bp.bill_id
      join suppliers s on s.id = b.supplier_id
      where bp.bank_account_id = ${account.id}::uuid and bp.source = 'bank' and bp.reverses_id is null
        and bp.paid_on > ${from}::date and bp.paid_on <= ${to}::date
        and not exists (select 1 from bill_payments r where r.reverses_id = bp.id
          and r.paid_on <= ${to}::date)
        and not exists (select 1 from bank_line_links k join statement_lines sl on sl.id = k.statement_line_id
          where k.bill_payment_id = bp.id and k.released_at is null and sl.line_date <= ${to}::date)
      union all
      select e.id, 'top_up', e.amount::text, e.date::text,
        concat_ws(' · ', 'Petty cash top-up', h.name,
          case when e.reference is not null then 'ref ' || e.reference end),
        e.property_id, e.property_id
      from petty_cash_entries e
      join properties h on h.id = e.property_id
      where e.bank_account_id = ${account.id}::uuid and e.kind = 'top_up'
        and e.date > ${from}::date and e.date <= ${to}::date
        and not exists (select 1 from bank_line_links k join statement_lines sl on sl.id = k.statement_line_id
          where k.petty_cash_entry_id = e.id and k.released_at is null and sl.line_date <= ${to}::date)
      union all
      select r.id, 'tax_remittance', r.amount::text, r.paid_on::text,
        concat_ws(' · ', 'Tax payment',
          case t.kind when 'vat' then 'VAT' when 'consumption_tax' then 'Consumption tax ' || t.scope
            when 'wht' then 'WHT ' || t.scope when 'paye' then 'PAYE ' || t.scope
            when 'pension' then 'Pension ' || t.scope else upper(t.kind::text) end,
          to_char(to_date(t.month, 'YYYY-MM'), 'Mon YYYY'), 'receipt ' || r.receipt_number),
        r.return_id, null
      from tax_remittances r join tax_returns t on t.id = r.return_id
      where r.bank_account_id = ${account.id}::uuid and r.reversed_at is null
        and r.paid_on > ${from}::date and r.paid_on <= ${to}::date
        and not exists (select 1 from bank_line_links k join statement_lines sl on sl.id = k.statement_line_id
          where k.tax_remittance_id = r.id and k.released_at is null and sl.line_date <= ${to}::date)
      union all
      select r.id, 'payroll_payment', r.paid_amount::text, r.paid_on::text,
        concat_ws(' · ', 'Salaries', to_char(to_date(r.month, 'YYYY-MM'), 'Mon YYYY')), r.id, null
      from payroll_runs r
      where r.paid_bank_account_id = ${account.id}::uuid and r.status = 'paid'
        and r.paid_journal_id is not null
        and r.paid_on > ${from}::date and r.paid_on <= ${to}::date
        and not exists (select 1 from bank_line_links k join statement_lines sl on sl.id = k.statement_line_id
          where k.payroll_run_id = r.id and k.released_at is null and sl.line_date <= ${to}::date)
      order by 4, 1`,
  )
}

type LineRow = {
  id: string
  date: string
  direction: 'in' | 'out'
  narration: string
  amount: string
  status: string
  // The ledger date of the record behind the line; null when nothing is posted for it.
  recorded: string | null
  // Matched, received, set aside or linked: a person or the matcher explained it.
  explained: boolean
  // A terminal or Paystack settlement set aside with no settlement journal (finance was off).
  settlement_unposted: boolean
}

// The account's lines dated in (from, to], with the ledger date of what explains each.
function statementLines(db: Reader, account: BankAccount, from: string, to: string): Rows<LineRow> {
  const E = account.company.id
  return run<LineRow>(
    db,
    sql`select l.id, l.line_date::text as date, l.direction, l.narration, l.amount::text as amount,
        l.status,
        coalesce(
          (select max(case when ${DAY_POSTED(E)} then p.business_date end)::text
            from payment_match_lines ml join payment_matches m on m.id = ml.match_id
            join payments p on p.id = m.payment_id
            where ml.statement_line_id = l.id and ml.released_at is null and m.unmatched_at is null),
          (select max(case when ${DAY_POSTED(E)} then p.business_date end)::text
            from city_ledger_receipts p
            where p.statement_line_id = l.id and p.release_kind is null),
          (select max(j.date)::text from bank_line_links k
            left join bill_payments bp on bp.id = k.bill_payment_id
            left join petty_cash_entries pe on pe.id = k.petty_cash_entry_id
            left join tax_remittances tr on tr.id = k.tax_remittance_id
            left join payroll_runs pr on pr.id = k.payroll_run_id
            left join ledger_journals j on j.id = coalesce(k.journal_id, bp.journal_id, pe.journal_id,
              tr.journal_id, pr.paid_journal_id)
            where k.statement_line_id = l.id and k.released_at is null),
          (select max(j.date)::text from statement_line_set_asides s
            join ledger_journals j on j.id = s.journal_id
            where s.statement_line_id = l.id and s.released_at is null)
        ) as recorded,
        (l.status in ('matched', 'set_aside') or exists (select 1 from bank_line_links k
          where k.statement_line_id = l.id and k.released_at is null)) as explained,
        exists (select 1 from statement_line_set_asides s where s.statement_line_id = l.id
          and s.released_at is null and s.category in ('terminal_settlement', 'paystack_settlement')
          and s.journal_id is null) as settlement_unposted
      from statement_lines l
      where l.bank_account_id = ${account.id}::uuid and l.kind = 'bank' and l.status <> 'undone'
        and l.line_date > ${from}::date and l.line_date <= ${to}::date
      order by l.line_date, l.row_number, l.id`,
  )
}

const signed = (direction: 'in' | 'out', amount: string) =>
  direction === 'in' ? dec(amount) : dec(amount).negated()

const total = (items: { amount: string }[]) =>
  toAmount(items.reduce((sum, item) => sum.plus(item.amount), dec('0')))

function desk(row: PaymentRow): ReconciliationItem {
  return {
    id: row.id,
    kind: 'desk_transfer',
    date: row.date,
    words: [
      row.reverses_id
        ? 'Desk transfer voided'
        : row.direction === 'out'
          ? 'Refund by transfer'
          : 'Desk transfer',
      row.hotel,
      row.reference ? `ref ${row.reference}` : null,
    ]
      .filter(Boolean)
      .join(' · '),
    amount: toAmount(row.amount),
    opens: row.stay_id ? { to: 'stay', id: row.stay_id, propertyId: row.property_id } : null,
  }
}

export type Figures = ReconciliationFigures & { waiting: number }

export async function computeFigures(
  db: Reader,
  account: BankAccount & { ledgerAccountId: string },
  month: string,
  opening: string | null,
  closing: Closing | null,
): Promise<Figures> {
  const from = opening ?? EPOCH
  const to = monthLastDay(month)
  const [ledger, payments, records, lines] = await Promise.all([
    ledgerBalance(db, account.ledgerAccountId, to),
    deskTransfers(db, account, from, to),
    moneyOutRecords(db, account, from, to),
    statementLines(db, account, from, to),
  ])
  // A void and its payment, both listed, cancel out.
  const listed = new Set(payments.map((p) => p.id))
  const paired = new Set(
    payments
      .filter((p) => p.reverses_id && listed.has(p.reverses_id))
      .flatMap((p) => [p.id, p.reverses_id as string]),
  )
  const live = payments.filter((p) => !paired.has(p.id))
  // A void cancels money in: it shows as money out (and a refund by transfer, as money out).
  const inItems = live.filter((p) => p.direction === 'in').map(desk)
  const outDesk = live.filter((p) => p.direction === 'out').map(desk)
  const outItems: ReconciliationItem[] = [
    ...outDesk,
    ...records.map(
      (r): ReconciliationItem => ({
        id: r.id,
        kind: r.kind,
        date: r.date,
        words: r.words,
        amount: toAmount(r.amount),
        opens:
          r.kind === 'bill_payment'
            ? { to: 'bill', id: r.opens_id, propertyId: r.property_id }
            : r.kind === 'top_up'
              ? { to: 'petty_cash', id: r.opens_id, propertyId: r.property_id }
              : null,
      }),
    ),
  ].sort((a, b) => a.date.localeCompare(b.date))
  const later: ReconciliationLine[] = []
  const notInVento: ReconciliationLine[] = []
  for (const line of lines) {
    const base = {
      id: line.id,
      date: line.date,
      direction: line.direction,
      narration: line.narration,
    }
    if (!line.explained || line.settlement_unposted) {
      notInVento.push({
        ...base,
        amount: toAmount(signed(line.direction, line.amount)),
        note: line.settlement_unposted ? 'Settlement not posted' : 'Not matched',
        later: false,
      })
    } else if (line.status === 'set_aside' && !line.recorded) {
      // Other income or not a hotel payment: explained, outside the ledger (see the header).
    } else if (!line.recorded || line.recorded > to) {
      later.push({
        ...base,
        amount: toAmount(signed(line.direction, line.amount)),
        note: line.recorded
          ? `In Vento on ${ledgerDateLabel(line.recorded)}`
          : 'In Vento once its day is closed',
        later: true,
      })
    }
  }
  const moneyIn = total(inItems)
  const moneyOut = total(outItems)
  const laterTotal = total(later)
  const difference = closing
    ? reconciliationDifference({
        closing: closing.balance,
        moneyIn,
        moneyOut,
        later: laterTotal,
        ledger,
      })
    : null
  return {
    closing: {
      balance: closing?.balance ?? null,
      date: closing?.date ?? null,
      source: closing?.source ?? null,
      byName: closing?.byName ?? null,
    },
    ledgerBalance: ledger,
    moneyIn: { total: moneyIn, items: inItems },
    moneyOut: { total: moneyOut, items: outItems },
    later: { total: laterTotal, items: later },
    notInVento: { total: total(notInVento), items: notInVento },
    difference,
    waiting: notInVento.length,
  }
}

export async function figuresFor(
  db: Reader,
  organizationId: string,
  account: BankAccount & { ledgerAccountId: string },
  month: string,
  opening: string | null,
): Promise<Figures> {
  const closing = await currentClosing(db, organizationId, account.id, month)
  return computeFigures(db, account, month, opening, closing)
}
