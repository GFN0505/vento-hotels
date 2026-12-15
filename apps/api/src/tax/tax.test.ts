// Stage 5 brick 8 (docs/specs/stage-5-tax-returns.md, "Tests"): October 2026 of Kora Hospitality Ltd
// (Victoria Island in Lagos, Ikeja moved to Ogun for the state split; hotels on 25 Nov 2026; opening
// balances as of 1 Oct, so September is before go-live). VAT = credits − debits on VAT output less
// debits − credits on input VAT, opening and remittance journals left out; consumption tax by state;
// WHT by authority; filing refused before month end and while a rule is To verify; frozen figures and
// Changed since filed; the before-go-live cap; payments balanced, capped, dated and replayed; reversal
// refused when matched; Matching's suggestion; scoping and isolation; audit events.
import {
  type DataImportJob,
  type DebitLineView,
  newId,
  type Page,
  type TaxMonthView,
  type TaxReturnCard,
  type TaxSetup,
} from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { ledgerAccounts, ledgerJournalLines, ledgerJournals } from '../db/schema/ledger.ts'
import { taxRemittances } from '../db/schema/tax-returns.ts'
import { properties } from '../db/schema/tenancy.ts'
import { switchFeature } from '../features/switches.ts'
import { PINS, post } from '../ledger/testing.ts'
import { importFile, statementCsv } from '../matching/testing.ts'
import {
  approveBill,
  billInput,
  type Coded,
  enterBill,
  type KoraPayables,
  koraPayables,
  supplier,
} from '../payables/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL
const OCT = '2026-10'
// A 1×1 PNG and a minimal PDF, as receipts.
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n').toString('base64')
const csv = (rows: string[][]) =>
  Buffer.from(['Account number,Debit,Credit', ...rows.map((r) => r.join(','))].join('\n')).toString(
    'base64',
  )

describe.skipIf(!url)('tax returns', { timeout: 240_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: KoraPayables
  let taxes: TaxSetup

  const rpc = <T>(who: { cookie: string }, path: string, input: Record<string, unknown>) =>
    t.rpc<T & Coded>(who.cookie, path, input)
  const month = (m: string, who = k.finance) =>
    rpc<TaxMonthView>(who, 'tax/month', { entityId: k.hospitality.id, month: m })
  const card = async (m: string, key: string) => {
    const view = await month(m)
    const found = view.data.returns.find((r) => r.key === key)
    if (!found) throw new Error(`no ${key} in ${m}: ${JSON.stringify(view.data)}`)
    return found as TaxReturnCard
  }
  const file = (m: string, key: string, extra: Record<string, unknown> = {}) =>
    rpc<{ ok: boolean }>(k.finance, 'tax/file', {
      idempotencyKey: newId(),
      entityId: k.hospitality.id,
      month: m,
      key,
      pin: PINS.kunle,
      ...extra,
    })
  const pay = (returnId: string, amount: string, extra: Record<string, unknown> = {}) =>
    rpc<{ journalNumber: string }>(k.finance, 'tax/pay', {
      idempotencyKey: newId(),
      returnId,
      amount,
      paidOn: '2026-11-14',
      bankAccountId: k.bankId,
      receiptNumber: 'NRS-RCPT-1001',
      pin: PINS.kunle,
      ...extra,
    })
  async function linesOf(number: string) {
    const [journal] = await t.db
      .select()
      .from(ledgerJournals)
      .where(and(eq(ledgerJournals.organizationId, k.orgId), eq(ledgerJournals.number, number)))
    const rows = await t.db
      .select({
        number: ledgerAccounts.number,
        debit: ledgerJournalLines.debit,
        credit: ledgerJournalLines.credit,
      })
      .from(ledgerJournalLines)
      .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerJournalLines.accountId))
      .where(eq(ledgerJournalLines.journalId, journal?.id ?? ''))
      .orderBy(asc(ledgerJournalLines.lineNo))
    return { journal, lines: rows.map((r) => [r.number, r.debit, r.credit]) }
  }
  const map = async (kind: string, key: string, number: string) => {
    const done = await rpc(k.finance, 'ledger/setMapping', {
      entityId: k.hospitality.id,
      kind,
      key,
      accountId: k.accounts.byNumber(number).id,
    })
    if (done.status !== 200) throw new Error(`mapping ${kind} failed: ${done.data.message}`)
  }

  beforeAll(async () => {
    k = await koraPayables(t)
    taxes = (await rpc<TaxSetup>(k.finance, 'taxes/setUp', { propertyId: k.vi.id })).data
    // Ikeja moves to Ogun with its own consumption tax, so the company has two states.
    await t.db.update(properties).set({ state: 'Ogun' }).where(eq(properties.id, k.ikeja.id))
    const ogun = await rpc<TaxSetup>(k.finance, 'taxes/create', {
      propertyId: k.ikeja.id,
      kind: 'state_tax',
      name: 'Ogun consumption tax',
      ratePercent: '5',
      categories: ['accommodation'],
      startsOn: '2026-11-26',
      source: 'Ogun State law, to verify',
      reason: 'Ikeja test hotel',
    })
    if (ogun.status !== 200) throw new Error(`ogun failed: ${ogun.data.message}`)
    const id = (name: string, setup: TaxSetup) => {
      const found = setup.taxes.find((x) => x.name === name)
      if (!found) throw new Error(`no ${name}`)
      return found.id
    }
    await map('tax', id('VAT', taxes), '2320')
    await map('tax', id('Lagos consumption tax', taxes), '2330')
    await map('tax', id('Ogun consumption tax', ogun.data), '2330')
    await map('input_vat', '', '1250')
    await map('wht_payable', '', '2110')
    // Opening balances as of 1 Oct: VAT output owed from the old system.
    const job = await rpc<DataImportJob>(k.finance, 'dataImport/create', {
      propertyId: k.vi.id,
      kind: 'ledger_opening_balances',
      asOf: '2026-10-01',
      fileName: 'tb.csv',
      content: csv([
        ['1110', '6000000', ''],
        ['2320', '', '1000000'],
        ['3010', '', '5000000'],
      ]),
    })
    const applied = await rpc<DataImportJob>(k.finance, 'dataImport/apply', {
      idempotencyKey: newId(),
      jobId: job.data.id,
      skipProblems: false,
    })
    if (applied.data.status !== 'applied') throw new Error(`opening failed ${applied.data.message}`)
    // October: a sale with VAT, a correction debiting VAT output, consumption tax at both hotels and
    // one line with no hotel (in no state's return).
    const vi = k.vi.id
    await post(t, k, k.hospitality.id, '2026-10-10', 'Hall hire', [
      { account: '1110', debit: '1075000' },
      { account: '4010', credit: '1000000', propertyId: vi },
      { account: '2320', credit: '75000', propertyId: vi },
    ])
    await post(t, k, k.hospitality.id, '2026-10-12', 'VAT overcharged', [
      { account: '2320', debit: '5000', propertyId: vi },
      { account: '1110', credit: '5000' },
    ])
    await post(t, k, k.hospitality.id, '2026-10-15', 'Consumption tax', [
      { account: '1110', debit: '90000' },
      { account: '2330', credit: '50000', propertyId: vi },
      { account: '2330', credit: '30000', propertyId: k.ikeja.id },
      { account: '2330', credit: '10000' },
    ])
    // A bill with input VAT, paid with WHT to NRS (a company); an individual's bill, WHT to Lagos.
    const bariga = await supplier(t, k.finance, {
      name: 'Bariga Fresh Fish Ltd',
      tin: '20394857-0001',
      bankName: 'Access Bank',
      accountNumber: '0123456789',
      accountName: 'Bariga Fresh Fish Ltd',
    })
    let bill = await enterBill(
      t,
      k.finance,
      billInput(k, bariga.id, 'INV-2041', [{ account: '5110', amount: '100000' }], {
        billDate: '2026-10-08',
        inputVat: '7500',
      }),
    )
    bill = (await approveBill(t, k.finance, bill)).data
    await rpc(k.finance, 'bills/pay', {
      billId: bill.id,
      source: 'bank',
      bankAccountId: k.bankId,
      paidOn: '2026-10-20',
      amount: '107500',
      reference: 'ZEN/TRF/88213',
      idempotencyKey: newId(),
    })
    const ada = await supplier(t, k.finance, {
      name: 'Ada Eze',
      payeeType: 'individual',
      whtCategory: 'professional_services',
      tin: '30495867-0001',
      bankName: 'GTBank',
      accountNumber: '0234567891',
      accountName: 'Ada Eze',
    })
    let fee = await enterBill(
      t,
      k.finance,
      billInput(k, ada.id, 'ADA-7', [{ account: '6150', amount: '40000' }], {
        billDate: '2026-10-09',
      }),
    )
    fee = (await approveBill(t, k.finance, fee)).data
    await rpc(k.finance, 'bills/pay', {
      billId: fee.id,
      source: 'bank',
      bankAccountId: k.bankId,
      paidOn: '2026-10-21',
      amount: '40000',
      reference: 'ZEN/TRF/88300',
      idempotencyKey: newId(),
    })
  })

  it('pins VAT: output credits − debits, less input debits − credits, opening left out', async () => {
    const vat = await card(OCT, 'vat:NRS')
    expect(vat.live).toMatchObject({
      output: '70000.00',
      input: '7500.00',
      net: '62500.00',
      toPay: '62500.00',
    })
    // No folio charges: the tax lines have only the bill's input VAT, so the card says the ledger
    // differs (the manual journals), without blocking anything.
    expect(vat.live.check).toEqual({ output: '0.00', input: '7500.00', net: '-7500.00' })
    expect(vat.notes).toContain(
      'The ledger differs from the tax lines by ₦70,000.00 · check manual journals and Suspense',
    )
    // The business date (25 Nov) is past the 21st.
    expect(vat.status).toBe('overdue')
    expect(vat.due).toMatchObject({
      date: '2026-11-21',
      toVerify: true,
      words: 'Due 21 Nov (to verify)',
    })
    const lines = await rpc<{ total: string; items: { amount: string }[] }>(
      k.finance,
      'tax/lines',
      {
        entityId: k.hospitality.id,
        month: OCT,
        key: 'vat:NRS',
        side: 'output',
      },
    )
    expect(lines.data.items.map((l) => l.amount)).toEqual(['75000.00', '-5000.00'])
    expect(lines.data.total).toBe('70000.00')
  })

  it('splits consumption tax by the state of each line’s hotel', async () => {
    expect((await card(OCT, 'consumption_tax:LA')).live).toMatchObject({
      output: '50000.00',
      toPay: '50000.00',
    })
    expect((await card(OCT, 'consumption_tax:OG')).live).toMatchObject({ output: '30000.00' })
    // The ₦10,000.00 posted to 2330 with no hotel is in no state's return, and says so.
    expect((await card(OCT, 'consumption_tax:LA')).notes).toContain(
      "₦10,000.00 on the tax account has no hotel, so it is in no state's return · check manual journals",
    )
  })

  it('splits WHT deducted by authority: NRS for a company, the hotel’s state IRS for a person', async () => {
    const nrs = await card(OCT, 'wht:NRS')
    expect(nrs).toMatchObject({ label: 'WHT deducted · NRS', live: { output: '2150.00' } })
    const lagos = await card(OCT, 'wht:LA')
    expect(lagos).toMatchObject({
      label: 'WHT deducted · Lagos State IRS',
      live: { output: '2000.00' },
      due: { date: '2026-11-30' },
    })
    const lines = await rpc<{ items: { words: string }[] }>(k.finance, 'tax/lines', {
      entityId: k.hospitality.id,
      month: OCT,
      key: 'wht:NRS',
    })
    expect(lines.data.items[0]?.words).toBe(
      'Bariga Fresh Fish Ltd · TIN 20394857-0001 · gross ₦107,500.00 · 2%',
    )
    // The rules are To verify: WHT can't be filed yet.
    expect(nrs.blockers[0]).toMatch(/^Verify the WHT rule for supply of goods/)
  })

  it('refuses filing before the month ends and while a rule is To verify', async () => {
    const november = await file('2026-11', 'vat:NRS')
    expect(november.data.data?.code).toBe('TAX_MONTH_NOT_OVER')
    expect(november.data.message).toBe('You can file after 30 Nov.')
    const october = await file(OCT, 'vat:NRS')
    expect(october.data.data?.code).toBe('TAX_RULE_TO_VERIFY')
    expect(october.data.message).toBe('Verify VAT 7.5% in Settings › Taxes first.')
  })

  it('caps a before-go-live return at the opening balance less earlier ones', async () => {
    const sept = await card('2026-09', 'vat:NRS')
    expect(sept).toMatchObject({ preGoLiveCap: '1000000.00', blockers: [] })
    expect(sept.notes).toContain('From before go-live')
    expect((await file('2026-09', 'vat:NRS')).data.data?.code).toBe('TAX_AMOUNT_REQUIRED')
    const over = await file('2026-09', 'vat:NRS', { amount: '1000000.01' })
    expect(over.data.data?.code).toBe('TAX_AMOUNT_ABOVE_CAP')
    expect((await file('2026-09', 'vat:NRS', { amount: '600000' })).status).toBe(200)
    const august = await file('2026-08', 'vat:NRS', { amount: '500000' })
    expect(august.data.message).toBe(
      "That's more than the ₦400,000.00 left of the opening balance for this tax.",
    )
  })

  it('posts a balanced payment, Dr VAT output Cr the bank, idempotent, capped and dated', async () => {
    const sept = await card('2026-09', 'vat:NRS')
    const returnId = sept.filed?.returnId ?? ''
    expect((await pay(returnId, '600000.01')).data.message).toBe(
      "That's more than the ₦600,000.00 still to pay.",
    )
    expect((await pay(returnId, '1000', { paidOn: '2026-11-26' })).data.data?.code).toBe(
      'JOURNAL_DATE_LATE',
    )
    const key = newId()
    const first = await pay(returnId, '600000', { idempotencyKey: key, paidOn: '2026-10-14' })
    expect(first.status).toBe(200)
    const again = await pay(returnId, '600000', { idempotencyKey: key, paidOn: '2026-10-14' })
    expect(again.data.journalNumber).toBe(first.data.journalNumber)
    const { journal, lines } = await linesOf(first.data.journalNumber)
    expect(journal).toMatchObject({ source: 'tax_remittance', date: '2026-10-14' })
    expect(lines).toEqual([
      ['2320', '600000.00', '0.00'],
      ['1110', '0.00', '600000.00'],
    ])
    const paid = await card('2026-09', 'vat:NRS')
    expect(paid).toMatchObject({
      status: 'paid',
      statusWords: 'Paid 14 Oct · receipt NRS-RCPT-1001',
    })
    // The remittance in October is left out of October's VAT.
    expect((await card(OCT, 'vat:NRS')).live.output).toBe('70000.00')
    expect(await auditFor(t, k.orgId, 'tax_remittance.recorded', returnId)).toHaveLength(1)
  })

  it('files October once VAT is verified, freezes it, and says when it changes', async () => {
    const vat = taxes.taxes.find((x) => x.name === 'VAT')
    await rpc(k.finance, 'taxes/verify', {
      propertyId: k.vi.id,
      rateId: vat?.rates[0]?.id,
      source: 'Nigeria Tax Act 2025, s. 148',
    })
    expect((await file(OCT, 'vat:NRS', { reference: 'NRS-OCT' })).status).toBe(200)
    const twice = await file(OCT, 'vat:NRS')
    expect(twice.data.data?.code).toBe('TAX_ALREADY_FILED')
    await post(t, k, k.hospitality.id, '2026-10-28', 'Late VAT', [
      { account: '1110', debit: '1000' },
      { account: '2320', credit: '1000', propertyId: k.vi.id },
    ])
    const filed = await card(OCT, 'vat:NRS')
    expect(filed.filed).toMatchObject({ byName: 'Kunle Ade', reference: 'NRS-OCT' })
    expect(filed.filed?.figures.toPay).toBe('62500.00')
    expect(filed.live.net).toBe('63500.00')
    expect(filed.notes).toContain(
      'Changed since filed by ₦1,000.00 · include it in next month or amend with your accountant',
    )
    expect(await auditFor(t, k.orgId, 'tax_return.filed', filed.filed?.returnId)).toHaveLength(1)
  })

  it('suggests a payment in Matching, and refuses to reverse it while matched', async () => {
    const vat = await card(OCT, 'vat:NRS')
    const returnId = vat.filed?.returnId ?? ''
    const paid = await pay(returnId, '62500', { receiptNumber: 'NRS-OCT-77' })
    expect(paid.status).toBe(200)
    await importFile(t, k.finance, {
      propertyId: k.vi.id,
      kind: 'bank_statement',
      bankAccountId: k.bankId,
      csv: statementCsv([
        {
          date: '2026-11-15',
          narration: 'NRS VAT NRS-OCT-77',
          debit: '62,500.00',
          balance: '1.00',
        },
      ]),
    })
    const list = await rpc<Page<DebitLineView>>(k.finance, 'bank/moneyOut/list', {
      propertyId: k.vi.id,
      state: 'waiting',
      pageSize: 100,
    })
    const line = list.data.items.find((l) => l.narration === 'NRS VAT NRS-OCT-77')
    expect(line?.suggestion).toMatchObject({ kind: 'tax_remittance', confidence: 'high_reference' })
    const accepted = await rpc(k.finance, 'bank/moneyOut/match', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      lineId: line?.id,
      kind: 'tax_remittance',
      recordId: line?.suggestion?.recordId,
      how: 'accepted',
    })
    expect(accepted.status).toBe(200)
    const payment = (await card(OCT, 'vat:NRS')).payments[0]
    expect(payment?.matched).toBe(true)
    const reverse = await rpc(k.finance, 'tax/reverse', {
      idempotencyKey: newId(),
      paymentId: payment?.id,
      reason: 'Paid to the wrong account',
    })
    expect(reverse.data.message).toBe('Unmatch it in Matching › Money out first.')
    const unfile = await rpc(k.finance, 'tax/unfile', {
      idempotencyKey: newId(),
      returnId,
      reason: 'Filed too early',
    })
    expect(unfile.data.data?.code).toBe('TAX_HAS_PAYMENTS')
  })

  it('reverses an unmatched payment with a reversing journal, then unfiles', async () => {
    const lagos = await card(OCT, 'consumption_tax:LA')
    expect(lagos.blockers).toEqual([])
    expect((await file(OCT, 'consumption_tax:LA')).status).toBe(200)
    const returnId = (await card(OCT, 'consumption_tax:LA')).filed?.returnId ?? ''
    const paid = await pay(returnId, '20000', { receiptNumber: 'LIRS-9' })
    expect((await card(OCT, 'consumption_tax:LA')).statusWords).toBe(
      'Filed · ₦20,000.00 of ₦50,000.00 paid',
    )
    const { lines } = await linesOf(paid.data.journalNumber)
    expect(lines).toEqual([
      ['2330', '20000.00', '0.00'],
      ['1110', '0.00', '20000.00'],
    ])
    const payment = (await card(OCT, 'consumption_tax:LA')).payments[0]
    const reverse = await rpc(k.finance, 'tax/reverse', {
      idempotencyKey: newId(),
      paymentId: payment?.id,
      reason: 'Wrong amount',
    })
    expect(reverse.status).toBe(200)
    expect((await card(OCT, 'consumption_tax:LA')).statusWords).toBe('Overdue')
    expect(await auditFor(t, k.orgId, 'tax_remittance.reversed', returnId)).toHaveLength(1)
    const unfile = await rpc(k.finance, 'tax/unfile', {
      idempotencyKey: newId(),
      returnId,
      reason: 'Filed too early',
    })
    expect(unfile.status).toBe(200)
    expect((await card(OCT, 'consumption_tax:LA')).filed).toBeNull()
    expect(await auditFor(t, k.orgId, 'tax_return.unfiled', returnId)).toHaveLength(1)
  })

  it('refuses a payment dated in a locked month, or before the return’s month', async () => {
    for (const m of ['2026-09', OCT]) {
      const lock = await rpc(k.finance, 'ledger/lockMonth', {
        entityId: k.hospitality.id,
        month: m,
      })
      expect(lock.status).toBe(200)
    }
    expect((await file(OCT, 'consumption_tax:LA')).status).toBe(200)
    const returnId = (await card(OCT, 'consumption_tax:LA')).filed?.returnId ?? ''
    expect((await pay(returnId, '1', { paidOn: '2026-10-31' })).data.data?.code).toBe(
      'MONTH_LOCKED',
    )
    const early = await pay(returnId, '1', { paidOn: '2026-09-30' })
    expect(early.data.data?.code).toBe('TAX_PAID_BEFORE_MONTH')
    expect(early.data.message).toBe("A payment for October 2026 can't be dated before 1 Oct 2026.")
  })

  it('keeps a company to members with every hotel, and other groups out', async () => {
    const folake = await month(OCT, k.viFinance)
    expect(folake.data.data?.code).toBe('COMPANY_ACCESS_REQUIRED')
    expect((await month(OCT, k.frontDesk)).status).toBe(403)
    await switchFeature(t.db, k.otherOrgId, { feature: 'finance', to: 'on', reason: 'Isolation' })
    const other = await rpc(k.other, 'tax/month', { entityId: k.hospitality.id, month: OCT })
    expect(other.data.data?.code).toBe('COMPANY_NOT_FOUND')
    const returnId = (await card(OCT, 'vat:NRS')).filed?.returnId
    const theirs = await rpc(k.other, 'tax/unfile', {
      idempotencyKey: newId(),
      returnId,
      reason: 'Not ours at all',
    })
    expect(theirs.status).toBe(404)
  })

  it('verifies a due-day rule with its source, audited', async () => {
    const vat = await card(OCT, 'vat:NRS')
    const done = await rpc(k.finance, 'tax/verifyDue', {
      ruleId: vat.due?.ruleId,
      source: 'Nigeria Tax Administration Act 2025, s. …',
    })
    expect(done.status).toBe(200)
    const after = await card(OCT, 'vat:NRS')
    expect(after.due).toMatchObject({ toVerify: false, template: false, words: 'Due 21 Nov' })
    expect(await auditFor(t, k.orgId, 'tax_due_rule.verified', after.due?.ruleId)).toHaveLength(1)
  })

  it('keeps filed figures and payments append-only in the database', async () => {
    const returnId = (await card(OCT, 'vat:NRS')).filed?.returnId ?? ''
    await expect(
      t.db.execute(sql`update tax_returns set to_pay = 1 where id = ${returnId}::uuid`),
    ).rejects.toThrow()
    await expect(
      t.db.execute(sql`delete from tax_remittances where return_id = ${returnId}::uuid`),
    ).rejects.toThrow()
    await expect(t.db.execute(sql`delete from tax_due_rule_templates`)).rejects.toThrow()
  })

  it('stores a receipt once: a replay or a reused key never overwrites the file', async () => {
    const returnId = (await card(OCT, 'consumption_tax:LA')).filed?.returnId ?? ''
    const key = newId()
    const receipt = { contentType: 'image/png', data: PNG }
    const first = await pay(returnId, '1000', { idempotencyKey: key, receipt })
    expect(first.status).toBe(200)
    const receipts = () => [...t.privateStorage.files.keys()].filter((f) => f.startsWith('tax-'))
    const [stored] = await t.db
      .select()
      .from(taxRemittances)
      .where(eq(taxRemittances.idempotencyKey, key))
    const before = receipts()
    const original = Buffer.from(t.privateStorage.files.get(stored?.receiptKey ?? '') ?? [])
    expect(stored?.receiptContentType).toBe('image/png')
    expect(original.subarray(1, 4).toString()).toBe('PNG')
    const again = await pay(returnId, '1000', { idempotencyKey: key, receipt })
    expect(again.data.journalNumber).toBe(first.data.journalNumber)
    const other = await pay(returnId, '1000', {
      idempotencyKey: key,
      receipt: { contentType: 'application/pdf', data: PDF },
    })
    expect(other.data.data?.code).toBe('IDEMPOTENCY_CONFLICT')
    expect(receipts()).toEqual(before)
    expect(Buffer.from(t.privateStorage.files.get(stored?.receiptKey ?? '') ?? [])).toEqual(
      original,
    )
  })

  it('audits filing and payments with the company’s hotel and latest business date', async () => {
    const lagos = await card(OCT, 'consumption_tax:LA')
    const hotels = [k.vi.id, k.ikeja.id]
    for (const action of ['tax_return.filed', 'tax_remittance.recorded']) {
      const events = await auditFor(t, k.orgId, action, lagos.filed?.returnId)
      expect(events.length).toBeGreaterThan(0)
      for (const event of events) {
        expect(hotels).toContain(event.propertyId)
        expect(event.businessDate).toBe('2026-11-25')
      }
    }
  })

  it('refuses filing a tax mapped to more than one account', async () => {
    const levy = await rpc<TaxSetup>(k.finance, 'taxes/create', {
      propertyId: k.ikeja.id,
      kind: 'state_tax',
      name: 'Ogun hotel levy',
      ratePercent: '1',
      categories: ['accommodation'],
      startsOn: '2026-11-26',
      source: 'Ogun State law, to verify',
      reason: 'Second Ogun tax',
    })
    expect(levy.status).toBe(200)
    await map('tax', levy.data.taxes.find((x) => x.name === 'Ogun hotel levy')?.id ?? '', '2020')
    const words =
      'Consumption tax · Ogun is mapped to more than one account (2020 Accrued expenses, 2330 Consumption tax payable). Map it to one account in Accounting › Account mapping first.'
    expect((await card(OCT, 'consumption_tax:OG')).blockers).toContain(words)
    const refused = await file(OCT, 'consumption_tax:OG')
    expect(refused.data).toMatchObject({ message: words, data: { code: 'TAX_MANY_ACCOUNTS' } })
  })

  it('verifies a WHT rule from the card with a real source, then files WHT', async () => {
    const nrs = await card(OCT, 'wht:NRS')
    const rule = nrs.whtToVerify[0]
    expect(rule?.words).toMatch(/^Verify the WHT rule for supply of goods/)
    const verify = (who: { cookie: string }, source: string) =>
      rpc(who, 'tax/verifyWht', { ruleId: rule?.ruleId, source })
    expect((await verify(k.gm, 'WHT Regulations 2024, reg. 3')).status).toBe(403)
    for (const placeholder of ['Vento default', 'WHT Regulations 2024 · To verify']) {
      expect((await verify(k.finance, placeholder)).data.data?.code).toBe('SOURCE_REQUIRED')
    }
    expect((await verify(k.finance, 'Withholding Regulations 2024, First Schedule')).status).toBe(
      200,
    )
    expect(await auditFor(t, k.orgId, 'wht_rule.verified', rule?.ruleId)).toHaveLength(1)
    const after = await card(OCT, 'wht:NRS')
    expect(after.whtToVerify).toEqual([])
    expect(after.blockers).toEqual([])
    expect((await file(OCT, 'wht:NRS')).status).toBe(200)
  })

  it('refuses filing and payments in a PIN session at a shared device', async () => {
    const registered = await t.call('/rpc/devices/register', {
      cookie: k.owner.cookie,
      body: { json: { name: 'FD-VI-09', kind: 'front_desk', propertyId: k.vi.id } },
    })
    const deviceCookie =
      registered.headers
        .getSetCookie()
        .find((c) => c.startsWith('vento_device='))
        ?.split(';')[0] ?? ''
    const signIn = await t.call('/api/auth/device/pin-sign-in', {
      cookie: deviceCookie,
      body: { memberId: k.finance.memberId, pin: PINS.kunle },
    })
    const session = signIn.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ')
    const atDesk = { cookie: `${session}; ${deviceCookie}` }
    const filed = await rpc(atDesk, 'tax/file', {
      idempotencyKey: newId(),
      entityId: k.hospitality.id,
      month: OCT,
      key: 'consumption_tax:OG',
      pin: PINS.kunle,
    })
    expect(filed.data.data?.code).toBe('PIN_SESSION_NOT_ALLOWED')
  })
})
