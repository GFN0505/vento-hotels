// Finance › Tax (spec: "User flow", "Main path"): a company's month of returns. VAT (when the
// company is VAT registered or has a VAT return), consumption tax for each state of its hotels with a
// state tax, WHT deducted to NRS and to each authority the month's lines name, and WHT suffered. Each
// card: its live figures, the figures as filed, its due date, its state and payments, and what
// stops Mark filed.
import {
  authorityLabel,
  changedSinceWords,
  dec,
  fileAfterWords,
  isPayrollKind,
  ledgerDiffersWords,
  manyAccountsWords,
  monthLastDay,
  NRS,
  noHotelWords,
  nothingPostedIn,
  parseReturnKey,
  returnKey,
  returnLabel,
  statusOf,
  statusWords,
  type TaxFigures,
  type TaxLines,
  type TaxMonthView,
  type TaxPayment,
  type TaxReturnCard,
  type TaxReturnKind,
  taxFiguresSchema,
  taxLinesInputSchema,
  taxMonthInputSchema,
  toAmount,
  vatCreditWords,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { openingDateOf } from '../bank/months.ts'
import { shortAccount } from '../matching/pool.ts'
import { type Access, can } from '../tenancy/access.ts'
import {
  hotelsByState,
  loadTaxCompany,
  type Reader,
  readableCompanies,
  requireTaxRead,
  type TaxCompany,
} from './context.ts'
import { companyNotFound, returnNotFound } from './errors.ts'
import {
  type Accounts,
  accountsOf,
  type Live,
  lineOf,
  liveFigures,
  openingBalance,
  whtScopes,
} from './figures.ts'
import { dueFor, unverifiedRates, unverifiedWhtRules } from './rules.ts'

type ReturnRow = {
  id: string
  kind: TaxReturnKind
  scope: string
  month: string
  account_id: string
  to_pay: string
  figures: unknown
  pre_go_live: boolean
  reference: string | null
  filed_on: string
  filed_by_name: string
}

export async function activeReturns(
  db: Reader,
  entityId: string,
  month: string,
): Promise<ReturnRow[]> {
  const rows = await db.execute<ReturnRow>(sql`
    select id, kind, scope, month, account_id, to_pay::text, figures, pre_go_live, reference,
      filed_on::text, filed_by_name
    from tax_returns where entity_id = ${entityId}::uuid and month = ${month} and unfiled_at is null`)
  return rows.rows
}

export async function paymentsOf(db: Reader, returnIds: readonly string[]) {
  if (returnIds.length === 0) return new Map<string, TaxPayment[]>()
  const rows = await db.execute<{
    id: string
    return_id: string
    amount: string
    paid_on: string
    bank_name: string
    account_number: string
    receipt_number: string
    has_file: boolean
    journal_id: string
    journal_number: string
    by_name: string
    matched: boolean
    reversed_by_name: string | null
    reverse_reason: string | null
  }>(sql`
    select r.id, r.return_id, r.amount::text, r.paid_on::text, a.bank_name, a.account_number,
      r.receipt_number, r.receipt_key is not null as has_file, r.journal_id, j.number as journal_number,
      r.by_name, exists (select 1 from bank_line_links k where k.tax_remittance_id = r.id
        and k.released_at is null) as matched, r.reversed_by_name, r.reverse_reason
    from tax_remittances r
    join bank_accounts a on a.id = r.bank_account_id
    join ledger_journals j on j.id = r.journal_id
    where r.return_id in (${sql.join(
      returnIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})
    order by r.paid_on, r.created_at`)
  const out = new Map<string, TaxPayment[]>()
  for (const r of rows.rows) {
    out.set(r.return_id, [
      ...(out.get(r.return_id) ?? []),
      {
        id: r.id,
        amount: toAmount(r.amount),
        paidOn: r.paid_on,
        bank: shortAccount(r.bank_name, r.account_number.slice(-4)),
        receiptNumber: r.receipt_number,
        hasFile: r.has_file,
        journalId: r.journal_id,
        journalNumber: r.journal_number,
        byName: r.by_name,
        matched: r.matched,
        reversed:
          r.reversed_by_name && r.reverse_reason
            ? { byName: r.reversed_by_name, reason: r.reverse_reason }
            : null,
      },
    ])
  }
  return out
}

// Whether the month ends before the company's opening balances: nothing in Vento for it.
export async function isPreGoLive(db: Reader, entityId: string, month: string) {
  const opening = await openingDateOf(db, entityId)
  return opening !== null && monthLastDay(month) < opening
}

// The most a month before go-live can be filed at: the payable account's opening balance less what
// earlier pre-go-live returns on the account already took.
export async function preGoLiveCap(
  db: Reader,
  entityId: string,
  accountId: string,
  exceptReturnId: string | null = null,
): Promise<string> {
  const opening = await openingBalance(db, entityId, accountId)
  const [taken] = (
    await db.execute<{ total: string | null }>(sql`
    select sum(to_pay)::text as total from tax_returns where entity_id = ${entityId}::uuid
      and account_id = ${accountId}::uuid and pre_go_live and unfiled_at is null
      and id <> ${exceptReturnId ?? '00000000-0000-0000-0000-000000000000'}::uuid`)
  ).rows
  const left = dec(opening).minus(taken?.total ?? '0')
  return left.greaterThan(0) ? toAmount(left) : '0.00'
}

export type Card = TaxReturnCard & { live$: Live }

// The return's card: everything the page, Mark filed and the report read, computed one way.
export async function cardOf(
  db: Reader,
  access: Access,
  company: TaxCompany,
  accounts: Accounts,
  kind: TaxReturnKind,
  scope: string,
  month: string,
  preGoLive: boolean,
  stored: ReturnRow | null,
  payments: TaxPayment[],
): Promise<Card> {
  if (isPayrollKind(kind)) {
    if (!stored) throw returnNotFound()
    return payrollCard(db, access, company, accounts, stored, payments)
  }
  const live = await liveFigures(
    db,
    access.organizationId,
    company,
    accounts,
    kind,
    scope,
    month,
    preGoLive,
  )
  const filedFigures: TaxFigures | null = stored ? taxFiguresSchema.parse(stored.figures) : null
  const toPay = stored ? toAmount(stored.to_pay) : live.figures.toPay
  const active = payments.filter((p) => !p.reversed)
  const paid = toAmount(active.reduce((t, p) => t.plus(p.amount), dec('0')))
  const left = toAmount(dec(toPay).minus(paid).greaterThan(0) ? dec(toPay).minus(paid) : dec('0'))
  const due = await dueFor(db, access.organizationId, kind, scope, month)
  const status = statusOf({
    filed: stored !== null,
    toPay,
    paid,
    dueDate: due?.date ?? null,
    today: company.latestDate,
  })
  const last = active.at(-1)
  const notes: string[] = []
  const f = live.figures
  if (preGoLive) notes.push('From before go-live')
  else if (live.rows.length === 0 && live.inputRows.length === 0) notes.push(nothingPostedIn(month))
  if (!preGoLive && kind === 'vat' && dec(f.net).lessThan(0)) {
    notes.push(vatCreditWords(toAmount(dec(f.net).negated())))
  }
  if (f.check) {
    const outputGap = dec(f.output).minus(f.check.output)
    const inputGap = dec(f.input ?? '0').minus(f.check.input ?? '0')
    if (!outputGap.isZero() || !inputGap.isZero()) {
      const netGap = outputGap.minus(inputGap)
      notes.push(ledgerDiffersWords(toAmount(netGap.isZero() ? outputGap : netGap)))
    }
  }
  if (!dec(live.noHotel).isZero()) notes.push(noHotelWords(live.noHotel))
  if (filedFigures && !filedFigures.preGoLive && !dec(filedFigures.net).equals(f.net)) {
    notes.push(changedSinceWords(toAmount(dec(f.net).minus(filedFigures.net))))
  }
  const blockers: string[] = []
  const whtToVerify: { ruleId: string; words: string }[] = []
  if (!stored) {
    if (live.notMapped) blockers.push(live.notMapped)
    if (live.manyAccounts)
      blockers.push(manyAccountsWords(returnLabel(kind, scope), live.manyAccounts))
    if (company.latestDate <= monthLastDay(month)) {
      blockers.push(fileAfterWords(month))
    }
    if (!preGoLive) {
      if (kind === 'vat') {
        blockers.push(
          ...(await unverifiedRates(
            db,
            accounts.vatTaxes.map((t) => t.id),
            month,
          )),
        )
      } else if (kind === 'consumption_tax') {
        blockers.push(
          ...(await unverifiedRates(
            db,
            (accounts.stateTaxes.get(scope) ?? []).map((t) => t.id),
            month,
          )),
        )
      } else {
        const rules = [...new Set(live.rows.flatMap((r) => (r.ruleId ? [r.ruleId] : [])))]
        whtToVerify.push(...(await unverifiedWhtRules(db, rules)))
        blockers.push(...whtToVerify.map((r) => r.words))
      }
    }
  }
  const remit = can(access, 'tax.remit')
  const paidTo =
    kind === 'consumption_tax'
      ? (accounts.stateTaxes.get(scope)?.find((t) => t.paidTo)?.paidTo ?? authorityLabel(scope))
      : authorityLabel(scope)
  return {
    key: returnKey(kind, scope),
    kind,
    scope,
    label: returnLabel(kind, scope),
    authority: paidTo,
    account: stored
      ? (accounts.labels.get(stored.account_id) ?? live.accountLabel)
      : live.accountLabel,
    status,
    statusWords: statusWords({
      status,
      toPay,
      paid,
      lastPaid: last ? { date: last.paidOn, receipt: last.receiptNumber } : null,
    }),
    due,
    live: f,
    filed:
      stored && filedFigures
        ? {
            returnId: stored.id,
            figures: filedFigures,
            filedOn: stored.filed_on,
            byName: stored.filed_by_name,
            reference: stored.reference,
          }
        : null,
    notes,
    paid,
    left,
    payments,
    blockers,
    whtToVerify,
    preGoLiveCap:
      preGoLive && live.accountId && !stored
        ? await preGoLiveCap(db, company.id, live.accountId)
        : null,
    can: {
      file: remit && !stored && blockers.length === 0,
      unfile: remit && stored !== null && active.length === 0,
      pay: remit && stored !== null && dec(left).greaterThan(0),
    },
    live$: live,
  }
}

// A payroll remittance's card (Stage 5 brick 13): its amount is the approved run's, fixed; it is paid
// here like any return, never filed or unfiled here, and has no ledger figures of its own.
async function payrollCard(
  db: Reader,
  access: Access,
  company: TaxCompany,
  accounts: Accounts,
  stored: ReturnRow,
  payments: TaxPayment[],
): Promise<Card> {
  const figures = taxFiguresSchema.parse(stored.figures)
  const toPay = toAmount(stored.to_pay)
  const active = payments.filter((p) => !p.reversed)
  const paid = toAmount(active.reduce((t, p) => t.plus(p.amount), dec('0')))
  const left = toAmount(dec(toPay).minus(paid).greaterThan(0) ? dec(toPay).minus(paid) : dec('0'))
  const due = await dueFor(db, access.organizationId, stored.kind, stored.scope, stored.month)
  const status = statusOf({
    filed: true,
    toPay,
    paid,
    dueDate: due?.date ?? null,
    today: company.latestDate,
  })
  const last = active.at(-1)
  const remit = can(access, 'tax.remit')
  return {
    key: returnKey(stored.kind, stored.scope),
    kind: stored.kind,
    scope: stored.scope,
    label: returnLabel(stored.kind, stored.scope),
    authority: payrollAuthority(stored.kind, stored.scope),
    account: accounts.labels.get(stored.account_id) ?? null,
    status,
    statusWords: statusWords({
      status,
      toPay,
      paid,
      lastPaid: last ? { date: last.paidOn, receipt: last.receiptNumber } : null,
    }),
    due,
    live: figures,
    filed: {
      returnId: stored.id,
      figures,
      filedOn: stored.filed_on,
      byName: stored.filed_by_name,
      reference: stored.reference,
    },
    notes: ['From payroll'],
    paid,
    left,
    payments,
    blockers: [],
    whtToVerify: [],
    preGoLiveCap: null,
    can: { file: false, unfile: false, pay: remit && dec(left).greaterThan(0) },
    live$: {
      figures,
      accountId: stored.account_id,
      accountLabel: accounts.labels.get(stored.account_id) ?? null,
      notMapped: null,
      manyAccounts: null,
      noHotel: '0.00',
      rows: [],
      inputRows: [],
    },
  }
}

// Who a payroll remittance is paid to.
const payrollAuthority = (kind: TaxReturnKind, scope: string) =>
  kind === 'paye'
    ? `${scope} State IRS`
    : kind === 'pension'
      ? scope
      : kind === 'nhf'
        ? 'FMBN'
        : kind === 'nsitf'
          ? 'NSITF'
          : 'ITF'

// Which returns the month shows, in order: VAT, consumption tax by state, WHT (NRS first).
async function returnKeys(
  db: Reader,
  company: TaxCompany,
  accounts: Accounts,
  month: string,
  stored: ReturnRow[],
): Promise<{ kind: TaxReturnKind; scope: string }[]> {
  const [entity] = (
    await db.execute<{ vat: boolean }>(
      sql`select vat_registered as vat from entities where id = ${company.id}::uuid`,
    )
  ).rows
  const keys: { kind: TaxReturnKind; scope: string }[] = []
  const has = (kind: TaxReturnKind, scope: string) =>
    keys.some((k) => k.kind === kind && k.scope === scope)
  const add = (kind: TaxReturnKind, scope: string) => {
    if (!has(kind, scope)) keys.push({ kind, scope })
  }
  if ((entity?.vat && accounts.vatTaxes.length > 0) || stored.some((s) => s.kind === 'vat')) {
    add('vat', NRS)
  }
  const states = [
    ...new Set([
      ...[...hotelsByState(company).keys()].filter((s) => accounts.stateTaxes.has(s)),
      ...stored.filter((s) => s.kind === 'consumption_tax').map((s) => s.scope),
    ]),
  ].sort()
  for (const state of states) add('consumption_tax', state)
  add('wht', NRS)
  const wht = [
    ...(await whtScopes(db, company, accounts, month)),
    ...stored.filter((s) => s.kind === 'wht').map((s) => s.scope),
  ]
    .filter((s) => s !== NRS)
    .sort()
  for (const scope of wht) add('wht', scope)
  // Stage 5 brick 13: the month's payroll remittances, written by its approved run.
  const order = ['paye', 'pension', 'nhf', 'nsitf', 'itf']
  for (const s of stored
    .filter((r) => isPayrollKind(r.kind))
    .sort(
      (a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.scope.localeCompare(b.scope),
    )) {
    add(s.kind, s.scope)
  }
  return keys
}

export async function suffered(db: Reader, entityId: string, month: string) {
  const rows = await db.execute<{
    id: string
    date: string
    account: string
    invoice: string
    hotel: string
    amount: string
    certificate: string | null
  }>(sql`
    select w.id, w.business_date::text as date, a.name as account,
      coalesce(i.legacy_number, i.number_text) as invoice, h.name as hotel, w.amount::text,
      w.certificate_number as certificate
    from city_ledger_wht w
    join corporate_accounts a on a.id = w.account_id
    join city_ledger_invoices i on i.id = w.invoice_id
    join properties h on h.id = w.property_id
    where w.entity_id = ${entityId}::uuid and w.released_at is null
      and to_char(w.business_date, 'YYYY-MM') = ${month}
    order by w.business_date, w.created_at`)
  const [awaited] = (
    await db.execute<{ total: string | null }>(sql`
    select sum(amount)::text as total from city_ledger_wht where entity_id = ${entityId}::uuid
      and released_at is null and certificate_number is null`)
  ).rows
  return {
    items: rows.rows.map((r) => ({
      id: r.id,
      date: r.date,
      words: `${r.account} · ${r.invoice}`,
      hotelName: r.hotel,
      amount: toAmount(r.amount),
      certificate: r.certificate,
    })),
    total: toAmount(rows.rows.reduce((t, r) => t.plus(r.amount), dec('0'))),
    awaited: toAmount(awaited?.total ?? '0'),
  }
}

async function banksOf(db: Reader, access: Access, entityId: string) {
  const rows = await db.execute<{ id: string; bank_name: string; account_number: string }>(sql`
    select a.id, a.bank_name, a.account_number from bank_accounts a
    where a.organization_id = ${access.organizationId}::uuid and a.entity_id = ${entityId}::uuid
      and a.currency = 'NGN' and a.archived_at is null
      and exists (select 1 from ledger_mappings m where m.entity_id = a.entity_id
        and m.kind = 'bank_account' and m.key = a.id::text)
    order by a.bank_name, a.account_number`)
  return rows.rows.map((r) => ({
    id: r.id,
    label: shortAccount(r.bank_name, r.account_number.slice(-4)),
  }))
}

// One card, for Mark filed and the report.
export async function oneCard(
  db: Reader,
  access: Access,
  company: TaxCompany,
  key: string,
  month: string,
): Promise<Card> {
  const parsed = parseReturnKey(key)
  if (!parsed) throw returnNotFound()
  const accounts = await accountsOf(db, access.organizationId, company.id)
  const stored = (await activeReturns(db, company.id, month)).find(
    (r) => r.kind === parsed.kind && r.scope === parsed.scope,
  )
  const payments = stored ? ((await paymentsOf(db, [stored.id])).get(stored.id) ?? []) : []
  return cardOf(
    db,
    access,
    company,
    accounts,
    parsed.kind,
    parsed.scope,
    month,
    await isPreGoLive(db, company.id, month),
    stored ?? null,
    payments,
  )
}

export async function getTaxMonth(
  db: Reader,
  access: Access,
  raw: { entityId?: string | undefined; month?: string | undefined },
): Promise<TaxMonthView> {
  requireTaxRead(access)
  const input = taxMonthInputSchema.parse(raw)
  const companies = await readableCompanies(db, access)
  const pick = input.entityId ?? companies[0]?.id
  if (!pick) throw companyNotFound()
  const company = await loadTaxCompany(db, access, pick)
  const latestMonth = company.latestDate.slice(0, 7)
  const month = input.month && input.month <= latestMonth ? input.month : latestMonth
  const accounts = await accountsOf(db, access.organizationId, company.id)
  const preGoLive = await isPreGoLive(db, company.id, month)
  const stored = await activeReturns(db, company.id, month)
  const payments = await paymentsOf(
    db,
    stored.map((s) => s.id),
  )
  const keys = await returnKeys(db, company, accounts, month, stored)
  const returns: TaxReturnCard[] = []
  for (const k of keys) {
    const mine = stored.find((s) => s.kind === k.kind && s.scope === k.scope) ?? null
    const { live$: _, ...card } = await cardOf(
      db,
      access,
      company,
      accounts,
      k.kind,
      k.scope,
      month,
      preGoLive,
      mine,
      mine ? (payments.get(mine.id) ?? []) : [],
    )
    returns.push(card)
  }
  return {
    companies: companies.map((c) => ({ id: c.id, name: c.name })),
    company: { id: company.id, name: company.name, latestDate: company.latestDate },
    month,
    latestMonth,
    preGoLive,
    returns,
    suffered: await suffered(db, company.id, month),
    banks: await banksOf(db, access, company.id),
    can: { remit: can(access, 'tax.remit'), verify: can(access, 'finance.setup') },
  }
}

// A figure's lines: each journal that moved it, with its hotel.
export async function getTaxLines(
  db: Reader,
  access: Access,
  raw: { entityId: string; month: string; key: string; side?: 'output' | 'input' | undefined },
): Promise<TaxLines> {
  requireTaxRead(access)
  const input = taxLinesInputSchema.parse(raw)
  const company = await loadTaxCompany(db, access, input.entityId)
  const card = await oneCard(db, access, company, input.key, input.month)
  const rows = input.side === 'input' ? card.live$.inputRows : card.live$.rows
  const label =
    card.kind === 'vat' ? (input.side === 'input' ? 'Input VAT' : 'Output VAT') : card.label
  return {
    label,
    items: rows.map(lineOf),
    total: toAmount(rows.reduce((t, r) => t.plus(r.amount), dec('0'))),
  }
}
