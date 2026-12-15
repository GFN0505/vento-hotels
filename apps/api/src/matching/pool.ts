// The two sides of the queue as plain rows: statement lines and desk payments (transfers and POS
// payments taken in, not voided), each with what the rules and the views need. Callers add the
// filter (hotel, account, status); the organization is always the caller's.
import { type SQL, sql } from 'drizzle-orm'
import type { Reader } from '../folios/context.ts'

export type PoolLine = {
  id: string
  kind: 'bank' | 'terminal'
  // Stage 5 brick 7: debits are `out`; everything brick 11 matches is `in`.
  direction: 'in' | 'out'
  bankAccountId: string | null
  posTerminalId: string | null
  propertyId: string | null
  date: string
  time: string | null
  currency: string
  amount: string
  fee: string | null
  settledAmount: string | null
  narration: string
  reference: string | null
  rrn: string | null
  status: 'unmatched' | 'matched' | 'set_aside' | 'undone'
  importJobId: string
  rowNumber: number
  importedBy: string
  importedByName: string
  // "Zenith Bank" and "4471", or "Moniepoint" and "Calabash".
  bankName: string | null
  last4: string | null
  provider: string | null
  terminalName: string | null
  terminalBankAccountId: string | null
}

export type PoolPayment = {
  id: string
  propertyId: string
  hotelName: string
  method: 'bank_transfer' | 'pos_terminal'
  bankAccountId: string | null
  posTerminalId: string | null
  currency: string
  amount: string
  amountNgn: string
  fxRate: string | null
  fxSource: 'cbn' | 'market' | null
  fxRateDate: string | null
  reference: string | null
  senderName: string | null
  guestName: string
  businessDate: string
  occurredAt: Date
  byMemberId: string
  byName: string
  stayId: string | null
  stayStatus: string
  reservationId: string | null
  reservationNumber: string
  folioLetter: string | null
  deposit: boolean
  confirmedBy: string | null
  bankName: string | null
  last4: string | null
  provider: string | null
  terminalName: string | null
}

type LineRow = {
  id: string
  kind: 'bank' | 'terminal'
  direction: 'in' | 'out'
  bank_account_id: string | null
  pos_terminal_id: string | null
  property_id: string | null
  line_date: string
  line_time: string | null
  currency: string
  amount: string
  fee: string | null
  settled_amount: string | null
  narration: string
  reference: string | null
  rrn: string | null
  status: PoolLine['status']
  import_job_id: string
  row_number: number
  imported_by: string
  imported_by_name: string
  bank_name: string | null
  account_number: string | null
  provider: string | null
  terminal_name: string | null
  terminal_bank_account_id: string | null
}

// `column in (…)` for a list of uuids, as parameters.
export const idIn = (column: string, ids: readonly string[]) =>
  ids.length
    ? sql`${sql.raw(column)} in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`
    : sql`false`

export const lineSelect = sql`
  select l.id, l.kind, l.direction, l.bank_account_id, l.pos_terminal_id, l.property_id, l.line_date::text,
    l.line_time::text, l.currency, l.amount::text, l.fee::text, l.settled_amount::text, l.narration,
    l.reference, l.rrn, l.status, l.import_job_id, l.row_number, j.created_by_member_id as imported_by,
    j.created_by_name as imported_by_name, a.bank_name, a.account_number, t.provider,
    t.name as terminal_name, t.bank_account_id as terminal_bank_account_id
  from statement_lines l
  join import_jobs j on j.id = l.import_job_id
  left join bank_accounts a on a.id = l.bank_account_id
  left join pos_terminals t on t.id = l.pos_terminal_id`

export function toLine(row: LineRow): PoolLine {
  return {
    id: row.id,
    kind: row.kind,
    direction: row.direction,
    bankAccountId: row.bank_account_id,
    posTerminalId: row.pos_terminal_id,
    propertyId: row.property_id,
    date: row.line_date,
    time: row.line_time ? row.line_time.slice(0, 5) : null,
    currency: row.currency,
    amount: row.amount,
    fee: row.fee,
    settledAmount: row.settled_amount,
    narration: row.narration,
    reference: row.reference,
    rrn: row.rrn,
    status: row.status,
    importJobId: row.import_job_id,
    rowNumber: row.row_number,
    importedBy: row.imported_by,
    importedByName: row.imported_by_name,
    bankName: row.bank_name,
    last4: row.account_number ? row.account_number.slice(-4) : null,
    provider: row.provider,
    terminalName: row.terminal_name,
    terminalBankAccountId: row.terminal_bank_account_id,
  }
}

export async function loadLines(
  db: Reader,
  organizationId: string,
  where: SQL,
  tail: SQL = sql`order by l.line_date, l.line_time nulls first, l.row_number, l.id`,
): Promise<PoolLine[]> {
  const rows = await db
    .execute<LineRow>(
      sql`${lineSelect} where l.organization_id = ${organizationId}::uuid and (${where}) ${tail}`,
    )
    .then((r) => r.rows)
  return rows.map(toLine)
}

type PaymentRow = {
  id: string
  property_id: string
  hotel_name: string
  method: PoolPayment['method']
  bank_account_id: string | null
  pos_terminal_id: string | null
  currency: string
  amount: string
  amount_ngn: string
  fx_rate: string | null
  fx_source: PoolPayment['fxSource']
  fx_rate_date: string | null
  reference: string | null
  sender_name: string | null
  guest_name: string
  business_date: string
  occurred_at: string
  by_member_id: string
  by_name: string
  stay_id: string | null
  stay_status: string
  reservation_id: string | null
  reservation_number: string
  folio_letter: string | null
  deposit: boolean
  confirmed_by: string | null
  bank_name: string | null
  account_number: string | null
  provider: string | null
  terminal_name: string | null
}

// Desk payments in, by transfer or POS, not voided, not a void themselves.
export const deskPayment = sql`p.direction = 'in' and p.method in ('bank_transfer', 'pos_terminal')
  and p.reverses_id is null and not exists (select 1 from payments v where v.reverses_id = p.id)`
export const notMatched = sql`not exists (select 1 from payment_matches m where m.payment_id = p.id and m.unmatched_at is null)`

export async function loadPayments(
  db: Reader,
  organizationId: string,
  where: SQL,
  tail: SQL = sql`order by p.business_date, p.occurred_at, p.id`,
): Promise<PoolPayment[]> {
  const rows = await db
    .execute<PaymentRow>(sql`
      select p.id, p.property_id, h.name as hotel_name, p.method, p.bank_account_id, p.pos_terminal_id,
        p.currency, p.amount::text, p.amount_ngn::text, p.fx_rate::text, p.fx_source,
        p.fx_rate_date::text, p.reference, p.sender_name,
        coalesce(concat_ws(' ', g.title, g.first_name, g.last_name), concat_ws(' · ', o.name, 'Table ' || tb.name)) as guest_name,
        p.business_date::text, p.occurred_at::text, p.by_member_id, p.by_name, s.id as stay_id,
        coalesce(s.status::text, 'check') as stay_status, r.id as reservation_id,
        coalesce(r.number, 'Check ' || pc.number) as reservation_number,
        (select f2.letter::text from folio_postings fp join folios f2 on f2.id = fp.folio_id
          where fp.payment_id = p.id and fp.kind = 'payment'
            and not exists (select 1 from folio_postings x where x.reverses_id = fp.id)
          limit 1) as folio_letter,
        p.deposit, c.confirmed_by_name as confirmed_by, a.bank_name, a.account_number, t.provider,
        t.name as terminal_name
      from payments p
      join properties h on h.id = p.property_id
      left join folios f on f.id = p.folio_id
      left join stays s on s.id = f.stay_id
      left join guests g on g.id = s.guest_id
      left join reservations r on r.id = f.reservation_id
      left join pos_checks pc on pc.id = p.pos_check_id
      left join pos_outlets o on o.id = pc.outlet_id
      left join pos_tables tb on tb.id = pc.table_id
      left join payment_confirmations c on c.payment_id = p.id
      left join bank_accounts a on a.id = p.bank_account_id
      left join pos_terminals t on t.id = p.pos_terminal_id
      where p.organization_id = ${organizationId}::uuid and ${deskPayment} and (${where})
      ${tail}`)
    .then((r) => r.rows)
  return rows.map((row) => ({
    id: row.id,
    propertyId: row.property_id,
    hotelName: row.hotel_name,
    method: row.method,
    bankAccountId: row.bank_account_id,
    posTerminalId: row.pos_terminal_id,
    currency: row.currency,
    amount: row.amount,
    amountNgn: row.amount_ngn,
    fxRate: row.fx_rate,
    fxSource: row.fx_source,
    fxRateDate: row.fx_rate_date,
    reference: row.reference,
    senderName: row.sender_name,
    guestName: row.guest_name,
    businessDate: row.business_date,
    occurredAt: new Date(row.occurred_at),
    byMemberId: row.by_member_id,
    byName: row.by_name,
    stayId: row.stay_id,
    stayStatus: row.stay_status,
    reservationId: row.reservation_id,
    reservationNumber: row.reservation_number,
    folioLetter: row.folio_letter ?? (row.stay_id ? 'A' : null),
    deposit: row.deposit,
    confirmedBy: row.confirmed_by,
    bankName: row.bank_name,
    last4: row.account_number ? row.account_number.slice(-4) : null,
    provider: row.provider,
    terminalName: row.terminal_name,
  }))
}

// "Zenith ••••4471"
export const shortAccount = (bankName: string | null, last4: string | null) =>
  bankName && last4 ? `${bankName.replace(/\s+Bank$/i, '')} ••••${last4}` : 'Bank account'

export const lineAccount = (line: PoolLine) =>
  line.kind === 'terminal'
    ? `${line.provider ?? 'Terminal'} · ${line.terminalName ?? ''}`.trim()
    : shortAccount(line.bankName, line.last4)

// "OKAFOR NGOZI C" from "NIP FRM OKAFOR NGOZI C".
export function senderWords(narration: string): string {
  const sender = narration
    .replace(/^(NIP|TRF|TRANSFER|MOB|USSD|FT|INWARD)?[\s/:-]*(FRM|FROM)[\s/:-]+/i, '')
    .trim()
  return sender || narration
}

// "Transfer · OKAFOR NGOZI C"; "POS · Moniepoint · Calabash".
export function lineFrom(line: PoolLine): string {
  if (line.kind === 'terminal') return `POS · ${lineAccount(line)}`
  return `Transfer · ${senderWords(line.narration)}`
}
