// Receive to city ledger through the real HTTP flow (spec: stage-1-city-ledger.md, "Receive to city
// ledger", "Tests"): only unmatched naira lines on a company's bank account, the company from the
// line's account, Undo for 8 seconds, Reverse with a reason as a match_undone exception, the import
// undo refused while a receipt holds a line, a match and a receipt racing for one line, and the
// suggestions. Zenith ••••4471 belongs to Kora Hospitality Ltd (Victoria Island and Ikeja GRA).
import {
  addDays,
  type ImportJobView,
  type MatchView,
  newId,
  type Page,
  type ReceiptView,
  type ReceivePreview,
  type StatementLineView,
} from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { auditFor, PINS } from '../approvals/testing.ts'
import { cityLedgerReceipts } from '../db/schema/city-ledger.ts'
import { statementLines } from '../db/schema/matching.ts'
import { setHotel } from '../finance/testing.ts'
import { openShift, take } from '../folios/testing.ts'
import { importFile, nextReference, statementCsv } from '../matching/testing.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import type { Person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { addOpeningBalanceInTx } from './opening.ts'
import {
  type Account,
  addAccount,
  checkOutWith,
  companyRow,
  corporateGuest,
  type KoraCityLedger,
  koraCityLedger,
  pinSession,
  prepare,
} from './testing.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('receive to city ledger', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraCityLedger
  let acme: Account
  let jobId: string
  let serial = 0

  beforeAll(async () => {
    k = await koraCityLedger(t)
    acme = await addAccount(t, k.orgId, { name: 'Halden Oil Services Ltd' })
    await openingFor(acme, '1720000', addDays(DAY, -44), 'VI/2610/0214')
    await openingFor(acme, '2160000', addDays(DAY, -23), 'VI/2611/0362')
    const [added] = await auditFor(t, k.orgId, 'city_ledger.opening_balance_added')
    expect(added?.after).toMatchObject({ legacyNumber: 'VI/2611/0362', amount: '2160000.00' })
  })

  async function openingFor(account: Account, amount: string, date: string, legacy: string) {
    const { loadAccess } = await import('../tenancy/access.ts')
    const access = await loadAccess(
      t.db,
      k.orgId,
      { id: k.finance.userId, name: 'Kunle Ade' },
      { allFeatures: true },
    )
    if (!access) throw new Error('no access')
    await t.db.transaction((tx) =>
      addOpeningBalanceInTx(tx, access, {
        entityId: k.hospitality.id,
        propertyId: k.vi.id,
        accountId: account.id,
        legacyNumber: legacy,
        issueDate: date,
        amount,
      }),
    )
  }

  // Imports bank lines on Zenith ••••4471 and returns them by narration.
  async function bankLines(rows: { narration: string; credit: string; date?: string }[]) {
    const tagged = rows.map((row) => ({ ...row, narration: `${row.narration} ${++serial}` }))
    const imported = await importFile(t, k.finance, {
      propertyId: k.vi.id,
      kind: 'bank_statement',
      bankAccountId: k.zenith.id,
      csv: statementCsv(tagged.map((row) => ({ date: row.date ?? DAY, ...row }))),
    })
    expect(imported.applied.status).toBe(200)
    jobId = (imported.applied.data as ImportJobView).id
    const listed = await lines()
    return tagged.map((row) => {
      const found = listed.data.items.find((line) => line.narration === row.narration)
      if (!found) throw new Error(`no line ${row.narration}`)
      return found
    })
  }
  const lines = (who: Person = k.finance) =>
    rpc<Page<StatementLineView>>(t, who.cookie, 'matching/lines/list', {
      propertyId: k.vi.id,
      pageSize: 100,
    })
  const receive = (who: Person, lineId: string, accountId = acme.id, key = newId()) =>
    rpc<ReceiptView>(t, who.cookie, 'cityLedger/receive', {
      idempotencyKey: key,
      lineId,
      accountId,
      propertyId: k.vi.id,
    })
  const reverse = (who: Person, receiptId: string, reason = 'Wrong company') =>
    rpc<{ ok: boolean }>(t, who.cookie, 'cityLedger/reverseReceipt', {
      idempotencyKey: newId(),
      receiptId,
      reason,
    })

  it('receives an unmatched naira line to the account, allocated oldest first by default', async () => {
    const [line] = await bankLines([{ narration: 'TRF FROM HALDEN OIL', credit: '2,000,000.00' }])
    const preview = await rpc<ReceivePreview>(t, k.finance.cookie, 'cityLedger/preview', {
      lineId: line?.id,
      accountId: acme.id,
    })
    expect(preview.data).toMatchObject({
      entityName: 'Kora Hospitality Ltd',
      owes: '3880000.00',
      after: '1880000.00',
      invoices: [
        {
          label: 'Opening balance 12 Oct 2026',
          open: '1720000.00',
          suggested: '1720000.00',
          current: '0.00',
          currentWht: null,
        },
        { label: 'Opening balance 2 Nov 2026', open: '2160000.00', suggested: '280000.00' },
      ],
    })
    const received = await receive(k.finance, line?.id as string)
    expect(received.status).toBe(200)
    expect(received.data).toMatchObject({
      accountId: acme.id,
      entityName: 'Kora Hospitality Ltd',
      amount: '2000000.00',
      balanceAfter: '1880000.00',
      unallocated: '0.00',
      undoSeconds: 8,
    })
    const [row] = await t.db
      .select()
      .from(cityLedgerReceipts)
      .where(eq(cityLedgerReceipts.id, received.data.id))
    expect(row).toMatchObject({
      entityId: k.hospitality.id,
      bankAccountId: k.zenith.id,
      receivedOn: DAY,
      propertyId: k.vi.id,
      businessDate: DAY,
      byName: 'Kunle Ade',
    })
    const [state] = await t.db
      .select({ status: statementLines.status })
      .from(statementLines)
      .where(eq(statementLines.id, line?.id as string))
    expect(state?.status).toBe('matched')
    const [event] = await auditFor(t, k.orgId, 'city_ledger.received', received.data.id)
    expect(event?.after).toMatchObject({
      amount: '2000000.00',
      bankAccount: 'Zenith ••••4471',
      appliedTo: [
        { label: 'Opening balance 12 Oct 2026', amount: '1720000.00' },
        { label: 'Opening balance 2 Nov 2026', amount: '280000.00' },
      ],
    })
    // Matched shows it as a city ledger row with no Unmatch.
    const matched = await rpc<Page<MatchView>>(t, k.finance.cookie, 'matching/matched/list', {
      propertyId: k.vi.id,
      pageSize: 100,
    })
    const shown = matched.data.items.find((m) => m.id === received.data.id)
    expect(shown).toMatchObject({
      kind: 'city_ledger',
      paymentId: null,
      canUnmatch: false,
      howWords: 'received by Kunle Ade',
      receipt: { accountId: acme.id, canReverse: true },
    })
    const unmatch = await rpc(t, k.finance.cookie, 'matching/unmatch', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      matchId: received.data.id,
      reason: 'Wrong guest',
    })
    expect(unmatch.status).toBe(404)
    // A replay returns the receipt; the line can't be received twice.
    const again = await receive(k.finance, line?.id as string, acme.id)
    expect(again.data.data).toMatchObject({ code: 'LINE_NOT_UNMATCHED', byName: 'Kunle Ade' })
    expect(again.data.message).toBe('This line was just matched by Kunle Ade.')
  })

  it('replays a receive with its key and never writes two receipts', async () => {
    const [line] = await bankLines([{ narration: 'HALDEN OIL PART PAY', credit: '1,000.00' }])
    const key = newId()
    const [a, b] = await Promise.all([
      receive(k.finance, line?.id as string, acme.id, key),
      receive(k.finance, line?.id as string, acme.id, key),
    ])
    expect(a.status).toBe(200)
    expect(b.data.id).toBe(a.data.id)
    const rows = await t.db
      .select()
      .from(cityLedgerReceipts)
      .where(eq(cityLedgerReceipts.statementLineId, line?.id as string))
    expect(rows).toHaveLength(1)
  })

  it('undoes within 8 seconds for the receiver only, then reverses with a reason as an exception', async () => {
    const [one, two] = await bankLines([
      { narration: 'HALDEN UNDO', credit: '5,000.00' },
      { narration: 'HALDEN REVERSE', credit: '6,000.00' },
    ])
    const first = await receive(k.finance, one?.id as string)
    const byOwner = await rpc(t, k.owner.cookie, 'cityLedger/undoReceipt', {
      idempotencyKey: newId(),
      receiptId: first.data.id,
    })
    expect(byOwner.data.data?.code).toBe('UNDO_EXPIRED')
    const undone = await rpc(t, k.finance.cookie, 'cityLedger/undoReceipt', {
      idempotencyKey: newId(),
      receiptId: first.data.id,
    })
    expect(undone.status).toBe(200)
    const [undoEvent] = await auditFor(t, k.orgId, 'city_ledger.receipt_undone', first.data.id)
    expect(undoEvent?.after).not.toHaveProperty('exception')
    const second = await receive(k.finance, two?.id as string)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(Date.now() + 20_000))
    const late = await rpc(t, k.finance.cookie, 'cityLedger/undoReceipt', {
      idempotencyKey: newId(),
      receiptId: second.data.id,
    })
    vi.useRealTimers()
    expect(late.data.data?.code).toBe('UNDO_EXPIRED')
    const reversed = await reverse(k.finance, second.data.id)
    expect(reversed.status).toBe(200)
    const [event] = await auditFor(t, k.orgId, 'city_ledger.receipt_reversed', second.data.id)
    expect(event?.reason).toBe('Wrong company')
    expect(event?.after).toMatchObject({
      exception: 'match_undone',
      kind: 'city_ledger_receipt',
      liveProperty: true,
      amount: '6000.00',
    })
    const twice = await reverse(k.owner, second.data.id)
    expect(twice.data.data?.code).toBe('RECEIPT_REVERSED')
    expect(twice.data.message).toMatch(/^This receipt was reversed by Kunle Ade at \d\d:\d\d\.$/)
    const listed = await lines()
    expect(listed.data.items.some((l) => l.id === one?.id)).toBe(true)
    expect(listed.data.items.some((l) => l.id === two?.id)).toBe(true)
    // The reversed line can be received again.
    expect((await receive(k.finance, two?.id as string)).status).toBe(200)
  })

  it('refuses to reverse a receipt whose line is in a signed bank month', async () => {
    const [line] = await bankLines([
      { narration: 'HALDEN OCTOBER', credit: '7,000.00', date: '2026-10-05' },
    ])
    const received = await receive(k.finance, line?.id as string)
    expect(received.status).toBe(200)
    // October signed off on Zenith (Stage 5 brick 7), written as sign off stores it; this group
    // has no chart yet, so its bank's ledger account is added first.
    await t.db.execute(sql`
      insert into ledger_accounts (id, organization_id, entity_id, number, name, type)
      select ${newId()}::uuid, ${k.orgId}::uuid, b.entity_id, '1110', 'Bank', 'asset'
      from bank_accounts b where b.id = ${k.zenith.id}::uuid`)
    await t.db.execute(sql`
      insert into bank_reconciliations (id, organization_id, entity_id, bank_account_id, month,
        ledger_account_id, closing_balance, ledger_balance, figures, signed_by_member_id,
        signed_by_name, idempotency_key)
      select ${newId()}::uuid, ${k.orgId}::uuid, b.entity_id, b.id, '2026-10', a.id, 0, 0,
        '{}'::jsonb, ${k.finance.memberId}::uuid, 'Kunle Ade', ${newId()}::uuid
      from bank_accounts b join ledger_accounts a on a.entity_id = b.entity_id
      where b.id = ${k.zenith.id}::uuid and a.number = '1110'`)
    const refused = await reverse(k.finance, received.data.id)
    expect(refused.data.data?.code).toBe('BANK_MONTH_SIGNED')
    expect(await auditFor(t, k.orgId, 'city_ledger.receipt_reversed', received.data.id)).toEqual([])
  })

  it('suggests the account on Bank lines from its number, an invoice number or its name, never by itself', async () => {
    const named = await addAccount(t, k.orgId, { name: 'Brightwater Capital Ltd' })
    const numbered = await addAccount(t, k.orgId)
    const tag = `CL-${String(numbered.number).padStart(4, '0')}`
    const [byNumber, byName, none] = await bankLines([
      { narration: `TRF ${tag} PAYMENT`, credit: '1,500.00' },
      { narration: 'BRIGHTWATER CAPITAL PYT', credit: '2,500.00' },
      { narration: 'NIP FRM UNKNOWN SENDER', credit: '3,500.00' },
    ])
    const listed = await lines()
    const of = (id?: string) => listed.data.items.find((l) => l.id === id)
    expect(of(byNumber?.id)).toMatchObject({
      canReceive: true,
      status: 'unmatched',
      cityLedger: { accountId: numbered.id, reason: 'account_number' },
    })
    expect(of(byName?.id)?.cityLedger).toMatchObject({ accountId: named.id, reason: 'name' })
    expect(of(none?.id)?.cityLedger).toBeNull()
    const suggested = await rpc<{ items: { accountId: string; reason: string }[] }>(
      t,
      k.finance.cookie,
      'cityLedger/suggestAccounts',
      { lineId: byName?.id },
    )
    expect(suggested.data.items).toEqual([expect.objectContaining({ accountId: named.id })])
    const receivable = await rpc<{ items: { id: string; suggested: boolean }[] }>(
      t,
      k.finance.cookie,
      'cityLedger/lines',
      { accountId: named.id },
    )
    expect(receivable.data.items[0]).toMatchObject({ id: byName?.id, suggested: true })
  })

  it('suggests by an issued invoice number of the line’s company', async () => {
    const billed = await addAccount(t, k.orgId, { name: 'Quartzline Ltd' })
    const arrival = addDays(DAY, 60)
    const g = await corporateGuest(t, k, billed, { arrival, nights: 1, room: 4 })
    await setHotel(t, k.vi.id, { businessDate: addDays(arrival, 1) })
    const prep = await prepare(t, k.frontDesk, g.stay.id)
    const done = await checkOutWith(t, k.frontDesk, g.stay.id, {
      folioId: companyRow(prep.data)?.id,
    })
    await setHotel(t, k.vi.id, { businessDate: DAY })
    const number = done.out.data.invoice?.number as string
    const [paid] = await bankLines([
      { narration: `PYT ${number.replace('-', '')} QL`, credit: '150,000.00' },
    ])
    const shown = (await lines()).data.items.find((l) => l.id === paid?.id)
    expect(shown?.cityLedger).toMatchObject({ accountId: billed.id, reason: 'invoice_number' })
  })

  it('allocates first to an open invoice the narration names, else oldest first (fix brief D44)', async () => {
    const account = await addAccount(t, k.orgId, { name: 'Basalt Energy Ltd' })
    await openingFor(account, '500000', addDays(DAY, -40), 'VI/2610/0777')
    const arrival = addDays(DAY, 70)
    const g = await corporateGuest(t, k, account, { arrival, nights: 1, room: 5 })
    await setHotel(t, k.vi.id, { businessDate: addDays(arrival, 1) })
    const prep = await prepare(t, k.frontDesk, g.stay.id)
    const done = await checkOutWith(t, k.frontDesk, g.stay.id, {
      folioId: companyRow(prep.data)?.id,
    })
    await setHotel(t, k.vi.id, { businessDate: DAY })
    const number = done.out.data.invoice?.number as string
    const total = done.out.data.invoice?.amount as string
    const [named, plain] = await bankLines([
      { narration: `BASALT ENERGY LTD PYT ${number}`, credit: '100,000.00' },
      { narration: 'BASALT ENERGY LTD PYT', credit: '100,000.00' },
    ])
    const preview = (lineId: string | undefined) =>
      rpc<ReceivePreview>(t, k.finance.cookie, 'cityLedger/preview', {
        lineId,
        accountId: account.id,
      })
    const byName = await preview(named?.id)
    expect(byName.data.invoices).toMatchObject([
      { label: expect.stringMatching(/^Opening balance/), suggested: '0.00', named: false },
      { label: number, open: total, suggested: '100000.00', named: true },
    ])
    const oldest = await preview(plain?.id)
    expect(oldest.data.invoices.map((i) => i.suggested)).toEqual(['100000.00', '0.00'])
    // Received without the panel's rows, the default follows the narration too.
    const received = await receive(k.finance, named?.id as string, account.id)
    expect(received.status).toBe(200)
    const [event] = await auditFor(t, k.orgId, 'city_ledger.received', received.data.id)
    expect(event?.after).toMatchObject({ appliedTo: [{ label: number, amount: '100000.00' }] })
  })

  it('never suggests an opening balance’s old number', async () => {
    const account = await addAccount(t, k.orgId, { name: 'Zircon Pipes Ltd' })
    await t.db.execute(sql`
      insert into city_ledger_invoices (organization_id, entity_id, account_id, kind, number_text,
        legacy_number, issue_date, due_date, terms_days, amount, by_member_id, by_name, business_date)
      values (${k.orgId}::uuid, ${k.hospitality.id}::uuid, ${account.id}::uuid, 'opening', 'KHL-777777',
        'KHL-777777', ${DAY}::date, ${DAY}::date, 30, 1000, ${k.finance.memberId}::uuid, 'Kunle Ade', ${DAY}::date)`)
    // An opening balance isn't an issued stay invoice: no suggestion from it.
    const [line] = await bankLines([{ narration: 'PYT KHL-777777 ZP', credit: '700.00' }])
    const listed = await lines()
    expect(listed.data.items.find((l) => l.id === line?.id)?.cityLedger).toBeNull()
  })

  it('refuses a foreign currency line', async () => {
    const usd = await rpc<{ id: string }>(t, k.finance.cookie, 'bankAccounts/create', {
      propertyId: k.vi.id,
      bankName: 'Zenith Bank',
      accountNumber: '5012349901',
      accountName: 'Kora Hospitality Ltd',
      currency: 'USD',
      guestTransfer: false,
      reason: 'Domiciliary account for dollar transfers',
    })
    expect(usd.status, JSON.stringify(usd.data)).toBe(200)
    const imported = await importFile(t, k.finance, {
      propertyId: k.vi.id,
      kind: 'bank_statement',
      bankAccountId: usd.data.id,
      csv: statementCsv([{ date: DAY, narration: 'HALDEN USD TRF', credit: '100.00' }]),
    })
    expect(imported.applied.status).toBe(200)
    const line = (await lines()).data.items.find((l) => l.narration === 'HALDEN USD TRF')
    expect(line).toMatchObject({ currency: 'USD', canReceive: false })
    const refused = await receive(k.finance, line?.id as string)
    expect(refused.data.data?.code).toBe('LINE_NOT_NAIRA')
    expect(refused.data.message).toBe('City ledger is in naira. Receive naira transfers only.')
  })

  it('needs every hotel of the company and a personal sign-in', async () => {
    const [line] = await bankLines([{ narration: 'HALDEN SCOPE', credit: '9,000.00' }])
    const folake = await receive(k.viFinance, line?.id as string)
    expect(folake.data.data?.code).toBe('COMPANY_ACCESS_REQUIRED')
    expect(folake.status).toBe(403)
    const shown = (await lines(k.viFinance)).data.items.find((l) => l.id === line?.id)
    expect(shown).toMatchObject({ canReceive: false, cityLedger: null })
    const owner = await pinSession(t, k, k.owner, PINS.owner)
    const atDesk = await receive(owner, line?.id as string)
    expect(atDesk.status).toBe(403)
    const desk = await receive(k.frontDesk, line?.id as string)
    expect(desk.status).toBe(403)
    expect(desk.data.message).toBe('Only a GM, finance or the owner can receive company payments.')
    const ph = await rpc(t, k.finance.cookie, 'cityLedger/receive', {
      idempotencyKey: newId(),
      lineId: line?.id,
      accountId: acme.id,
      propertyId: k.ph.id,
    })
    expect(ph.data.data?.code).toBe('PROPERTY_NOT_FOUND')
    // Another group: not found, whatever the ids.
    const theirs = await rpc(t, k.other.cookie, 'cityLedger/receive', {
      idempotencyKey: newId(),
      lineId: line?.id,
      accountId: k.theirs.id,
      propertyId: k.otherHotel.id,
    })
    expect(theirs.status).toBe(404)
    const theirReceipt = await rpc(t, k.other.cookie, 'cityLedger/reverseReceipt', {
      idempotencyKey: newId(),
      receiptId: newId(),
      reason: 'Not ours at all',
    })
    expect(theirReceipt.status).toBe(404)
  })

  it('refuses to undo an import while a receipt holds one of its lines', async () => {
    const [line] = await bankLines([{ narration: 'HALDEN IMPORT HOLD', credit: '4,000.00' }])
    const held = jobId
    const received = await receive(k.finance, line?.id as string)
    expect(received.status).toBe(200)
    const undo = await rpc<ImportJobView>(t, k.finance.cookie, 'imports/undo', {
      idempotencyKey: newId(),
      jobId: held,
      reason: 'Wrong file',
    })
    expect(undo.data.data?.code).toBe('IMPORT_UNDO_BLOCKED')
    expect(undo.data.message).toMatch(
      /received to Halden Oil Services Ltd's city ledger by Kunle Ade\. Reverse the receipt first\.$/,
    )
    await reverse(k.finance, received.data.id)
    const free = await rpc<ImportJobView>(t, k.finance.cookie, 'imports/undo', {
      idempotencyKey: newId(),
      jobId: held,
      reason: 'Wrong file',
    })
    expect(free.status).toBe(200)
  })

  it('lets a match or a receipt take a line, never both', async () => {
    await openShift(t, k, k.frontDesk)
    for (let round = 0; round < 5; round++) {
      const arrival = addDays(DAY, 40 + round)
      const booked = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
        roomTypeId: k.types.stq.id,
        ratePlanId: k.bar.id,
        arrival,
        departure: addDays(arrival, 1),
      })
      const reference = nextReference()
      const paid = await take(t, k.frontDesk, booked.stay.id, [
        { method: 'bank_transfer', amount: '13000', reference },
      ])
      expect(paid.status).toBe(200)
      // No reference on the line: the import leaves it for a person.
      const [line] = await bankLines([{ narration: 'NIP FRM SOMEONE', credit: '13,000.00' }])
      const [matched, received] = await Promise.all([
        rpc(t, k.finance.cookie, 'matching/match', {
          idempotencyKey: newId(),
          propertyId: k.vi.id,
          paymentId: paid.data.payments[0]?.id,
          lineIds: [line?.id],
          how: 'manual',
        }),
        receive(k.owner, line?.id as string),
      ])
      expect([matched.status, received.status].filter((s) => s === 200)).toHaveLength(1)
      const active = await t.db.execute<{ n: number }>(sql`
        select (select count(*) from payment_match_lines ml where ml.statement_line_id = ${line?.id}::uuid and ml.released_at is null)
          + (select count(*) from city_ledger_receipts r where r.statement_line_id = ${line?.id}::uuid and r.reversed_at is null) as n`)
      expect(Number(active.rows[0]?.n)).toBe(1)
    }
  })
})
