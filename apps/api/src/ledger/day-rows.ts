// What a hotel's closed business date put on its books (spec: "Lines"), read from the dated,
// append-only rows the day close was built from: folio charges and corrections with their stored
// tax lines, payments by method, city ledger receipts, POS bills paid at the outlet with their tax
// snapshots, and deposits held at this close and the one before. Read only; nothing is recomputed.
import { type DayCloseFigures, dec, toAmount } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { Reader } from './context.ts'

export type Day = { organizationId: string; propertyId: string; businessDate: string }

type Row = Record<string, unknown>
const str = (value: unknown) => (value === null || value === undefined ? null : String(value))
const amt = (value: unknown) => toAmount(String(value ?? '0'))

async function rows<T extends Row>(db: Reader, query: ReturnType<typeof sql>): Promise<T[]> {
  return (await db.execute(query)).rows as T[]
}

export type ChargeRow = {
  code: string
  department: string | null
  correction: boolean
  gross: string
  net: string
}
export type ChargeTaxRow = {
  code: string
  correction: boolean
  taxId: string
  name: string
  amount: string
}
export type PaymentRow = {
  method: string
  direction: 'in' | 'out'
  terminalId: string | null
  bankAccountId: string | null
  amount: string
  invoices: string[]
  outlet: boolean
}
export type GuestLedgerRow = { method: string | null; gross: string }
export type ReceiptRow = { bankAccountId: string; amount: string }
export type OutletBill = {
  number: number
  // Gross per charge code (pos_food, pos_drinks), from the lines not voided.
  lines: { code: 'pos_food' | 'pos_drinks'; total: string }[]
  // The bill's frozen tax snapshot; null when taxes weren't set up when it was billed.
  taxes: {
    net: string
    lines: { taxId?: string; name: string; amount: string }[]
    rounding: string
  } | null
}

// A move between folios of one hotel is the same money in the same ledger: its two halves (the
// reversal on the old folio and the copy on the new) are left out together; both carry the move's
// business date.
const NOT_MOVED = sql`p.moved_from_id is null and p.reversal_kind is distinct from 'move'`

export async function chargeRows(db: Reader, d: Day): Promise<ChargeRow[]> {
  const found = await rows<Row>(
    db,
    sql`select p.charge_code as code, p.department, p.kind = 'reversal' as correction,
        sum(p.gross) as gross, sum(p.net + p.rounding) as net
      from folio_postings p
      where p.organization_id = ${d.organizationId}::uuid and p.property_id = ${d.propertyId}::uuid
        and p.business_date = ${d.businessDate}::date and p.charge_code is not null
        and p.kind in ('charge', 'reversal') and ${NOT_MOVED}
      group by 1, 2, 3 order by 3, 1`,
  )
  return found.map((r) => ({
    code: String(r.code),
    department: str(r.department),
    correction: r.correction === true,
    gross: amt(r.gross),
    net: amt(r.net),
  }))
}

export async function chargeTaxRows(db: Reader, d: Day): Promise<ChargeTaxRow[]> {
  const found = await rows<Row>(
    db,
    sql`select p.charge_code as code, p.kind = 'reversal' as correction, t.tax_id, min(t.name) as name,
        sum(t.amount) as amount
      from posting_tax_lines t join folio_postings p on p.id = t.posting_id
      where p.organization_id = ${d.organizationId}::uuid and p.property_id = ${d.propertyId}::uuid
        and p.business_date = ${d.businessDate}::date and p.charge_code is not null
        and p.kind in ('charge', 'reversal') and ${NOT_MOVED}
      group by 1, 2, 3 order by 2, 1, min(t.position)`,
  )
  return found.map((r) => ({
    code: String(r.code),
    correction: r.correction === true,
    taxId: String(r.tax_id),
    name: String(r.name),
    amount: amt(r.amount),
  }))
}

// The guest folios' side of the day's payments, refunds and their voids: what they moved on the
// folios (signed: money in is negative), by the payment's method.
export async function guestLedgerRows(db: Reader, d: Day): Promise<GuestLedgerRow[]> {
  const found = await rows<Row>(
    db,
    sql`select pay.method, sum(p.gross) as gross
      from folio_postings p left join payments pay on pay.id = p.payment_id
      where p.organization_id = ${d.organizationId}::uuid and p.property_id = ${d.propertyId}::uuid
        and p.business_date = ${d.businessDate}::date and p.charge_code is null and ${NOT_MOVED}
      group by 1 order by 1`,
  )
  return found.map((r) => ({ method: str(r.method), gross: amt(r.gross) }))
}

const paymentSelect = sql`select pay.method, pay.direction, pay.pos_terminal_id, pay.bank_account_id,
    pay.pos_check_id is not null as outlet, sum(pay.amount_ngn) as amount,
    coalesce(array_agg(distinct i.number_text) filter (where i.number_text is not null), '{}') as invoices
  from payments pay left join city_ledger_invoices i on i.id = pay.invoice_id`

const paymentOf = (r: Row): PaymentRow => ({
  method: String(r.method),
  direction: r.direction === 'out' ? 'out' : 'in',
  terminalId: str(r.pos_terminal_id),
  bankAccountId: str(r.bank_account_id),
  amount: amt(r.amount),
  invoices: (r.invoices as string[] | null) ?? [],
  outlet: r.outlet === true,
})

// Money in and out on the folios that day, by method, terminal, bank account and direction, in
// naira (foreign cash at its NGN amount).
export async function folioPaymentRows(db: Reader, d: Day): Promise<PaymentRow[]> {
  const found = await rows<Row>(
    db,
    sql`${paymentSelect}
      where pay.organization_id = ${d.organizationId}::uuid and pay.property_id = ${d.propertyId}::uuid
        and pay.business_date = ${d.businessDate}::date and pay.folio_id is not null
      group by 1, 2, 3, 4, 5 order by 1, 2, 3, 4`,
  )
  return found.map(paymentOf)
}

// POS bills paid at the outlet (spec ⚑ "read from their payments"): checks paid at the hotel whose
// last payment is dated on this business date. A bill posted to a room is a folio charge instead.
const PAID_TODAY = (d: Day) => sql`c.organization_id = ${d.organizationId}::uuid
  and c.property_id = ${d.propertyId}::uuid and c.status = 'paid'
  and (select max(x.business_date) from payments x where x.pos_check_id = c.id) = ${d.businessDate}::date`

export async function outletBills(db: Reader, d: Day): Promise<OutletBill[]> {
  const checks = await rows<Row>(
    db,
    sql`select c.id, c.number, c.taxes from pos_checks c where ${PAID_TODAY(d)} order by c.number`,
  )
  if (checks.length === 0) return []
  const lines = await rows<Row>(
    db,
    sql`select l.check_id, i.tax_category as category, sum(l.line_total) as total
      from pos_check_lines l join pos_items i on i.id = l.item_id
      join pos_checks c on c.id = l.check_id
      where ${PAID_TODAY(d)} and l.status <> 'voided'
      group by 1, 2 order by 1, 2`,
  )
  return checks.map((c) => ({
    number: Number(c.number),
    lines: lines
      .filter((l) => l.check_id === c.id)
      .map((l) => ({
        code: l.category === 'beverage' ? ('pos_drinks' as const) : ('pos_food' as const),
        total: amt(l.total),
      })),
    taxes: (c.taxes as OutletBill['taxes']) ?? null,
  }))
}

// Every payment on those bills, whatever date it was taken on (a bill is posted once, when paid).
export async function outletPaymentRows(db: Reader, d: Day): Promise<PaymentRow[]> {
  const found = await rows<Row>(
    db,
    sql`${paymentSelect}
      join pos_checks c on c.id = pay.pos_check_id
      where ${PAID_TODAY(d)}
      group by 1, 2, 3, 4, 5 order by 1, 2, 3, 4`,
  )
  return found.map(paymentOf)
}

// City ledger receipts at the hotel that day for this company, less any released (undone or
// reversed) that day, per bank account.
export async function receiptRows(db: Reader, d: Day, entityId: string): Promise<ReceiptRow[]> {
  const found = await rows<Row>(
    db,
    sql`select bank_account_id,
        coalesce(sum(amount) filter (where business_date = ${d.businessDate}::date), 0)
        - coalesce(sum(amount) filter (where release_kind is not null
            and coalesce(reverse_business_date, business_date) = ${d.businessDate}::date), 0) as amount
      from city_ledger_receipts
      where organization_id = ${d.organizationId}::uuid and property_id = ${d.propertyId}::uuid
        and entity_id = ${entityId}::uuid
        and (business_date = ${d.businessDate}::date
          or coalesce(reverse_business_date, business_date) = ${d.businessDate}::date)
      group by 1 order by 1`,
  )
  return found.map((r) => ({ bankAccountId: String(r.bank_account_id), amount: amt(r.amount) }))
}

// WHT the company deducted, recorded at the hotel that day (with the receipt it came with), less
// any released that day (the receipt undone or reversed, its allocation changed, the invoice voided).
export async function whtRows(db: Reader, d: Day, entityId: string): Promise<string> {
  const [found] = await rows<Row>(
    db,
    sql`select
        coalesce(sum(amount) filter (where business_date = ${d.businessDate}::date), 0)
        - coalesce(sum(amount) filter (where release_business_date = ${d.businessDate}::date), 0) as amount
      from city_ledger_wht
      where organization_id = ${d.organizationId}::uuid and property_id = ${d.propertyId}::uuid
        and entity_id = ${entityId}::uuid
        and (business_date = ${d.businessDate}::date or release_business_date = ${d.businessDate}::date)`,
  )
  return amt(found?.amount)
}

// A credit note approved that day against an invoice of this hotel: its number and the lines it
// reverses (stored when drafted, frozen with it).
export type CreditNoteDayRow = {
  number: string
  lines: (
    | { kind: 'charge'; code: string; department: string | null; amount: string }
    | { kind: 'tax'; taxId: string; name: string; amount: string }
  )[]
}

export async function creditNoteRows(
  db: Reader,
  d: Day,
  entityId: string,
): Promise<CreditNoteDayRow[]> {
  const found = await rows<Row>(
    db,
    sql`select number_text, lines from credit_notes
      where organization_id = ${d.organizationId}::uuid and property_id = ${d.propertyId}::uuid
        and entity_id = ${entityId}::uuid and status = 'approved'
        and business_date = ${d.businessDate}::date
      order by number`,
  )
  return found.map((r) => ({
    number: String(r.number_text),
    lines: (r.lines as CreditNoteDayRow['lines']) ?? [],
  }))
}

// Deposits held before this close: the previous close's figure; on the first close, the deposits
// brought forward from the old system before this date (already in the opening balances' Guest
// deposits).
export async function depositsBefore(db: Reader, d: Day): Promise<string> {
  const [previous] = await rows<Row>(
    db,
    sql`select figures from day_closes
      where organization_id = ${d.organizationId}::uuid and property_id = ${d.propertyId}::uuid
        and business_date < ${d.businessDate}::date
      order by business_date desc limit 1`,
  )
  if (previous) return amt((previous.figures as DayCloseFigures).depositsHeld)
  const [brought] = await rows<Row>(
    db,
    sql`select coalesce(sum(case when direction = 'in' then amount_ngn else -amount_ngn end), 0) as v
      from payments
      where organization_id = ${d.organizationId}::uuid and property_id = ${d.propertyId}::uuid
        and method = 'brought_forward' and deposit = true and business_date < ${d.businessDate}::date`,
  )
  return amt(brought?.v)
}

export const minus = (a: string, b: string) => toAmount(dec(a).minus(b))
