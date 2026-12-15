// Stage 5 brick 7 (docs/specs/stage-5-bank-reconciliation.md, "Tests"): debits imported with the
// statement's closing balance; money out suggested, accepted, matched and unmatched; one record one
// line; bank charges posted and reversed with balanced journals; the card fee on a terminal
// settlement; October's figures and difference; sign off refused (difference, lines waiting, earlier
// month, PIN) and then signed and locked; key replays; unexplained money out; scoping and isolation.
// Kora Hospitality Ltd's Zenith account (1110), hotels on 25 Nov 2026, Kunle in finance.
import {
  type BillDetail,
  type DebitLineView,
  newId,
  type Page,
  type ReconciliationView,
  type ReportView,
} from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { ledgerAccounts, ledgerJournalLines, ledgerJournals } from '../db/schema/ledger.ts'
import { switchFeature } from '../features/switches.ts'
import { companyById } from '../ledger/context.ts'
import { PINS, post } from '../ledger/testing.ts'
import { importFile, reportCsv, statementCsv } from '../matching/testing.ts'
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
import { agedDebits } from './aged.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('bank reconciliation', { timeout: 240_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: KoraPayables
  let payment: { id: string }
  let topUp: { id: string }

  const rpc = <T>(who: { cookie: string }, path: string, input: Record<string, unknown>) =>
    t.rpc<T & Coded>(who.cookie, path, input)
  const statement = (rows: Parameters<typeof statementCsv>[0], skipProblems = false) =>
    importFile(t, k.finance, {
      propertyId: k.vi.id,
      kind: 'bank_statement',
      bankAccountId: k.bankId,
      csv: statementCsv(rows),
      skipProblems,
    })
  const moneyOut = (state: 'waiting' | 'done' = 'waiting') =>
    rpc<Page<DebitLineView>>(k.finance, 'bank/moneyOut/list', {
      propertyId: k.vi.id,
      state,
      pageSize: 100,
    })
  const lineNamed = async (narration: string, state: 'waiting' | 'done' = 'waiting') => {
    const found = (await moneyOut(state)).data.items.find((l) => l.narration === narration)
    if (!found) throw new Error(`no line ${narration}`)
    return found
  }
  const reconciliation = (month: string, who = k.finance) =>
    rpc<ReconciliationView>(who, 'bank/reconciliation', { bankAccountId: k.bankId, month })
  const signOff = (month: string, pin: string = PINS.kunle, key = newId()) =>
    rpc<ReconciliationView>(k.finance, 'bank/signOff', {
      bankAccountId: k.bankId,
      month,
      pin,
      idempotencyKey: key,
    })
  const charge = (lineId: string, key = newId()) =>
    rpc<{ journalNumber: string }>(k.finance, 'bank/moneyOut/charge', {
      idempotencyKey: key,
      propertyId: k.vi.id,
      lineId,
      accountId: k.accounts.byNumber('6130').id,
      hotelId: k.vi.id,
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

  beforeAll(async () => {
    k = await koraPayables(t)
    // The bank's balance before October, in the ledger.
    await post(t, k, k.hospitality.id, '2026-09-30', 'Zenith opening', [
      { account: '1110', debit: '1000000' },
      { account: '3010', credit: '1000000' },
    ])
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
      billInput(k, bariga.id, 'INV-2041', [{ account: '5110', amount: '425000' }], {
        billDate: '2026-10-10',
      }),
    )
    bill = (await approveBill(t, k.finance, bill)).data
    const paid = await rpc<BillDetail>(k.finance, 'bills/pay', {
      billId: bill.id,
      source: 'bank',
      bankAccountId: k.bankId,
      paidOn: '2026-10-20',
      amount: '425000',
      reference: 'ZEN/TRF/88213',
      idempotencyKey: newId(),
    })
    expect(paid.data.payments[0]?.net).toBe('416500.00')
    payment = { id: paid.data.payments[0]?.id ?? '' }
    // A second payment on 30 Oct that reaches the bank in November: money out not yet on October's
    // statement.
    let late = await enterBill(
      t,
      k.finance,
      billInput(k, bariga.id, 'INV-2042', [{ account: '5110', amount: '20000' }], {
        billDate: '2026-10-28',
      }),
    )
    late = (await approveBill(t, k.finance, late)).data
    const paidLate = await rpc<BillDetail>(k.finance, 'bills/pay', {
      billId: late.id,
      source: 'bank',
      bankAccountId: k.bankId,
      paidOn: '2026-10-30',
      amount: '20000',
      reference: 'ZEN/TRF/88250',
      idempotencyKey: newId(),
    })
    expect(paidLate.data.payments[0]?.net).toBe('19600.00')
    await rpc(k.finance, 'pettyCash/setUp', {
      propertyId: k.vi.id,
      accountId: k.accounts.byNumber('1020').id,
      float: '100000',
    })
    await rpc(k.finance, 'pettyCash/topUp', {
      propertyId: k.vi.id,
      bankAccountId: k.bankId,
      amount: '100000',
      date: '2026-10-15',
      reference: 'ZEN/TRF/88190',
      idempotencyKey: newId(),
    })
    const [entry] = (
      await t.db.execute<{ id: string }>(
        sql`select id from petty_cash_entries where kind = 'top_up' and reference = 'ZEN/TRF/88190' and organization_id = ${k.orgId}::uuid`,
      )
    ).rows
    topUp = { id: entry?.id ?? '' }
  })

  it('imports debits as money out with the closing balance; credits as before', async () => {
    const imported = await statement([
      {
        date: '2026-10-15',
        narration: 'TRF PETTY CASH VI',
        reference: 'ZEN/TRF/88190',
        debit: '100,000.00',
        balance: '900,000.00',
      },
      {
        date: '2026-10-21',
        narration: 'TRF BARIGA FRESH FISH',
        reference: 'ZEN/TRF/88213',
        debit: '416,500.00',
        balance: '483,500.00',
      },
      { date: '2026-10-31', narration: 'SMS ALERT CHARGES', debit: '52.50', balance: '483,447.50' },
      { date: '2026-10-31', narration: 'STAMP DUTY', debit: '50.00', balance: '483,397.50' },
    ])
    expect(imported.previewed.data.counts).toMatchObject({ credits: 0, moneyOut: 4 })
    expect(imported.applied.data.result).toMatchObject({ imported: 4, moneyOut: 4 })
    const view = await reconciliation('2026-10')
    expect(view.data.figures?.closing).toMatchObject({
      balance: '483397.50',
      date: '2026-10-31',
      source: 'import',
    })
    // Every record waits, every line waits: the difference is the lines not yet in Vento.
    expect(view.data.figures).toMatchObject({
      ledgerBalance: '463900.00',
      moneyOut: { total: '536100.00' },
      notInVento: { total: '-516602.50' },
      difference: '-516602.50',
    })
    expect(view.data.can.signOff).toBe(false)
    // The same file again: refused by fingerprint.
    const again = await statement([
      { date: '2026-10-31', narration: 'STAMP DUTY', debit: '50.00', balance: '483,397.50' },
    ])
    expect(again.previewed.data.counts).toMatchObject({ moneyOut: 0, duplicates: 1 })
  })

  it('suggests the top-up and the bill payment by reference, and accepts', async () => {
    const pettyLine = await lineNamed('TRF PETTY CASH VI')
    expect(pettyLine.suggestion).toMatchObject({
      kind: 'top_up',
      recordId: topUp.id,
      confidence: 'high_reference',
      canAccept: true,
    })
    const barigaLine = await lineNamed('TRF BARIGA FRESH FISH')
    expect(barigaLine.suggestion).toMatchObject({ kind: 'bill_payment', recordId: payment.id })
    const key = newId()
    const accept = () =>
      rpc(k.finance, 'bank/moneyOut/match', {
        idempotencyKey: key,
        propertyId: k.vi.id,
        lineId: pettyLine.id,
        kind: 'top_up',
        recordId: topUp.id,
        how: 'accepted',
      })
    expect((await accept()).status).toBe(200)
    // The same key again: the same answer, nothing new.
    expect((await accept()).status).toBe(200)
    expect(await auditFor(t, k.orgId, 'bank_line.matched', pettyLine.id)).toHaveLength(1)
  })

  it('one record matches one line; amounts must agree; unmatch needs a reason', async () => {
    const barigaLine = await lineNamed('TRF BARIGA FRESH FISH')
    const sms = await lineNamed('SMS ALERT CHARGES')
    const differ = await rpc(k.finance, 'bank/moneyOut/match', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      lineId: sms.id,
      kind: 'bill_payment',
      recordId: payment.id,
      how: 'manual',
    })
    expect(differ.data.data?.code).toBe('BANK_AMOUNTS_DIFFER')
    const matched = await rpc(k.finance, 'bank/moneyOut/match', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      lineId: barigaLine.id,
      kind: 'bill_payment',
      recordId: payment.id,
      how: 'manual',
    })
    expect(matched.status).toBe(200)
    const pettyDone = await lineNamed('TRF PETTY CASH VI', 'done')
    const taken = await rpc(k.finance, 'bank/moneyOut/match', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      lineId: sms.id,
      kind: 'top_up',
      recordId: topUp.id,
      how: 'manual',
    })
    expect(taken.data.data?.code).toBe('BANK_RECORD_TAKEN')
    // A matched bill payment can't be reversed until it is unmatched.
    const reverse = await rpc(k.finance, 'bills/reversePayment', {
      paymentId: payment.id,
      reason: 'Bounced',
      idempotencyKey: newId(),
    })
    expect(reverse.data.data?.code).toBe('PAYMENT_ON_STATEMENT')
    const linkId = pettyDone.link?.id ?? ''
    const bare = await rpc(k.finance, 'bank/moneyOut/undo', {
      idempotencyKey: newId(),
      linkId,
      reason: '',
    })
    expect(bare.status).toBe(400)
    const undone = await rpc(k.finance, 'bank/moneyOut/undo', {
      idempotencyKey: newId(),
      linkId,
      reason: 'Wrong line',
    })
    expect(undone.status).toBe(200)
    const [event] = await auditFor(t, k.orgId, 'bank_line.unmatched', pettyDone.id)
    expect(event?.reason).toBe('Wrong line')
    const back = await lineNamed('TRF PETTY CASH VI')
    expect(back.suggestion?.recordId).toBe(topUp.id)
    await rpc(k.finance, 'bank/moneyOut/match', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      lineId: back.id,
      kind: 'top_up',
      recordId: topUp.id,
      how: 'accepted',
    })
  })

  it('posts bank charges dated the line, Dr 6130 Cr 1110, and reverses one with a reason', async () => {
    const sms = await lineNamed('SMS ALERT CHARGES')
    const key = newId()
    const posted = await charge(sms.id, key)
    expect(posted.status).toBe(200)
    expect((await charge(sms.id, key)).data.journalNumber).toBe(posted.data.journalNumber)
    const { journal, lines } = await linesOf(posted.data.journalNumber)
    expect(journal).toMatchObject({ source: 'bank_charge', date: '2026-10-31' })
    expect(lines).toEqual([
      ['6130', '52.50', '0.00'],
      ['1110', '0.00', '52.50'],
    ])
    // The owner can read what the bank took: the line's date, amount and narration.
    const [postedEvent] = await auditFor(t, k.orgId, 'bank_charge.posted', sms.id)
    expect(postedEvent?.after).toMatchObject({
      date: '2026-10-31',
      amount: '52.50',
      narration: 'SMS ALERT CHARGES',
      expenseAccount: expect.stringContaining('6130'),
    })
    const stamp = await lineNamed('STAMP DUTY')
    const first = await charge(stamp.id)
    const done = await lineNamed('STAMP DUTY', 'done')
    expect(done.link).toMatchObject({
      kind: 'bank_charge',
      journalNumber: first.data.journalNumber,
    })
    const reversed = await rpc(k.finance, 'bank/moneyOut/undo', {
      idempotencyKey: newId(),
      linkId: done.link?.id ?? '',
      reason: 'Wrong hotel',
    })
    expect(reversed.status).toBe(200)
    const [event] = await auditFor(t, k.orgId, 'bank_charge.reversed', stamp.id)
    const reversal = (event?.after as { reversal: string } | undefined)?.reversal ?? ''
    const back = await linesOf(reversal)
    expect(back.journal).toMatchObject({ source: 'reversal', date: '2026-10-31' })
    expect(back.lines).toEqual([
      ['6130', '0.00', '50.00'],
      ['1110', '50.00', '0.00'],
    ])
    expect((await charge(stamp.id)).status).toBe(200)
    expect(await auditFor(t, k.orgId, 'bank_charge.posted')).toHaveLength(3)
  })

  it('reconciles October to ₦0.00 with a payment in transit; refuses sign off before an earlier month, with a wrong PIN', async () => {
    const view = await reconciliation('2026-10')
    // Closing ₦483,397.50 − ₦19,600.00 not yet at the bank − ledger ₦463,797.50 = ₦0.00.
    expect(view.data.figures).toMatchObject({
      closing: { balance: '483397.50' },
      ledgerBalance: '463797.50',
      moneyIn: { total: '0.00', items: [] },
      moneyOut: {
        total: '19600.00',
        items: [{ kind: 'bill_payment', date: '2026-10-30', amount: '19600.00' }],
      },
      notInVento: { items: [] },
      difference: '0.00',
    })
    expect(view.data.blockers).toEqual([])
    expect(view.data.can.signOff).toBe(true)
    // November has a line, an unexplained one, and October isn't signed.
    await statement([
      {
        date: '2026-11-02',
        narration: 'POS PURCHASE IKEJA',
        debit: '25,000.00',
        balance: '458,397.50',
      },
    ])
    const november = await reconciliation('2026-11')
    expect(november.data.blockers).toContain('Sign off October first.')
    expect(november.data.blockers).toContain(
      '1 statement line isn’t in Vento yet. Match it or post it as a bank charge.',
    )
    expect((await signOff('2026-11')).data.data?.code).toBe('BANK_EARLIER_MONTH')
    expect((await signOff('2026-10', '0000')).data.data?.code).toBe('WRONG_PIN')
    const key = newId()
    const signed = await signOff('2026-10', PINS.kunle, key)
    expect(signed.status).toBe(200)
    expect(signed.data.signed?.byName).toBe('Kunle Ade')
    expect((await signOff('2026-10', PINS.kunle, key)).status).toBe(200)
    expect((await signOff('2026-10')).data.data?.code).toBe('BANK_ALREADY_SIGNED')
    const [event] = await auditFor(t, k.orgId, 'bank_reconciliation.signed', k.bankId)
    expect(event?.after).toMatchObject({
      month: '2026-10',
      difference: '0.00',
      closing: '483397.50',
    })
    // The same key for another month is a different request.
    expect((await signOff('2026-11', PINS.kunle, key)).data.data?.code).toBe('IDEMPOTENCY_CONFLICT')
  })

  it('locks a signed month: no unmatch, no reversal, no new lines dated in it', async () => {
    const done = await lineNamed('STAMP DUTY', 'done')
    expect(done.link?.canUndo).toBe(false)
    const refused = await rpc(k.finance, 'bank/moneyOut/undo', {
      idempotencyKey: newId(),
      linkId: done.link?.id,
      reason: 'Try again',
    })
    expect(refused.data.data?.code).toBe('BANK_MONTH_SIGNED')
    const late = await statement([
      { date: '2026-10-30', narration: 'LATE CHARGE', debit: '10.00', balance: '1.00' },
    ])
    expect(late.previewed.data.errors[0]?.message).toContain('signed off')
    // The signed figures stay as they were.
    const view = await reconciliation('2026-10')
    expect(view.data.signed?.byName).toBe('Kunle Ade')
    expect(view.data.can).toEqual({ setClosing: false, signOff: false })
  })

  it('types a closing balance; November is not over; unexplained money out ages', async () => {
    const typed = await rpc<ReconciliationView>(k.finance, 'bank/setClosing', {
      idempotencyKey: newId(),
      bankAccountId: k.bankId,
      month: '2026-11',
      balance: '458397.50',
    })
    expect(typed.data.figures?.closing).toMatchObject({ balance: '458397.50', source: 'typed' })
    expect(await auditFor(t, k.orgId, 'bank_statement.closing_set', k.bankId)).toHaveLength(1)
    expect(typed.data.blockers).toContain("November isn't over yet. Sign it off from 1 Dec 2026.")
    expect(typed.data.figures?.difference).toBe('-25000.00')
    const company = await companyById(t.db, k.orgId, k.hospitality.id)
    if (!company) throw new Error('no company')
    const aged = await agedDebits(t.db, k.orgId, company, '2026-11-25')
    expect(aged).toHaveLength(1)
    expect(aged[0]).toMatchObject({ side: 'debit', amount: '25000.00', days: 23 })
    expect(await agedDebits(t.db, k.orgId, company, '2026-11-04')).toHaveLength(0)
  })

  it('posts a terminal settlement with its card fee: Dr bank, Dr card fees, Cr clearing', async () => {
    const terminal = await rpc<{ id: string; terminalId: string }>(
      k.finance,
      'posTerminals/create',
      {
        propertyId: k.vi.id,
        provider: 'Moniepoint',
        name: 'Desk 1',
        terminalId: '2MPT7781',
        bankAccountId: k.bankId,
      },
    )
    expect(terminal.status).toBe(200)
    await importFile(t, k.finance, {
      propertyId: k.vi.id,
      kind: 'terminal_report',
      provider: 'Moniepoint',
      csv: reportCsv([
        {
          at: '2026-11-20T09:48',
          terminalId: '2MPT7781',
          rrn: '412000077810',
          amount: '50,000.00',
          fee: '500',
          settled: '49,500.00',
        },
      ]),
    })
    const settled = await statement([
      {
        date: '2026-11-21',
        narration: 'MONIEPOINT SETTLEMENT 2MPT7781',
        credit: '49,500.00',
        balance: '507,897.50',
      },
    ])
    expect(settled.applied.data.result).toMatchObject({ settlements: 1 })
    const [row] = (
      await t.db.execute<{ number: string }>(
        sql`select j.number from ledger_journals j where j.source = 'card_settlement' and j.organization_id = ${k.orgId}::uuid`,
      )
    ).rows
    const { journal, lines } = await linesOf(row?.number ?? '')
    expect(journal?.date).toBe('2026-11-21')
    expect(lines.slice(0, 2)).toEqual([
      ['1110', '49500.00', '0.00'],
      ['6130', '500.00', '0.00'],
    ])
    expect(lines[2]?.[2]).toBe('50000.00')
  })

  it('reports the signed month on A4, and keeps the account to its company and group', async () => {
    const report = await rpc<ReportView>(k.finance, 'reports/get', {
      report: 'bank_reconciliation',
      propertyId: k.vi.id,
      date: '2026-10-15',
      bankAccountId: k.bankId,
    })
    expect(report.status).toBe(200)
    expect(report.data.figures.map((f) => f.label)).toEqual([
      'Statement closing balance',
      'Ledger balance',
      'Difference',
    ])
    expect(report.data.figures[2]?.context).toContain('Signed by Kunle Ade')
    // Folake works at Victoria Island only: not every hotel of Kora Hospitality Ltd.
    const accounts = await rpc<{ items: unknown[] }>(k.viFinance, 'bank/accounts', {})
    expect(accounts.data.items).toHaveLength(0)
    expect((await reconciliation('2026-10', k.viFinance)).data.data?.code).toBe(
      'COMPANY_ACCESS_REQUIRED',
    )
    // The GM has no bank.reconcile; another group gets "not found".
    expect((await reconciliation('2026-10', k.gm)).status).toBe(403)
    await switchFeature(t.db, k.otherOrgId, { feature: 'finance', to: 'on', reason: 'Isolation' })
    expect((await reconciliation('2026-10', k.other)).data.data?.code).toBe(
      'BANK_ACCOUNT_NOT_FOUND',
    )
  })
})
