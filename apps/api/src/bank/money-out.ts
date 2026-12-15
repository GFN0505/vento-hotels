// Matching › Money out (spec: "Matching money out"): the debit lines of the hotel's company's naira
// bank accounts that the member can reconcile (every hotel of the company within their access).
// Waiting: neither matched nor posted. Done: matched to a bill payment or top-up, or posted as a bank
// charge. A debit's suggestion is a record from the same account with the same amount (net paid for
// a bill payment), dated within the matching window, the reference found in the line (high) or not
// (medium); a tie between records leaves it without one.
import {
  ageWords,
  type ChargeOptions,
  type DebitCandidate,
  type DebitLineView,
  type DebitSuggestion,
  daysFrom,
  dec,
  formatMoney,
  ledgerDateLabel,
  maskReference,
  normaliseReference,
  type Page,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { loadHotel, type MatchingHotel, settingsFor } from '../matching/context.ts'
import { shortAccount } from '../matching/pool.ts'
import type { Access } from '../tenancy/access.ts'
import { type Reader, reconcilableAccounts, requireBank } from './context.ts'
import { lineNotFound } from './errors.ts'

export type DebitLine = {
  id: string
  bankAccountId: string
  entityId: string
  date: string
  narration: string
  reference: string | null
  amount: string
  status: string
  account: string
}

const DEBIT_SELECT = sql`select l.id, l.bank_account_id, a.entity_id, l.line_date::text as date,
    l.narration, l.reference, l.amount::text as amount, l.status, a.bank_name, a.account_number
  from statement_lines l join bank_accounts a on a.id = l.bank_account_id`

type DebitRow = {
  id: string
  bank_account_id: string
  entity_id: string
  date: string
  narration: string
  reference: string | null
  amount: string
  status: string
  bank_name: string
  account_number: string
}

const debitOf = (row: DebitRow): DebitLine => ({
  id: row.id,
  bankAccountId: row.bank_account_id,
  entityId: row.entity_id,
  date: row.date,
  narration: row.narration,
  reference: row.reference,
  amount: row.amount,
  status: row.status,
  account: shortAccount(row.bank_name, row.account_number.slice(-4)),
})

export async function loadDebits(
  db: Reader,
  organizationId: string,
  where: ReturnType<typeof sql>,
): Promise<DebitLine[]> {
  const rows = await db.execute<DebitRow>(sql`${DEBIT_SELECT}
    where l.organization_id = ${organizationId}::uuid and l.kind = 'bank' and l.direction = 'out'
      and l.status <> 'undone' and ${where}
    order by l.line_date, l.row_number, l.id`)
  return rows.rows.map(debitOf)
}

// The hotel's company's accounts this member can reconcile.
async function accountsFor(db: Reader, access: Access, hotel: MatchingHotel): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(sql`
    select id from bank_accounts where organization_id = ${access.organizationId}::uuid
      and entity_id = ${hotel.entityId}::uuid and currency = 'NGN'`)
  const visible = await reconcilableAccounts(
    db,
    access,
    rows.rows.map((r) => r.id),
  )
  return [...visible.keys()]
}

const inList = (column: string, ids: readonly string[]) =>
  ids.length
    ? sql`${sql.raw(column)} in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`
    : sql`false`

// One debit line the member may act on from this hotel; "not found" otherwise.
export async function debitAt(
  db: Reader,
  access: Access,
  propertyId: string,
  lineId: string,
): Promise<{ hotel: MatchingHotel; line: DebitLine }> {
  const hotel = await loadHotel(db, access, propertyId)
  const accounts = await accountsFor(db, access, hotel)
  const [line] = await loadDebits(
    db,
    access.organizationId,
    sql`l.id = ${lineId}::uuid and ${inList('l.bank_account_id', accounts)}`,
  )
  if (!line) throw lineNotFound()
  return { hotel, line }
}

export type RecordCandidate = DebitCandidate & {
  reference: string | null
  propertyId: string
  bankAccountId: string
}

// Bill payments (net, from the bank, not reversed), petty cash top-ups and tax remittances (not
// reversed; Stage 5 brick 8) from these accounts not tied to a line.
export async function openRecords(
  db: Reader,
  organizationId: string,
  accountIds: readonly string[],
  extra: ReturnType<typeof sql> = sql`true`,
): Promise<RecordCandidate[]> {
  if (accountIds.length === 0) return []
  const rows = await db.execute<{
    kind: 'bill_payment' | 'top_up' | 'tax_remittance' | 'payroll_payment'
    id: string
    date: string
    words: string
    hotel: string
    amount: string
    reference: string | null
    property_id: string
    bank_account_id: string
  }>(sql`select * from (
      select 'bill_payment' as kind, bp.id, bp.paid_on::text as date,
        concat_ws(' · ', s.name, b.supplier_invoice_number) as words, h.name as hotel,
        bp.net::text as amount, bp.reference, bp.property_id, bp.bank_account_id
      from bill_payments bp
      join bills b on b.id = bp.bill_id join suppliers s on s.id = b.supplier_id
      join properties h on h.id = bp.property_id
      where bp.organization_id = ${organizationId}::uuid and bp.source = 'bank'
        and bp.reverses_id is null and ${inList('bp.bank_account_id', accountIds)}
        and not exists (select 1 from bill_payments r where r.reverses_id = bp.id)
        and not exists (select 1 from bank_line_links k where k.bill_payment_id = bp.id
          and k.released_at is null)
      union all
      select 'top_up', e.id, e.date::text, 'Petty cash top-up', h.name, e.amount::text,
        e.reference, e.property_id, e.bank_account_id
      from petty_cash_entries e join properties h on h.id = e.property_id
      where e.organization_id = ${organizationId}::uuid and e.kind = 'top_up'
        and ${inList('e.bank_account_id', accountIds)}
        and not exists (select 1 from bank_line_links k where k.petty_cash_entry_id = e.id
          and k.released_at is null)
      union all
      select 'tax_remittance', r.id, r.paid_on::text,
        concat_ws(' · ', 'Tax payment',
          case t.kind when 'vat' then 'VAT' when 'consumption_tax' then 'Consumption tax ' || t.scope
            when 'wht' then 'WHT ' || t.scope when 'paye' then 'PAYE ' || t.scope
            when 'pension' then 'Pension ' || t.scope else upper(t.kind::text) end,
          to_char(to_date(t.month, 'YYYY-MM'), 'Mon YYYY')),
        e.name, r.amount::text, r.receipt_number,
        (select p.id from properties p where p.entity_id = r.entity_id and p.archived_at is null
          order by p.id limit 1),
        r.bank_account_id
      from tax_remittances r join tax_returns t on t.id = r.return_id
      join entities e on e.id = r.entity_id
      where r.organization_id = ${organizationId}::uuid and r.reversed_at is null
        and ${inList('r.bank_account_id', accountIds)}
        and not exists (select 1 from bank_line_links k where k.tax_remittance_id = r.id
          and k.released_at is null)
      union all
      select 'payroll_payment', r.id, r.paid_on::text,
        concat_ws(' · ', 'Salaries', to_char(to_date(r.month, 'YYYY-MM'), 'Mon YYYY')),
        e.name, r.paid_amount::text, null,
        (select p.id from properties p where p.entity_id = r.entity_id and p.archived_at is null
          order by p.id limit 1),
        r.paid_bank_account_id
      from payroll_runs r join entities e on e.id = r.entity_id
      where r.organization_id = ${organizationId}::uuid and r.status = 'paid'
        and r.paid_journal_id is not null and ${inList('r.paid_bank_account_id', accountIds)}
        and not exists (select 1 from bank_line_links k where k.payroll_run_id = r.id
          and k.released_at is null)
    ) r where ${extra}`)
  return rows.rows.map((r) => ({
    kind: r.kind,
    id: r.id,
    date: r.date,
    words: r.words,
    hotelName: r.hotel,
    amount: r.amount,
    sameAmount: false,
    daysApart: 0,
    reference: r.reference,
    propertyId: r.property_id,
    bankAccountId: r.bank_account_id,
  }))
}

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// The reference of a record found in the line's narration or reference.
export const referenceFound = (line: DebitLine, reference: string | null) => {
  const ref = reference ? normaliseReference(reference) : ''
  if (ref.length < 4) return false
  return normaliseReference(`${line.narration} ${line.reference ?? ''}`).includes(ref)
}

export function suggestFor(
  line: DebitLine,
  records: readonly RecordCandidate[],
  windowDays: number,
): DebitSuggestion | null {
  const same = records.filter(
    (r) => r.bankAccountId === line.bankAccountId && dec(r.amount).equals(line.amount),
  )
  const near = same.filter((r) => Math.abs(daysFrom(r.date, line.date)) <= windowDays)
  const byRef = same.filter((r) => referenceFound(line, r.reference))
  const pick = (list: RecordCandidate[]) => {
    if (list.length === 0) return null
    const sorted = [...list].sort(
      (a, b) => Math.abs(daysFrom(a.date, line.date)) - Math.abs(daysFrom(b.date, line.date)),
    )
    const [first, second] = sorted
    if (!first) return null
    // Two records equally near: a person picks.
    if (
      second &&
      Math.abs(daysFrom(second.date, line.date)) === Math.abs(daysFrom(first.date, line.date))
    ) {
      return null
    }
    return first
  }
  const ref = pick(byRef)
  const found = ref ?? pick(near)
  if (!found) return null
  const inWindow = Math.abs(daysFrom(found.date, line.date)) <= windowDays
  return {
    kind: found.kind,
    recordId: found.id,
    confidence: ref ? 'high_reference' : 'medium_amount',
    words: `${found.words} · ${naira(found.amount)} · ${found.kind === 'top_up' ? 'topped up' : 'paid'} ${ledgerDateLabel(found.date)}`,
    canAccept: inWindow,
  }
}

type LinkRow = {
  id: string
  statement_line_id: string
  kind: 'bill_payment' | 'top_up' | 'bank_charge' | 'tax_remittance' | 'payroll_payment'
  words: string
  by_name: string
  created_at: Date | string
  journal_number: string | null
}

async function linksOf(db: Reader, lineIds: readonly string[]): Promise<Map<string, LinkRow>> {
  if (lineIds.length === 0) return new Map()
  const rows = await db.execute<LinkRow>(sql`
    select k.id, k.statement_line_id, k.kind, k.by_name, k.created_at,
      case k.kind
        when 'bill_payment' then concat_ws(' · ', 'Bill payment', s.name, b.supplier_invoice_number)
        when 'top_up' then concat_ws(' · ', 'Petty cash top-up', h.name)
        when 'tax_remittance' then concat_ws(' · ', 'Tax payment',
          case t.kind when 'vat' then 'VAT' when 'consumption_tax' then 'Consumption tax ' || t.scope
            when 'wht' then 'WHT ' || t.scope when 'paye' then 'PAYE ' || t.scope
            when 'pension' then 'Pension ' || t.scope else upper(t.kind::text) end,
          to_char(to_date(t.month, 'YYYY-MM'), 'Mon YYYY'))
        when 'payroll_payment' then concat_ws(' · ', 'Salaries', pe2.name,
          to_char(to_date(pr.month, 'YYYY-MM'), 'Mon YYYY'))
        else concat_ws(' · ', 'Bank charge', la.number || ' ' || la.name, ph.name) end as words,
      j.number as journal_number
    from bank_line_links k
    left join bill_payments bp on bp.id = k.bill_payment_id
    left join bills b on b.id = bp.bill_id left join suppliers s on s.id = b.supplier_id
    left join petty_cash_entries e on e.id = k.petty_cash_entry_id
    left join properties h on h.id = e.property_id
    left join tax_remittances tr on tr.id = k.tax_remittance_id
    left join tax_returns t on t.id = tr.return_id
    left join payroll_runs pr on pr.id = k.payroll_run_id
    left join entities pe2 on pe2.id = pr.entity_id
    left join ledger_accounts la on la.id = k.account_id
    left join properties ph on ph.id = k.property_id
    left join ledger_journals j on j.id = k.journal_id
    where k.released_at is null and ${inList('k.statement_line_id', lineIds)}`)
  return new Map(rows.rows.map((r) => [r.statement_line_id, r]))
}

async function signedLines(db: Reader, lineIds: readonly string[]): Promise<Set<string>> {
  if (lineIds.length === 0) return new Set()
  const rows = await db.execute<{ id: string }>(sql`
    select l.id from statement_lines l join bank_reconciliations r
      on r.bank_account_id = l.bank_account_id and r.month = to_char(l.line_date, 'YYYY-MM')
    where ${inList('l.id', lineIds)}`)
  return new Set(rows.rows.map((r) => r.id))
}

const matchesSearch = (line: DebitLine, search: string | undefined) => {
  const q = search?.trim().toLowerCase()
  if (!q) return true
  return (
    line.narration.toLowerCase().includes(q) ||
    (line.reference ?? '').toLowerCase().includes(q) ||
    line.amount.includes(q.replace(/[₦,\s]/g, ''))
  )
}

export async function listMoneyOut(
  db: Reader,
  access: Access,
  input: {
    propertyId: string
    state: 'waiting' | 'done'
    page: number
    pageSize: number
    search?: string | undefined
  },
): Promise<Page<DebitLineView>> {
  requireBank(access)
  const hotel = await loadHotel(db, access, input.propertyId)
  const accounts = await accountsFor(db, access, hotel)
  const lines = (
    await loadDebits(
      db,
      access.organizationId,
      sql`${inList('l.bank_account_id', accounts)} and l.status ${
        input.state === 'waiting' ? sql`= 'unmatched'` : sql`= 'matched'`
      }`,
    )
  ).filter((line) => matchesSearch(line, input.search))
  // Waiting: oldest first. Done: newest first.
  if (input.state === 'done') lines.reverse()
  const start = (input.page - 1) * input.pageSize
  const page = lines.slice(start, start + input.pageSize)
  const settings = (await settingsFor(db, [hotel.id])).get(hotel.id)
  const windowDays = settings?.dateWindowDays ?? 2
  const flagAfter = settings?.flagAfterDays ?? 3
  const records =
    input.state === 'waiting' ? await openRecords(db, access.organizationId, accounts) : []
  const links = await linksOf(
    db,
    page.map((l) => l.id),
  )
  const signed = await signedLines(
    db,
    page.map((l) => l.id),
  )
  return {
    items: page.map((line) => {
      const days = Math.max(0, daysFrom(line.date, hotel.businessDate))
      const link = links.get(line.id)
      return {
        id: line.id,
        bankAccountId: line.bankAccountId,
        date: line.date,
        narration: line.narration,
        reference: line.reference ? maskReference(line.reference) : null,
        account: line.account,
        amount: line.amount,
        ageDays: days,
        ageWords: ageWords(days, flagAfter),
        over: !link && days > flagAfter,
        suggestion: link ? null : suggestFor(line, records, windowDays),
        link: link
          ? {
              id: link.id,
              kind: link.kind,
              words: link.words,
              byName: link.by_name,
              at: new Date(link.created_at).toISOString(),
              journalNumber: link.journal_number,
              canUndo: !signed.has(line.id),
            }
          : null,
      }
    }),
    page: input.page,
    pageSize: input.pageSize,
    total: lines.length,
  }
}

// Match to…: the open records of the line's account, same amount and nearest date first.
export async function debitCandidates(
  db: Reader,
  access: Access,
  input: { propertyId: string; lineId: string; search?: string | undefined },
): Promise<{ items: DebitCandidate[] }> {
  requireBank(access)
  const { line } = await debitAt(db, access, input.propertyId, input.lineId)
  const q = input.search?.trim().toLowerCase()
  const records = (await openRecords(db, access.organizationId, [line.bankAccountId]))
    .map((r) => ({
      ...r,
      sameAmount: dec(r.amount).equals(line.amount),
      daysApart: Math.abs(daysFrom(r.date, line.date)),
    }))
    .filter(
      (r) =>
        !q || r.words.toLowerCase().includes(q) || (r.reference ?? '').toLowerCase().includes(q),
    )
    .sort((a, b) => Number(b.sameAmount) - Number(a.sameAmount) || a.daysApart - b.daysApart)
    .slice(0, 20)
  return {
    items: records.map((r) => ({
      kind: r.kind,
      id: r.id,
      date: r.date,
      words: r.reference ? `${r.words} · ref ${maskReference(r.reference)}` : r.words,
      hotelName: r.hotelName,
      amount: r.amount,
      sameAmount: r.sameAmount,
      daysApart: r.daysApart,
    })),
  }
}

// Bank charge: the company's active expense accounts, its hotels, and 6130 Bank charges first.
export async function chargeOptions(
  db: Reader,
  access: Access,
  input: { propertyId: string; lineId: string },
): Promise<ChargeOptions> {
  requireBank(access)
  const { line } = await debitAt(db, access, input.propertyId, input.lineId)
  const accounts = await db.execute<{ id: string; number: string; name: string }>(sql`
    select id, number, name from ledger_accounts
    where entity_id = ${line.entityId}::uuid and type = 'expense' and archived_at is null
      and role is null
    order by number`)
  const hotels = await db.execute<{ id: string; name: string }>(sql`
    select id, name from properties where entity_id = ${line.entityId}::uuid
      and organization_id = ${access.organizationId}::uuid and archived_at is null order by name`)
  const bankCharges = accounts.rows.find((a) => a.number === '6130')
  return {
    accounts: accounts.rows.map((a) => ({ id: a.id, label: `${a.number} ${a.name}` })),
    hotels: hotels.rows,
    suggested: bankCharges?.id ?? null,
  }
}
