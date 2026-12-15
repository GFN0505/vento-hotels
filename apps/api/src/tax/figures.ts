// A return's figures (spec: "Main path", "Source lines and check"): per company and calendar month,
// from posted ledger lines dated in the month, never recomputed from rates. Opening journals, tax
// remittance journals and the reversals of either are left out of every figure.
//   Liability accounts (VAT output, the state's consumption tax, WHT payable): credits − debits.
//   Input VAT: debits − credits.
// Beside VAT and consumption tax, the same sums from the stored tax lines: folio charges and their
// corrections, approved credit notes and POS bills paid at the outlet, of the company's hotels (the
// state's for consumption tax) on business dates in the month whose day journal is posted; input VAT
// on the company's approved, not void, bills dated in the month and on its petty cash expenses.
import {
  assetFigure,
  dec,
  formatMoney,
  JOURNAL_SOURCE_LABELS,
  type JournalSource,
  liabilityFigure,
  monthFirstDay,
  monthLastDay,
  NRS,
  type TaxFigures,
  type TaxReturnKind,
  type TaxSourceLine,
  toAmount,
  toPayOf,
  vatFigures,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import { hotelsByState, type Reader, type TaxCompany } from './context.ts'

const ids = (list: readonly string[]) =>
  list.length
    ? sql.join(
        list.map((id) => sql`${id}::uuid`),
        sql`, `,
      )
    : sql`null::uuid`

// The journals every figure leaves out: opening balances and tax remittances, and their reversals.
export const COUNTED = sql`j.status = 'posted'
  and j.source::text not in ('opening', 'tax_remittance')
  and not (j.source = 'reversal' and exists (select 1 from ledger_journals o
    where o.id = j.reverses_id and o.source::text in ('opening', 'tax_remittance')))`

export type Accounts = {
  // Accounts mapped to the group's VAT, and to each state's state taxes.
  vat: string[]
  states: Map<string, string[]>
  inputVat: string | null
  whtPayable: string | null
  labels: Map<string, string>
  // The taxes themselves (ids and names), for the tax lines and To verify.
  vatTaxes: { id: string; name: string }[]
  stateTaxes: Map<string, { id: string; name: string; paidTo: string | null }[]>
}

export async function accountsOf(
  db: Reader,
  organizationId: string,
  entityId: string,
): Promise<Accounts> {
  const taxRows = await db.execute<{
    id: string
    kind: string
    name: string
    state_code: string | null
    paid_to: string | null
    account_id: string | null
  }>(sql`select t.id, t.kind, t.name, t.state_code, t.paid_to, m.account_id
    from taxes t left join ledger_mappings m on m.entity_id = ${entityId}::uuid and m.kind = 'tax'
      and m.key = t.id::text
    where t.organization_id = ${organizationId}::uuid and t.kind in ('vat', 'state_tax')
    order by t.name`)
  const controls = await db.execute<{ kind: string; account_id: string }>(sql`
    select kind, account_id from ledger_mappings where entity_id = ${entityId}::uuid
      and kind in ('input_vat', 'wht_payable') and key = ''`)
  const labels = await db.execute<{ id: string; label: string }>(sql`
    select id, number || ' ' || name as label from ledger_accounts where entity_id = ${entityId}::uuid`)
  const vat = taxRows.rows.filter((t) => t.kind === 'vat')
  const states = new Map<string, string[]>()
  const stateTaxes = new Map<string, { id: string; name: string; paidTo: string | null }[]>()
  for (const t of taxRows.rows.filter((r) => r.kind === 'state_tax' && r.state_code)) {
    const code = t.state_code as string
    stateTaxes.set(code, [
      ...(stateTaxes.get(code) ?? []),
      { id: t.id, name: t.name, paidTo: t.paid_to },
    ])
    if (t.account_id) states.set(code, [...new Set([...(states.get(code) ?? []), t.account_id])])
  }
  return {
    vat: [...new Set(vat.flatMap((t) => (t.account_id ? [t.account_id] : [])))],
    states,
    inputVat: controls.rows.find((c) => c.kind === 'input_vat')?.account_id ?? null,
    whtPayable: controls.rows.find((c) => c.kind === 'wht_payable')?.account_id ?? null,
    labels: new Map(labels.rows.map((r) => [r.id, r.label])),
    vatTaxes: vat.map((t) => ({ id: t.id, name: t.name })),
    stateTaxes,
  }
}

export type LedgerRow = {
  journalId: string
  number: string
  date: string
  source: JournalSource
  memo: string
  propertyId: string | null
  hotelName: string | null
  // Signed by the account's side: credits − debits (liability) or debits − credits (asset).
  amount: string
  // WHT payable rows: the rule the payment used, its authority and the bill's supplier.
  ruleId: string | null
  authority: 'nrs' | 'state_irs' | null
  supplier: string | null
  tin: string | null
  gross: string | null
  rate: string | null
}

type Raw = Record<string, string | null>

// One row per journal and hotel on these accounts in the month.
export async function ledgerRows(
  db: Reader,
  entityId: string,
  accountIds: readonly string[],
  month: string,
  side: 'liability' | 'asset',
  hotels: readonly string[] | null = null,
): Promise<LedgerRow[]> {
  if (accountIds.length === 0) return []
  const inHotels: SQL = hotels ? sql`and l.property_id in (${ids(hotels)})` : sql``
  const rows = await db.execute<Raw>(sql`
    select j.id as journal_id, j.number, j.date::text as date, j.source::text as source, j.memo,
      l.property_id, h.name as hotel, sum(l.credit)::text as credits, sum(l.debit)::text as debits,
      r.id as rule_id, r.authority::text as authority, s.name as supplier, s.tin,
      bp.gross::text as gross, coalesce(bp.wht_rate, bo.wht_rate)::text as rate
    from ledger_journal_lines l
    join ledger_journals j on j.id = l.journal_id
    left join properties h on h.id = l.property_id
    left join bill_payments bp on bp.journal_id = j.id
    left join bill_payments bo on bo.id = bp.reverses_id
    left join wht_rules r on r.id = coalesce(bp.wht_rule_id, bo.wht_rule_id)
    left join bills b on b.id = bp.bill_id
    left join suppliers s on s.id = b.supplier_id
    where l.entity_id = ${entityId}::uuid and l.account_id in (${ids(accountIds)})
      and j.date between ${monthFirstDay(month)}::date and ${monthLastDay(month)}::date
      and ${COUNTED} ${inHotels}
    group by j.id, j.number, j.date, j.source, j.memo, l.property_id, h.name, r.id, r.authority,
      s.name, s.tin, bp.gross, bp.wht_rate, bo.wht_rate
    order by j.date, j.number, h.name`)
  return rows.rows.map((r) => ({
    journalId: String(r.journal_id),
    number: String(r.number),
    date: String(r.date),
    source: r.source as JournalSource,
    memo: String(r.memo),
    propertyId: r.property_id ?? null,
    hotelName: r.hotel ?? null,
    // The formulas pinned in @vento/shared (tax-returns.test.ts).
    amount:
      side === 'liability'
        ? liabilityFigure(r.credits ?? '0', r.debits ?? '0')
        : assetFigure(r.debits ?? '0', r.credits ?? '0'),
    ruleId: r.rule_id ?? null,
    authority: (r.authority as LedgerRow['authority']) ?? null,
    supplier: r.supplier ?? null,
    tin: r.tin ?? null,
    gross: r.gross ?? null,
    rate: r.rate ?? null,
  }))
}

const sum = (rows: { amount: string }[]) =>
  toAmount(rows.reduce((total, row) => total.plus(row.amount), dec('0')))

// A WHT payable row's return: NRS, or the paying hotel's state for a rule paid to a state IRS. A
// row with no payment behind it (a manual journal) is NRS's: the federal authority, as built.
export const whtScopeOf = (row: LedgerRow, company: TaxCompany) =>
  row.authority === 'state_irs'
    ? ((row.propertyId ? company.stateOf.get(row.propertyId) : null) ?? NRS)
    : NRS

// The stored tax lines of these taxes at these hotels in the month, on days whose day journal is
// posted in the company's ledger: folio charges and corrections, less approved credit notes, plus
// POS bills paid at the outlet.
async function taxLineSum(
  db: Reader,
  organizationId: string,
  entityId: string,
  hotels: readonly string[],
  taxes: readonly { id: string; name: string }[],
  month: string,
): Promise<string> {
  if (hotels.length === 0 || taxes.length === 0) return '0.00'
  const from = monthFirstDay(month)
  const to = monthLastDay(month)
  const taxIds = sql.join(
    taxes.map((t) => sql`${t.id}`),
    sql`, `,
  )
  const names = sql.join(
    taxes.map((t) => sql`${t.name}`),
    sql`, `,
  )
  const dayPosted = (property: SQL, date: SQL) => sql`exists (select 1 from ledger_journals d
    where d.entity_id = ${entityId}::uuid and d.source = 'night_audit' and d.status = 'posted'
      and d.property_id = ${property} and d.business_date = ${date})`
  const [row] = (
    await db.execute<{ folio: string | null; notes: string | null; outlet: string | null }>(sql`
    select
      (select sum(t.amount) from posting_tax_lines t join folio_postings p on p.id = t.posting_id
        where p.organization_id = ${organizationId}::uuid and p.property_id in (${ids(hotels)})
          and p.business_date between ${from}::date and ${to}::date
          and p.charge_code is not null and p.kind in ('charge', 'reversal')
          and p.moved_from_id is null and p.reversal_kind is distinct from 'move'
          and t.tax_id::text in (${taxIds})
          and ${dayPosted(sql`p.property_id`, sql`p.business_date`)})::text as folio,
      (select sum((x->>'amount')::numeric) from credit_notes c, jsonb_array_elements(c.lines) x
        where c.organization_id = ${organizationId}::uuid and c.entity_id = ${entityId}::uuid
          and c.status = 'approved' and c.property_id in (${ids(hotels)})
          and c.business_date between ${from}::date and ${to}::date
          and x->>'kind' = 'tax' and x->>'taxId' in (${taxIds})
          and ${dayPosted(sql`c.property_id`, sql`c.business_date`)})::text as notes,
      (select sum((x->>'amount')::numeric) from pos_checks c,
          jsonb_array_elements(coalesce(c.taxes->'lines', '[]'::jsonb)) x,
          lateral (select max(y.business_date) as paid from payments y where y.pos_check_id = c.id) pay
        where c.organization_id = ${organizationId}::uuid and c.property_id in (${ids(hotels)})
          and c.status = 'paid' and pay.paid between ${from}::date and ${to}::date
          and (x->>'taxId' in (${taxIds}) or (x->>'taxId' is null and x->>'name' in (${names})))
          and ${dayPosted(sql`c.property_id`, sql`pay.paid`)})::text as outlet`)
  ).rows
  return toAmount(
    dec(row?.folio ?? '0')
      .minus(row?.notes ?? '0')
      .plus(row?.outlet ?? '0'),
  )
}

// Input VAT on the company's approved (not draft, not void) bills dated in the month, and on its
// petty cash expenses dated in it. Bills brought in as opening balances are left out.
async function inputVatSum(db: Reader, entityId: string, month: string): Promise<string> {
  const from = monthFirstDay(month)
  const to = monthLastDay(month)
  const [row] = (
    await db.execute<{ bills: string | null; petty: string | null }>(sql`
    select
      (select sum(input_vat) from bills where entity_id = ${entityId}::uuid and not opening
        and status in ('approved', 'part_paid', 'paid')
        and bill_date between ${from}::date and ${to}::date)::text as bills,
      (select sum(input_vat) from petty_cash_entries where entity_id = ${entityId}::uuid
        and kind = 'expense' and date between ${from}::date and ${to}::date)::text as petty`)
  ).rows
  return toAmount(dec(row?.bills ?? '0').plus(row?.petty ?? '0'))
}

export type Live = {
  figures: TaxFigures
  // The account a payment debits, and its label; null when the tax isn't mapped.
  accountId: string | null
  accountLabel: string | null
  // "Map VAT to an account in Accounting › Account mapping first."
  notMapped: string | null
  // The tax maps to more than one account: a payment can clear only one, so filing waits. The
  // accounts' labels, or null.
  manyAccounts: string | null
  // Consumption tax: lines on the state's accounts with no hotel, in no state's return.
  noHotel: string
  rows: LedgerRow[]
  inputRows: LedgerRow[]
}

const zero = (preGoLive: boolean): TaxFigures => ({
  output: '0.00',
  input: null,
  net: '0.00',
  toPay: '0.00',
  check: null,
  preGoLive,
})

export async function liveFigures(
  db: Reader,
  organizationId: string,
  company: TaxCompany,
  accounts: Accounts,
  kind: TaxReturnKind,
  scope: string,
  month: string,
  preGoLive: boolean,
): Promise<Live> {
  const label = (id: string | null) => (id ? (accounts.labels.get(id) ?? null) : null)
  const many = (ids: readonly string[]) =>
    ids.length > 1
      ? ids
          .map((id) => label(id) ?? id)
          .sort()
          .join(', ')
      : null
  if (kind === 'vat') {
    const accountId = accounts.vat[0] ?? null
    const notMapped = !accountId
      ? 'Map VAT to an account in Accounting › Account mapping first.'
      : !accounts.inputVat
        ? 'Map Input VAT to an account in Accounting › Account mapping first.'
        : null
    if (preGoLive) {
      return {
        figures: { ...zero(true), input: '0.00' },
        accountId,
        accountLabel: label(accountId),
        notMapped: accountId ? null : notMapped,
        manyAccounts: many(accounts.vat),
        noHotel: '0.00',
        rows: [],
        inputRows: [],
      }
    }
    const rows = await ledgerRows(db, company.id, accounts.vat, month, 'liability')
    const inputRows = accounts.inputVat
      ? await ledgerRows(db, company.id, [accounts.inputVat], month, 'asset')
      : []
    const v = vatFigures(sum(rows), sum(inputRows))
    const hotels = company.hotels.map((h) => h.id)
    const checkOutput = await taxLineSum(
      db,
      organizationId,
      company.id,
      hotels,
      accounts.vatTaxes,
      month,
    )
    const checkInput = await inputVatSum(db, company.id, month)
    return {
      figures: {
        output: v.output,
        input: v.input,
        net: v.net,
        toPay: v.toPay,
        check: {
          output: checkOutput,
          input: checkInput,
          net: toAmount(dec(checkOutput).minus(checkInput)),
        },
        preGoLive: false,
      },
      accountId,
      accountLabel: label(accountId),
      notMapped,
      manyAccounts: many(accounts.vat),
      noHotel: '0.00',
      rows,
      inputRows,
    }
  }
  if (kind === 'consumption_tax') {
    const mapped = accounts.states.get(scope) ?? []
    const accountId = [...mapped].sort((a, b) => (label(a) ?? '').localeCompare(label(b) ?? ''))[0]
    const taxName = accounts.stateTaxes.get(scope)?.[0]?.name ?? 'the state tax'
    const notMapped = accountId
      ? null
      : `Map ${taxName} to an account in Accounting › Account mapping first.`
    if (preGoLive) {
      return {
        figures: zero(true),
        accountId: accountId ?? null,
        accountLabel: label(accountId ?? null),
        notMapped,
        manyAccounts: many(mapped),
        noHotel: '0.00',
        rows: [],
        inputRows: [],
      }
    }
    const hotels = hotelsByState(company).get(scope) ?? []
    const all = await ledgerRows(db, company.id, mapped, month, 'liability')
    const inState = new Set(hotels)
    const rows = all.filter((r) => r.propertyId !== null && inState.has(r.propertyId))
    const noHotel = sum(all.filter((r) => r.propertyId === null))
    const output = sum(rows)
    const check = await taxLineSum(
      db,
      organizationId,
      company.id,
      hotels,
      accounts.stateTaxes.get(scope) ?? [],
      month,
    )
    return {
      figures: {
        output,
        input: null,
        net: output,
        toPay: toPayOf(output),
        check: { output: check, input: null, net: check },
        preGoLive: false,
      },
      accountId: accountId ?? null,
      accountLabel: label(accountId ?? null),
      notMapped,
      manyAccounts: many(mapped),
      noHotel,
      rows,
      inputRows: [],
    }
  }
  const accountId = accounts.whtPayable
  const notMapped = accountId
    ? null
    : 'Map WHT payable to an account in Accounting › Account mapping first.'
  if (preGoLive || !accountId) {
    return {
      figures: zero(preGoLive),
      accountId,
      accountLabel: label(accountId),
      notMapped,
      manyAccounts: null,
      noHotel: '0.00',
      rows: [],
      inputRows: [],
    }
  }
  const rows = (await ledgerRows(db, company.id, [accountId], month, 'liability')).filter(
    (row) => whtScopeOf(row, company) === scope,
  )
  const output = sum(rows)
  return {
    figures: { output, input: null, net: output, toPay: toPayOf(output), check: null, preGoLive },
    accountId,
    accountLabel: label(accountId),
    notMapped,
    manyAccounts: null,
    noHotel: '0.00',
    rows,
    inputRows: [],
  }
}

// The authorities of the month's WHT payable rows (the NRS return is always shown).
export async function whtScopes(
  db: Reader,
  company: TaxCompany,
  accounts: Accounts,
  month: string,
): Promise<string[]> {
  if (!accounts.whtPayable) return []
  const rows = await ledgerRows(db, company.id, [accounts.whtPayable], month, 'liability')
  return [...new Set(rows.map((row) => whtScopeOf(row, company)))]
}

// The account's opening balance (credits − debits on the opening journal).
export async function openingBalance(
  db: Reader,
  entityId: string,
  accountId: string,
): Promise<string> {
  const [row] = (
    await db.execute<{ amount: string | null }>(sql`
    select sum(l.credit - l.debit)::text as amount from ledger_journal_lines l
    join ledger_journals j on j.id = l.journal_id
    where l.entity_id = ${entityId}::uuid and l.account_id = ${accountId}::uuid
      and j.source = 'opening' and j.status = 'posted'`)
  ).rows
  return toAmount(row?.amount ?? '0')
}

// "Night audit · Kora Victoria Island · day close 1 Dec 2026", "Supplier bill · …"; WHT rows name the
// supplier, TIN, gross and rate.
export function lineOf(row: LedgerRow): TaxSourceLine {
  const words =
    row.supplier !== null
      ? [
          row.supplier,
          row.tin ? `TIN ${row.tin}` : 'No TIN',
          row.gross
            ? `gross ${formatMoney({ amount: toAmount(row.gross), currency: 'NGN' })}`
            : null,
          row.rate ? `${dec(row.rate).toString()}%` : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : row.memo
  return {
    journalId: row.journalId,
    journalNumber: row.number,
    date: row.date,
    source: JOURNAL_SOURCE_LABELS[row.source] ?? row.source,
    words,
    hotelName: row.hotelName,
    amount: row.amount,
  }
}
