// Allocation, WHT and credit notes through the real HTTP flow (spec:
// docs/specs/stage-5-allocation-credit-notes.md, "Tests"): allocation limits under the account lock,
// Unallocated, Change allocation with a reason, Undo and Reverse releasing allocations and WHT, WHT
// Awaited then its certificate, the day journal's WHT and credit note rows, and credit notes: lines
// in proportion, limit, opening balances refused, self-approval refused, numbering gapless, the
// snapshot frozen, the exception written, a void releasing what was on the invoice, and another
// group kept out. The migration's freeze is checked against the Stage 1 read-time rule.
import { readFileSync } from 'node:fs'
import {
  addDays,
  applyOldestFirst,
  type CreditNotePreview,
  type CreditNoteRow,
  dec,
  type ImportJobView,
  type InvoiceRow,
  newId,
  type Page,
  type ReceiptRow,
  type ReceiptView,
  type ReceivePreview,
  type StatementLineView,
  toAmount,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor, PINS } from '../approvals/testing.ts'
import { approvals } from '../db/schema/approvals.ts'
import {
  cityLedgerAllocations,
  cityLedgerInvoices,
  cityLedgerReceipts,
  cityLedgerWht,
  creditNotes,
} from '../db/schema/city-ledger.ts'
import { setHotel } from '../finance/testing.ts'
import { creditNoteRows, whtRows } from '../ledger/day-rows.ts'
import { importFile, statementCsv } from '../matching/testing.ts'
import { rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { limitTo, type Person } from '../tenancy/testing.ts'
import { createTestApp, PASSWORD } from '../test/harness.ts'
import { loadLedgers, orderOf } from './balances.ts'
import { voidInvoice } from './invoices.ts'
import { addOpeningBalanceInTx } from './opening.ts'
import {
  type Account,
  addAccount,
  checkOutWith,
  companyRow,
  corporateGuest,
  type KoraCityLedger,
  koraCityLedger,
  prepare,
} from './testing.ts'

const url = process.env.TEST_DATABASE_URL
const KUNLE_PIN = '2671'

describe.skipIf(!url)('allocation, WHT and credit notes', { timeout: 180_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraCityLedger
  let serial = 0
  let day = DAY

  beforeAll(async () => {
    k = await koraCityLedger(t)
    const set = await t.rpc(k.finance.cookie, 'pins/set', { pin: KUNLE_PIN, password: PASSWORD })
    if (set.status !== 200) throw new Error(`pin failed: ${set.data.message}`)
  })

  async function accessOf(memberId: string) {
    const { loadAccess } = await import('../tenancy/access.ts')
    const [row] = (
      await t.db.execute<{ user_id: string; name: string }>(
        sql`select m.user_id, u.name from members m join users u on u.id = m.user_id where m.id = ${memberId}::uuid`,
      )
    ).rows
    const access = await loadAccess(
      t.db,
      k.orgId,
      { id: row?.user_id ?? '', name: row?.name ?? '' },
      { allFeatures: true },
    )
    if (!access) throw new Error('no access')
    return access
  }

  async function opening(account: Account, amount: string, date: string, legacy: string) {
    const access = await accessOf(k.finance.memberId)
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

  // A guest at Victoria Island billed to the account for 2 nights (₦300,000.00), checked out to the
  // city ledger: a stay invoice. Every guest gets a fresh business date.
  async function stayInvoice(account: Account, room = 0) {
    day = addDays(day, 4)
    const g = await corporateGuest(t, k, account, { arrival: day, nights: 2, room })
    await setHotel(t, g.hotelId, { businessDate: addDays(day, 2) })
    const prep = await prepare(t, k.frontDesk, g.stay.id)
    const done = await checkOutWith(t, k.frontDesk, g.stay.id, {
      folioId: companyRow(prep.data)?.id,
    })
    if (done.out.status !== 200) throw new Error(`check-out failed: ${done.out.data.message}`)
    const [invoice] = await t.db
      .select()
      .from(cityLedgerInvoices)
      .where(and(eq(cityLedgerInvoices.accountId, account.id), eq(cityLedgerInvoices.kind, 'stay')))
      .orderBy(sql`${cityLedgerInvoices.createdAt} desc`)
      .limit(1)
    if (!invoice) throw new Error('no invoice')
    return { ...g, invoice }
  }

  async function bankLine(narration: string, credit: string) {
    const tagged = `${narration} ${++serial}`
    const imported = await importFile(t, k.finance, {
      propertyId: k.vi.id,
      kind: 'bank_statement',
      bankAccountId: k.zenith.id,
      csv: statementCsv([{ date: DAY, narration: tagged, credit }]),
    })
    expect((imported.applied.data as ImportJobView).id).toBeTruthy()
    const listed = await rpc<Page<StatementLineView>>(t, k.finance.cookie, 'matching/lines/list', {
      propertyId: k.vi.id,
      pageSize: 100,
    })
    const line = listed.data.items.find((l) => l.narration === tagged)
    if (!line) throw new Error(`no line ${tagged}`)
    return line
  }

  type Row = { invoiceId: string; amount: string; wht?: unknown }
  const receive = (who: Person, lineId: string, accountId: string, allocations?: Row[]) =>
    rpc<ReceiptView>(t, who.cookie, 'cityLedger/receive', {
      idempotencyKey: newId(),
      lineId,
      accountId,
      propertyId: k.vi.id,
      ...(allocations ? { allocations } : {}),
    })
  const allocate = (who: Person, receiptId: string, allocations: Row[], reason?: string) =>
    rpc<{ ok: boolean }>(t, who.cookie, 'cityLedger/allocate', {
      idempotencyKey: newId(),
      receiptId,
      allocations,
      ...(reason ? { reason } : {}),
    })
  const invoices = async (accountId: string) =>
    (
      await rpc<Page<InvoiceRow>>(t, k.finance.cookie, 'corporate/invoices', {
        accountId,
        pageSize: 50,
      })
    ).data.items
  const receipts = async (accountId: string) =>
    (
      await rpc<Page<ReceiptRow>>(t, k.finance.cookie, 'corporate/receipts', {
        accountId,
        pageSize: 50,
      })
    ).data.items
  async function balanceOf(accountId: string) {
    const ledgers = await loadLedgers(t.db, k.orgId, [accountId])
    return ledgers.get(accountId)?.get(k.hospitality.id)?.allocation
  }

  describe('allocation', () => {
    let acme: Account
    let stay: Awaited<ReturnType<typeof stayInvoice>>
    let openingId: string
    let receiptId: string

    beforeAll(async () => {
      acme = await addAccount(t, k.orgId, { name: 'Acme Energy Ltd' })
      await opening(acme, '1720000', addDays(DAY, -44), 'VI/2610/0214')
      stay = await stayInvoice(acme)
      const [row] = await t.db
        .select({ id: cityLedgerInvoices.id })
        .from(cityLedgerInvoices)
        .where(
          and(eq(cityLedgerInvoices.accountId, acme.id), eq(cityLedgerInvoices.kind, 'opening')),
        )
      openingId = row?.id as string
    })

    it('suggests oldest first, then receives to the invoices named, the rest Unallocated', async () => {
      const line = await bankLine('ACME ENERGY KHL', '1,900,000.00')
      const preview = await rpc<ReceivePreview>(t, k.finance.cookie, 'cityLedger/preview', {
        lineId: line.id,
        accountId: acme.id,
      })
      expect(preview.data.owes).toBe('2020000.00')
      expect(preview.data.invoices.map((i) => [i.label, i.open, i.suggested])).toEqual([
        ['Opening balance 12 Oct 2026', '1720000.00', '1720000.00'],
        [stay.invoice.numberText, '300000.00', '180000.00'],
      ])
      // More than is left on an invoice, then more than the receipt, are refused.
      const over = await receive(k.finance, line.id, acme.id, [
        { invoiceId: stay.invoice.id, amount: '300000.01' },
      ])
      expect(over.data.data?.code).toBe('ALLOCATION_OVER')
      expect(over.data.message).toBe(
        `That's more than ₦300,000.00 left on ${stay.invoice.numberText}.`,
      )
      const tooMuch = await receive(k.finance, line.id, acme.id, [
        { invoiceId: stay.invoice.id, amount: '300000.00' },
        { invoiceId: openingId, amount: '1700000.00' },
      ])
      expect(tooMuch.data.data?.code).toBe('ALLOCATION_OVER')
      expect(await receipts(acme.id)).toHaveLength(0)
      const received = await receive(k.finance, line.id, acme.id, [
        { invoiceId: stay.invoice.id, amount: '300000.00' },
        { invoiceId: openingId, amount: '1500000.00' },
      ])
      expect(received.status).toBe(200)
      receiptId = received.data.id
      expect(received.data).toMatchObject({ balanceAfter: '120000.00', unallocated: '100000.00' })
      const rows = await invoices(acme.id)
      expect(rows.find((r) => r.id === stay.invoice.id)).toMatchObject({
        open: '0.00',
        status: 'paid',
      })
      expect(rows.find((r) => r.id === openingId)?.open).toBe('220000.00')
      const [listed] = await receipts(acme.id)
      expect(listed).toMatchObject({ unallocated: '100000.00', canAllocate: true })
      const state = await balanceOf(acme.id)
      expect(state).toMatchObject({ balance: '120000.00', credit: '100000.00' })
      const [event] = await auditFor(t, k.orgId, 'city_ledger.allocated', receiptId)
      expect(event?.after).toMatchObject({
        unallocated: '100000.00',
        words: 'Allocated ₦1,800,000.00 · Unallocated ₦100,000.00',
      })
    })

    it('allocates what is left without a reason, and changes an allocation only with one', async () => {
      const panel = await rpc<{ unallocated: string; changing: boolean }>(
        t,
        k.finance.cookie,
        'cityLedger/allocation',
        { receiptId },
      )
      expect(panel.data).toMatchObject({ unallocated: '100000.00', changing: true })
      const rest = await allocate(k.finance, receiptId, [
        { invoiceId: stay.invoice.id, amount: '300000.00' },
        { invoiceId: openingId, amount: '1600000.00' },
      ])
      expect(rest.status).toBe(200)
      expect((await balanceOf(acme.id))?.credit).toBe('0.00')
      const change = [
        { invoiceId: stay.invoice.id, amount: '200000.00' },
        { invoiceId: openingId, amount: '1700000.00' },
      ]
      const noReason = await allocate(k.finance, receiptId, change)
      expect(noReason.data.data?.code).toBe('ALLOCATION_REASON_REQUIRED')
      const changed = await allocate(k.finance, receiptId, change, 'Remittance names VI/2610/0214')
      expect(changed.status).toBe(200)
      const rows = await invoices(acme.id)
      expect(rows.find((r) => r.id === stay.invoice.id)?.open).toBe('100000.00')
      expect(rows.find((r) => r.id === openingId)?.open).toBe('20000.00')
      const released = await t.db
        .select()
        .from(cityLedgerAllocations)
        .where(eq(cityLedgerAllocations.receiptId, receiptId))
      // Append-only: the stay invoice's ₦300,000.00 row released with the reason, a new one written.
      expect(released.filter((r) => r.releasedAt).map((r) => r.releaseReason)).toEqual([
        'Remittance names VI/2610/0214',
      ])
      expect((await balanceOf(acme.id))?.balance).toBe('120000.00')
      const events = await auditFor(t, k.orgId, 'city_ledger.allocated', receiptId)
      expect(events.map((e) => e.reason)).toContain('Remittance names VI/2610/0214')
    })

    it('releases the allocations with the receipt when it is reversed', async () => {
      const reversed = await rpc(t, k.finance.cookie, 'cityLedger/reverseReceipt', {
        idempotencyKey: newId(),
        receiptId,
        reason: 'Wrong company',
      })
      expect(reversed.status).toBe(200)
      const left = await t.db
        .select()
        .from(cityLedgerAllocations)
        .where(
          and(
            eq(cityLedgerAllocations.receiptId, receiptId),
            sql`${cityLedgerAllocations.releasedAt} is null`,
          ),
        )
      expect(left).toHaveLength(0)
      expect(await balanceOf(acme.id)).toMatchObject({ balance: '2020000.00', credit: '0.00' })
      const rows = await invoices(acme.id)
      expect(rows.find((r) => r.id === stay.invoice.id)?.open).toBe('300000.00')
    })
  })

  describe('WHT', () => {
    it('records WHT Awaited, posts it on the day, adds the certificate once, and releases it with the receipt', async () => {
      const halden = await addAccount(t, k.orgId, { name: 'Halden Oil Services Ltd' })
      const { invoice } = await stayInvoice(halden, 1)
      const line = await bankLine('HALDEN OIL WHT', '285,000.00')
      const over = await receive(k.finance, line.id, halden.id, [
        {
          invoiceId: invoice.id,
          amount: '285000.00',
          wht: { amount: '15000.01', certificateNumber: null },
        },
      ])
      expect(over.data.data?.code).toBe('ALLOCATION_OVER')
      const received = await receive(k.finance, line.id, halden.id, [
        {
          invoiceId: invoice.id,
          amount: '285000.00',
          wht: { amount: '15000.00', certificateNumber: '' },
        },
      ])
      expect(received.status).toBe(200)
      expect(received.data.balanceAfter).toBe('0.00')
      const [row] = (await invoices(halden.id)).filter((r) => r.id === invoice.id)
      expect(row).toMatchObject({ open: '0.00', status: 'paid' })
      expect(row?.wht).toEqual([
        expect.objectContaining({ amount: '15000.00', certificateNumber: null }),
      ])
      const [recorded] = await auditFor(t, k.orgId, 'city_ledger.wht_recorded', received.data.id)
      expect(recorded?.after).toMatchObject({ amount: '15000.00', awaited: true })
      const businessDate = addDays(day, 2)
      const at = { organizationId: k.orgId, propertyId: k.vi.id, businessDate }
      expect(await whtRows(t.db, at, k.hospitality.id)).toBe('15000.00')
      const whtId = row?.wht[0]?.id as string
      const add = (number: string) =>
        rpc(t, k.finance.cookie, 'cityLedger/addCertificate', {
          idempotencyKey: newId(),
          whtId,
          certificateNumber: number,
        })
      expect((await add('FIRS/WHT/2026/0457')).status).toBe(200)
      const again = await add('FIRS/WHT/2026/0458')
      expect(again.data.data?.code).toBe('WHT_CERTIFICATE_SET')
      const [added] = await auditFor(
        t,
        k.orgId,
        'city_ledger.wht_certificate_added',
        received.data.id,
      )
      expect(added?.after).toMatchObject({ certificateNumber: 'FIRS/WHT/2026/0457' })
      // The certificate posts nothing: the day still holds the one WHT amount.
      expect(await whtRows(t.db, at, k.hospitality.id)).toBe('15000.00')
      await rpc(t, k.finance.cookie, 'cityLedger/reverseReceipt', {
        idempotencyKey: newId(),
        receiptId: received.data.id,
        reason: 'Posted to the wrong company',
      })
      // Recorded and released on the same business date: nothing to post that day.
      expect(await whtRows(t.db, at, k.hospitality.id)).toBe('0.00')
      expect((await balanceOf(halden.id))?.balance).toBe('300000.00')
    })
  })

  describe('credit notes', () => {
    let acme: Account
    let stay: Awaited<ReturnType<typeof stayInvoice>>

    beforeAll(async () => {
      acme = await addAccount(t, k.orgId, { name: 'Acme Credit Notes Ltd' })
      await opening(acme, '500000', addDays(DAY, -30), 'VI/2610/0999')
      stay = await stayInvoice(acme, 2)
    })

    const preview = (invoiceId: string, amount?: string) =>
      rpc<CreditNotePreview>(t, k.gm.cookie, 'cityLedger/creditNotePreview', {
        invoiceId,
        ...(amount ? { amount } : {}),
      })
    const draftNote = (who: Person, invoiceId: string, amount: string, approver: Person) =>
      rpc<CreditNoteRow>(t, who.cookie, 'cityLedger/draftCreditNote', {
        idempotencyKey: newId(),
        invoiceId,
        amount,
        reason: 'Rate correction',
        approverMemberId: approver.memberId,
      })
    const approvalOf = async (creditNoteId: string) => {
      const [note] = await t.db.select().from(creditNotes).where(eq(creditNotes.id, creditNoteId))
      return note?.approvalId as string
    }
    const approve = (who: Person, approvalId: string, pin: string) =>
      rpc(t, who.cookie, 'approvals/approve', { id: approvalId, pin })

    it('splits the amount over the invoice lines in proportion, adding up exactly', async () => {
      const whole = await preview(stay.invoice.id)
      expect(whole.data).toMatchObject({ limit: '300000.00', amount: '300000.00' })
      const part = await preview(stay.invoice.id, '73500.00')
      expect(part.data.lines.some((l) => l.tax)).toBe(true)
      const total = part.data.lines.reduce((sum, l) => sum.plus(l.amount), dec('0'))
      expect(toAmount(total)).toBe('73500.00')
    })

    it('refuses an opening balance, a voided invoice, and more than is left to credit', async () => {
      const [openingRow] = (await invoices(acme.id)).filter((r) => r.kind === 'opening')
      const refused = await preview(openingRow?.id as string)
      expect(refused.data.data?.code).toBe('CREDIT_NOTE_NOT_ALLOWED')
      const over = await draftNote(k.gm, stay.invoice.id, '300000.01', k.finance)
      expect(over.data.data?.code).toBe('CREDIT_NOTE_OVER_LIMIT')
    })

    it('never lets the drafter approve: refused, and nothing is left behind', async () => {
      const mine = await draftNote(k.finance, stay.invoice.id, '1000.00', k.finance)
      expect(mine.data.data?.code).toBe('SELF_APPROVAL')
      const left = await t.db.select().from(creditNotes).where(eq(creditNotes.accountId, acme.id))
      expect(left).toHaveLength(0)
    })

    it('numbers it on approval, freezes it, allocates it to its invoice and writes the exception', async () => {
      const drafted = await draftNote(k.gm, stay.invoice.id, '73500.00', k.finance)
      expect(drafted.status).toBe(200)
      expect(drafted.data).toMatchObject({
        status: 'pending',
        number: null,
        approverName: 'Kunle Ade',
      })
      // Waiting, it holds the limit.
      expect((await invoices(acme.id)).find((r) => r.id === stay.invoice.id)?.creditable).toBe(
        '226500.00',
      )
      // The drafter can't answer it in someone else's inbox, and a GM isn't an approver.
      const approvalId = await approvalOf(drafted.data.id)
      const own = await approve(k.gm, approvalId, PINS.tunde)
      expect(own.status).toBe(403)
      const yes = await approve(k.finance, approvalId, KUNLE_PIN)
      expect(yes.status).toBe(200)
      const [note] = await t.db
        .select()
        .from(creditNotes)
        .where(eq(creditNotes.id, drafted.data.id))
      expect(note).toMatchObject({
        status: 'approved',
        numberText: 'KHL-CN-000001',
        approvedByName: 'Kunle Ade',
        draftedByName: 'Tunde Bello',
      })
      expect(note?.contentHash).toMatch(/^[0-9a-f]{64}$/)
      const row = (await invoices(acme.id)).find((r) => r.id === stay.invoice.id)
      expect(row?.open).toBe('226500.00')
      expect(row?.creditNotes[0]).toMatchObject({ number: 'KHL-CN-000001', status: 'approved' })
      expect((await balanceOf(acme.id))?.balance).toBe('726500.00')
      const [event] = await auditFor(t, k.orgId, 'city_ledger.credit_note_approved', note?.id)
      expect(event?.after).toMatchObject({
        exception: 'credit_note',
        number: 'KHL-CN-000001',
        invoiceNumber: stay.invoice.numberText,
        amount: '73500.00',
        draftedByName: 'Tunde Bello',
        approverName: 'Kunle Ade',
      })
      expect(event?.reason).toBe('Rate correction')
      // The day journal reads its lines on the invoice hotel's business date.
      const rows = await creditNoteRows(
        t.db,
        {
          organizationId: k.orgId,
          propertyId: k.vi.id,
          businessDate: note?.businessDate as string,
        },
        k.hospitality.id,
      )
      const credited = rows[0]?.lines.reduce((sum, l) => sum.plus(l.amount), dec('0'))
      expect(rows[0]?.number).toBe('KHL-CN-000001')
      expect(toAmount(credited ?? '0')).toBe('73500.00')
      // The frozen snapshot can't change.
      await expect(
        t.db
          .update(creditNotes)
          .set({ reason: 'Changed' })
          .where(eq(creditNotes.id, drafted.data.id)),
      ).rejects.toThrow()
    })

    it('numbers the next one without a gap, and a declined one is rejected unnumbered', async () => {
      const declined = await draftNote(k.gm, stay.invoice.id, '1000.00', k.owner)
      const no = await rpc(t, k.owner.cookie, 'approvals/decline', {
        id: await approvalOf(declined.data.id),
        comment: 'Not agreed with Acme',
      })
      expect(no.status).toBe(200)
      const [rejected] = await t.db
        .select()
        .from(creditNotes)
        .where(eq(creditNotes.id, declined.data.id))
      expect(rejected).toMatchObject({ status: 'rejected', number: null })
      const next = await draftNote(k.gm, stay.invoice.id, '1500.00', k.owner)
      expect((await approve(k.owner, await approvalOf(next.data.id), PINS.owner)).status).toBe(200)
      const [numbered] = await t.db
        .select({ numberText: creditNotes.numberText })
        .from(creditNotes)
        .where(eq(creditNotes.id, next.data.id))
      expect(numbered?.numberText).toBe('KHL-CN-000002')
    })

    it('numbers two notes approved at once without a gap or a repeat', async () => {
      const one = await draftNote(k.gm, stay.invoice.id, '100.00', k.finance)
      const two = await draftNote(k.gm, stay.invoice.id, '200.00', k.owner)
      const answers = await Promise.all([
        approve(k.finance, await approvalOf(one.data.id), KUNLE_PIN),
        approve(k.owner, await approvalOf(two.data.id), PINS.owner),
      ])
      expect(answers.map((a) => a.status)).toEqual([200, 200])
      const numbers = await t.db
        .select({ numberText: creditNotes.numberText })
        .from(creditNotes)
        .where(and(eq(creditNotes.accountId, acme.id), eq(creditNotes.status, 'approved')))
      expect(numbers.map((n) => n.numberText).sort()).toEqual([
        'KHL-CN-000001',
        'KHL-CN-000002',
        'KHL-CN-000003',
        'KHL-CN-000004',
      ])
    })

    it('keeps another group out', async () => {
      const theirs = await rpc(t, k.other.cookie, 'cityLedger/creditNotePreview', {
        invoiceId: stay.invoice.id,
      })
      expect([403, 404]).toContain(theirs.status)
      const [receipt] = await t.db.select({ id: cityLedgerReceipts.id }).from(cityLedgerReceipts)
      const panel = await rpc(t, k.other.cookie, 'cityLedger/allocation', {
        receiptId: receipt?.id,
      })
      expect([403, 404]).toContain(panel.status)
    })
  })

  // --- Review follow-ups ---------------------------------------------------------------------------

  // A guest at Ikeja billed to the account, checked out to the city ledger by the owner (Ikeja has
  // no desk person in this group): a stay invoice at the other hotel of the company.
  async function ikejaInvoice(account: Account, room: number) {
    day = addDays(day, 4)
    const g = await corporateGuest(t, k, account, { at: 'ikeja', arrival: day, nights: 2, room })
    await setHotel(t, g.hotelId, { businessDate: addDays(day, 2) })
    const prep = await prepare(t, k.owner, g.stay.id)
    const done = await checkOutWith(t, k.owner, g.stay.id, { folioId: companyRow(prep.data)?.id })
    if (done.out.status !== 200) throw new Error(`check-out failed: ${done.out.data.message}`)
    const [invoice] = await t.db
      .select()
      .from(cityLedgerInvoices)
      .where(and(eq(cityLedgerInvoices.accountId, account.id), eq(cityLedgerInvoices.kind, 'stay')))
      .orderBy(sql`${cityLedgerInvoices.createdAt} desc`)
      .limit(1)
    if (!invoice) throw new Error('no invoice')
    return { ...g, invoice }
  }
  const drafted = (who: Person, invoiceId: string, amount: string, approver: Person) =>
    rpc<CreditNoteRow>(t, who.cookie, 'cityLedger/draftCreditNote', {
      idempotencyKey: newId(),
      invoiceId,
      amount,
      reason: 'Rate correction',
      approverMemberId: approver.memberId,
    })
  const approvalIdOf = async (creditNoteId: string) => {
    const [note] = await t.db.select().from(creditNotes).where(eq(creditNotes.id, creditNoteId))
    return note?.approvalId as string
  }
  const answer = (who: Person, approvalId: string, pin: string) =>
    rpc(t, who.cookie, 'approvals/approve', { id: approvalId, pin })
  const noteOf = async (id: string) =>
    (await t.db.select().from(creditNotes).where(eq(creditNotes.id, id)))[0]

  describe('WHT guard and dating', () => {
    it('records WHT only beside the receipt’s money on the invoice, at most 10% of the row', async () => {
      const acct = await addAccount(t, k.orgId, { name: 'Guard Oil Ltd' })
      const { invoice } = await stayInvoice(acct, 3)
      const line = await bankLine('GUARD OIL', '270,000.00')
      const alone = await receive(k.finance, line.id, acct.id, [
        {
          invoiceId: invoice.id,
          amount: '0',
          wht: { amount: '15000.00', certificateNumber: null },
        },
      ])
      expect(alone.data.data?.code).toBe('WHT_NOT_ALLOWED')
      expect(alone.data.message).toBe(
        `Allocate this payment's money to ${invoice.numberText} to record WHT on it.`,
      )
      // ₦260,000.00 + ₦40,000.00: WHT is 13.3% of the row.
      const over = await receive(k.finance, line.id, acct.id, [
        {
          invoiceId: invoice.id,
          amount: '260000.00',
          wht: { amount: '40000.00', certificateNumber: null },
        },
      ])
      expect(over.data.data?.code).toBe('WHT_NOT_ALLOWED')
      expect(over.data.message).toBe(
        `WHT on ${invoice.numberText} can be at most 10% of what it settles (₦30,000.00). Check the remittance advice.`,
      )
      expect(await receipts(acct.id)).toHaveLength(0)
      // Exactly 10%: taken.
      const ok = await receive(k.finance, line.id, acct.id, [
        {
          invoiceId: invoice.id,
          amount: '270000.00',
          wht: { amount: '30000.00', certificateNumber: null },
        },
      ])
      expect(ok.status).toBe(200)
      expect(ok.data.balanceAfter).toBe('0.00')
      // WHT is never an exception (spec: not in the catalogue).
      const [recorded] = await auditFor(t, k.orgId, 'city_ledger.wht_recorded', ok.data.id)
      expect(recorded?.after).not.toHaveProperty('exception')
    })

    it('dates a WHT release on a void with the receipt hotel’s business date, not the invoice hotel’s', async () => {
      const acct = await addAccount(t, k.orgId, { name: 'Two Hotels Oil Ltd' })
      const stay = await ikejaInvoice(acct, 0)
      const ikejaDate = addDays(day, 2)
      const viDate = addDays(day, 5)
      await setHotel(t, k.vi.id, { businessDate: ikejaDate })
      const line = await bankLine('TWO HOTELS OIL', '190,000.00')
      const received = await receive(k.finance, line.id, acct.id, [
        {
          invoiceId: stay.invoice.id,
          amount: '190000.00',
          wht: { amount: '10000.00', certificateNumber: null },
        },
      ])
      expect(received.status, JSON.stringify(received.data)).toBe(200)
      // Victoria Island (the receipt's hotel) moves on; Ikeja is still on the check-out day.
      await setHotel(t, k.vi.id, { businessDate: viDate })
      await limitTo(t, k.owner, k.gm, [k.vi.id, k.ikeja.id])
      try {
        const reversed = await rpc(t, k.gm.cookie, 'checkOut/reverse', {
          idempotencyKey: newId(),
          stayId: stay.stay.id,
          reason: 'Checked out by mistake',
        })
        expect(reversed.status, JSON.stringify(reversed.data)).toBe(200)
      } finally {
        await limitTo(t, k.owner, k.gm, [k.vi.id])
      }
      const [wht] = await t.db
        .select()
        .from(cityLedgerWht)
        .where(eq(cityLedgerWht.receiptId, received.data.id))
      expect(wht).toMatchObject({ propertyId: k.vi.id, businessDate: ikejaDate })
      expect(wht?.releaseBusinessDate).toBe(viDate)
      const [allocation] = await t.db
        .select()
        .from(cityLedgerAllocations)
        .where(eq(cityLedgerAllocations.receiptId, received.data.id))
      expect(allocation?.releaseBusinessDate).toBe(ikejaDate)
      // Posted on Ikeja's date at VI, released on VI's later date: each day holds its own movement.
      const at = (businessDate: string) => ({
        organizationId: k.orgId,
        propertyId: k.vi.id,
        businessDate,
      })
      expect(await whtRows(t.db, at(ikejaDate), k.hospitality.id)).toBe('10000.00')
      expect(await whtRows(t.db, at(viDate), k.hospitality.id)).toBe('-10000.00')
      expect((await balanceOf(acct.id))?.credit).toBe('190000.00')
      // The next VI guest arrives after VI's date.
      day = addDays(day, 4)
    })

    it('keeps Allocate and Add certificate to people who work at every hotel of the company', async () => {
      const acct = await addAccount(t, k.orgId, { name: 'One Hotel Only Ltd' })
      const { invoice } = await stayInvoice(acct, 3)
      const line = await bankLine('ONE HOTEL ONLY', '285,000.00')
      const received = await receive(k.finance, line.id, acct.id, [
        {
          invoiceId: invoice.id,
          amount: '285000.00',
          wht: { amount: '15000.00', certificateNumber: null },
        },
      ])
      expect(received.status).toBe(200)
      const folake = k.viFinance
      const panel = await rpc(t, folake.cookie, 'cityLedger/allocation', {
        receiptId: received.data.id,
      })
      expect(panel.data.data?.code).toBe('COMPANY_ACCESS_REQUIRED')
      const allocated = await allocate(folake, received.data.id, [
        { invoiceId: invoice.id, amount: '200000.00' },
      ])
      expect(allocated.data.data?.code).toBe('COMPANY_ACCESS_REQUIRED')
      const [row] = (await invoices(acct.id)).filter((r) => r.id === invoice.id)
      const certificate = await rpc(t, folake.cookie, 'cityLedger/addCertificate', {
        idempotencyKey: newId(),
        whtId: row?.wht[0]?.id,
        certificateNumber: 'FIRS/WHT/2026/0999',
      })
      expect(certificate.data.data?.code).toBe('COMPANY_ACCESS_REQUIRED')
      // Her views don't offer what the server refuses.
      const hers = await rpc<Page<ReceiptRow>>(t, folake.cookie, 'corporate/receipts', {
        accountId: acct.id,
        pageSize: 50,
      })
      if (hers.status === 200) {
        expect(hers.data.items.every((r) => !r.canAllocate)).toBe(true)
      }
      const [still] = await t.db
        .select()
        .from(cityLedgerAllocations)
        .where(
          and(
            eq(cityLedgerAllocations.receiptId, received.data.id),
            sql`${cityLedgerAllocations.releasedAt} is null`,
          ),
        )
      expect(still?.amount).toBe('285000.00')
    })
  })

  describe('allocation races', () => {
    it('lets only one of an Allocate and a Receive at once take what is open on an invoice', async () => {
      const acct = await addAccount(t, k.orgId, { name: 'Race Energy Ltd' })
      const { invoice } = await stayInvoice(acct, 4)
      const first = await receive(
        k.finance,
        (await bankLine('RACE ONE', '300,000.00')).id,
        acct.id,
        [],
      )
      expect(first.status).toBe(200)
      expect(first.data.unallocated).toBe('300000.00')
      const second = await bankLine('RACE TWO', '200,000.00')
      const [a, b] = await Promise.all([
        allocate(k.finance, first.data.id, [{ invoiceId: invoice.id, amount: '200000.00' }]),
        receive(k.finance, second.id, acct.id, [{ invoiceId: invoice.id, amount: '200000.00' }]),
      ])
      const statuses = [a.status, b.status].sort()
      expect(statuses[0]).toBe(200)
      expect(statuses[1]).not.toBe(200)
      const loser = a.status === 200 ? b : a
      expect(loser.data.data?.code).toBe('ALLOCATION_OVER')
      const [row] = (await invoices(acct.id)).filter((r) => r.id === invoice.id)
      expect(row?.open).toBe('100000.00')
      const state = await balanceOf(acct.id)
      // Never below zero, and the money stays traceable: what isn't on the invoice is Unallocated.
      expect(dec(state?.open.get(invoice.id) ?? '0').greaterThanOrEqualTo(0)).toBe(true)
    })
  })

  describe('credit notes, review cases', () => {
    let acct: Account

    beforeAll(async () => {
      acct = await addAccount(t, k.orgId, { name: 'Notes Review Ltd' })
      await opening(acct, '100000', addDays(DAY, -30), 'VI/2610/0777')
    })

    it('holds a pending note’s amount: the second over what is left is refused, then both approve', async () => {
      const { invoice } = await stayInvoice(acct, 3)
      const a = await drafted(k.gm, invoice.id, '200000.00', k.finance)
      expect(a.status).toBe(200)
      const tooMuch = await drafted(k.gm, invoice.id, '100000.01', k.owner)
      expect(tooMuch.data.data?.code).toBe('CREDIT_NOTE_OVER_LIMIT')
      const b = await drafted(k.gm, invoice.id, '100000.00', k.owner)
      expect(b.status).toBe(200)
      expect((await answer(k.finance, await approvalIdOf(a.data.id), KUNLE_PIN)).status).toBe(200)
      expect((await answer(k.owner, await approvalIdOf(b.data.id), PINS.owner)).status).toBe(200)
      const [row] = (await invoices(acct.id)).filter((r) => r.id === invoice.id)
      expect(row).toMatchObject({ open: '0.00', creditable: '0.00' })
      const nothing = await drafted(k.gm, invoice.id, '0.01', k.finance)
      expect(nothing.data.data?.code).toBe('CREDIT_NOTE_OVER_LIMIT')
    })

    it('withdraws a waiting note when its invoice is voided, and the approval then fails', async () => {
      const { invoice } = await stayInvoice(acct, 4)
      const note = await drafted(k.gm, invoice.id, '50000.00', k.finance)
      expect(note.status).toBe(200)
      const approvalId = await approvalIdOf(note.data.id)
      // A void from under the approver (reverse check-out refuses this; the void itself still copes).
      const access = await accessOf(k.finance.memberId)
      await t.db.transaction((tx) =>
        voidInvoice(tx, access, invoice, { id: k.vi.id, businessDate: addDays(day, 2) }, 'Test', {
          by: 'reverse check-out',
        }),
      )
      expect(await noteOf(note.data.id)).toMatchObject({
        status: 'withdrawn',
        closeReason: 'Invoice voided',
        number: null,
      })
      const [approval] = await t.db.select().from(approvals).where(eq(approvals.id, approvalId))
      expect(approval?.status).toBe('cancelled')
      const late = await answer(k.finance, approvalId, KUNLE_PIN)
      expect(late.data.data?.code).toBe('APPROVAL_NOT_PENDING')
      // The approver reads what happened, not the requester's name.
      expect(late.data.message).toBe(
        `Cancelled: ${invoice.numberText} was voided by reverse check-out.`,
      )
      const on = await t.db
        .select()
        .from(cityLedgerAllocations)
        .where(eq(cityLedgerAllocations.creditNoteId, note.data.id))
      expect(on).toHaveLength(0)
    })

    it('allocates an approved note’s remainder to another invoice, without WHT', async () => {
      const { invoice } = await stayInvoice(acct, 3)
      const line = await bankLine('NOTES REVIEW', '250,000.00')
      const received = await receive(k.finance, line.id, acct.id, [
        { invoiceId: invoice.id, amount: '250000.00' },
      ])
      expect(received.status).toBe(200)
      const note = await drafted(k.gm, invoice.id, '100000.00', k.finance)
      expect((await answer(k.finance, await approvalIdOf(note.data.id), KUNLE_PIN)).status).toBe(
        200,
      )
      const [row] = (await invoices(acct.id)).filter((r) => r.id === invoice.id)
      expect(row?.open).toBe('0.00')
      expect(row?.creditNotes[0]).toMatchObject({ unallocated: '50000.00', canAllocate: true })
      const panel = await rpc<{
        source: string
        unallocated: string
        invoices: { id: string; open: string }[]
      }>(t, k.finance.cookie, 'cityLedger/allocation', { creditNoteId: note.data.id })
      expect(panel.data).toMatchObject({ source: 'credit_note', unallocated: '50000.00' })
      const [openingRow] = (await invoices(acct.id)).filter((r) => r.kind === 'opening')
      const openingId = openingRow?.id as string
      const place = (rows: Row[], reason?: string) =>
        rpc<{ ok: boolean }>(t, k.finance.cookie, 'cityLedger/allocate', {
          idempotencyKey: newId(),
          creditNoteId: note.data.id,
          allocations: rows,
          ...(reason ? { reason } : {}),
        })
      const withWht = await place([
        {
          invoiceId: openingId,
          amount: '45000.00',
          wht: { amount: '5000.00', certificateNumber: null },
        },
      ])
      expect(withWht.data.data?.code).toBe('WHT_NOT_ALLOWED')
      // Its own invoice keeps the ₦50,000.00: asking for more than the note is refused.
      const over = await place([
        { invoiceId: invoice.id, amount: '50000.00' },
        { invoiceId: openingId, amount: '50000.01' },
      ])
      expect(over.data.data?.code).toBe('ALLOCATION_OVER')
      const placed = await place([
        { invoiceId: invoice.id, amount: '50000.00' },
        { invoiceId: openingId, amount: '50000.00' },
      ])
      expect(placed.status).toBe(200)
      // Its own invoice keeps the ₦50,000.00 it was given on approval: only the rest can move.
      const offOwn = await place(
        [
          { invoiceId: invoice.id, amount: '49999.99' },
          { invoiceId: openingId, amount: '50000.00' },
        ],
        'Remittance names the opening balance',
      )
      expect(offOwn.data.data?.code).toBe('CREDIT_NOTE_KEEPS_SHARE')
      expect(offOwn.data.message).toBe(
        `This credit note keeps ₦50,000.00 on ${invoice.numberText}, the invoice it corrects. Only what is above that can move.`,
      )
      const moved = await place(
        [
          { invoiceId: invoice.id, amount: '50000.00' },
          { invoiceId: openingId, amount: '40000.00' },
        ],
        'Remittance names less of the opening balance',
      )
      expect(moved.status, JSON.stringify(moved.data)).toBe(200)
      expect((await invoices(acct.id)).find((r) => r.id === openingId)?.open).toBe('60000.00')
      const back = await place(
        [
          { invoiceId: invoice.id, amount: '50000.00' },
          { invoiceId: openingId, amount: '50000.00' },
        ],
        'Back as the remittance says',
      )
      expect(back.status).toBe(200)
      const rows = await invoices(acct.id)
      expect(rows.find((r) => r.id === openingId)?.open).toBe('50000.00')
      expect(rows.find((r) => r.id === invoice.id)?.creditNotes[0]?.unallocated).toBe('0.00')
      const [event] = await auditFor(t, k.orgId, 'city_ledger.allocated', note.data.id)
      expect(event?.after).toMatchObject({ creditNoteId: note.data.id, unallocated: '0.00' })
      // Folake works at Victoria Island only: the panel is refused for a credit note too.
      const hers = await rpc(t, k.viFinance.cookie, 'cityLedger/allocation', {
        creditNoteId: note.data.id,
      })
      expect(hers.data.data?.code).toBe('COMPANY_ACCESS_REQUIRED')
    })

    it('refuses a reverse check-out while the invoice has a credit note, naming it', async () => {
      const { invoice, stay } = await stayInvoice(acct, 5)
      const note = await drafted(k.gm, invoice.id, '10000.00', k.finance)
      const reverse = () =>
        rpc(t, k.gm.cookie, 'checkOut/reverse', {
          idempotencyKey: newId(),
          stayId: stay.id,
          reason: 'Checked out by mistake',
        })
      const refused = await reverse()
      expect(refused.data.data?.code).toBe('CREDIT_NOTE_ON_INVOICE')
      expect(refused.data.message).toBe(
        `${invoice.numberText} has a credit note (waiting for approval). Withdraw or settle it with finance before reversing this check-out.`,
      )
      const withdrawn = await rpc(t, k.gm.cookie, 'cityLedger/withdrawCreditNote', {
        creditNoteId: note.data.id,
      })
      expect(withdrawn.status).toBe(200)
      const reversed = await reverse()
      expect(reversed.status, JSON.stringify(reversed.data)).toBe(200)
    })
  })

  describe('credit notes across hotels', () => {
    const FOLAKE_PIN = '5917'

    it('refuses a draft at a hotel outside access, and an approval once access is gone', async () => {
      const acct = await addAccount(t, k.orgId, { name: 'Ikeja Notes Ltd' })
      const { invoice } = await ikejaInvoice(acct, 1)
      // Tunde works at Victoria Island only: the Ikeja invoice is "not found" to him.
      const tunde = await drafted(k.gm, invoice.id, '1000.00', k.finance)
      expect(tunde.data.data?.code).toBe('CREDIT_NOTE_NOT_FOUND')
      await limitTo(t, k.owner, k.viFinance, [k.vi.id, k.ikeja.id])
      const pin = await t.rpc(k.viFinance.cookie, 'pins/set', {
        pin: FOLAKE_PIN,
        password: PASSWORD,
      })
      expect(pin.status).toBe(200)
      const note = await drafted(k.finance, invoice.id, '1000.00', k.viFinance)
      expect(note.status, JSON.stringify(note.data)).toBe(200)
      // Folake loses Ikeja before she answers: her yes is refused and the note still waits.
      await limitTo(t, k.owner, k.viFinance, [k.vi.id])
      const yes = await answer(k.viFinance, await approvalIdOf(note.data.id), FOLAKE_PIN)
      expect(yes.status).toBe(404)
      expect(await noteOf(note.data.id)).toMatchObject({ status: 'pending', number: null })
    })
  })

  it('freezes receipts made before this brick as the oldest-first rule applied them', async () => {
    const acme = await addAccount(t, k.orgId, { name: 'Acme Freeze Ltd' })
    await opening(acme, '1720000', addDays(DAY, -44), 'VI/2610/1214')
    await opening(acme, '2160000', addDays(DAY, -23), 'VI/2611/1362')
    const line = await bankLine('ACME FREEZE', '2,000,000.00')
    const received = await receive(k.finance, line.id, acme.id)
    expect(received.status).toBe(200)
    const before = await balanceOf(acme.id)
    // Rewrite it as a receipt from before this brick (no allocations), then run the migration's
    // freeze in a transaction that never commits.
    const sqlText = readFileSync(
      new URL('../../drizzle/0072_allocation_credit_notes.sql', import.meta.url),
      'utf8',
    )
    const freeze = sqlText.slice(sqlText.indexOf('INSERT INTO "city_ledger_allocations"'))
    await t.db
      .transaction(async (tx) => {
        await tx.execute(sql`alter table city_ledger_allocations disable trigger user`)
        await tx.execute(sql`delete from city_ledger_allocations`)
        await tx.execute(sql.raw(freeze))
        const ledgers = await loadLedgers(tx, k.orgId, [acme.id])
        const ledger = ledgers.get(acme.id)?.get(k.hospitality.id)
        const issued = (ledger?.invoices ?? []).filter((i) => i.status === 'issued')
        const rule = applyOldestFirst(
          issued.map((i) => ({
            id: i.id,
            issueDate: i.issueDate,
            order: orderOf(i),
            amount: i.amount,
          })),
          (ledger?.receipts ?? []).map((r) => ({
            id: r.id,
            amount: r.amount,
            receivedOn: r.receivedOn,
            order: `${r.createdAt.toISOString()}:${r.id}`,
          })),
        )
        expect(ledger?.allocation.balance).toBe(before?.balance)
        for (const invoice of issued) {
          expect(ledger?.allocation.open.get(invoice.id)).toBe(rule.open.get(invoice.id))
        }
        throw new Error('rollback')
      })
      .catch((error: Error) => {
        if (error.message !== 'rollback') throw error
      })
  })
})
