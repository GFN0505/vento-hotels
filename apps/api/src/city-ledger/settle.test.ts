// Settle to city ledger through the real HTTP flow (spec: stage-1-city-ledger.md, "Tests"): the
// check-out's company folio to a corporate account with the credit check, invoices numbered per
// company and frozen, approvals of kind credit_limit, reverse check-out, and the refusals. Kora
// Victoria Island and Kora Ikeja GRA (Kora Hospitality Ltd, invoices KHL from 118), live since 16 Nov.
import { addDays, dec, type FolioPage, type InvoiceData, newId, toAmount } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { at, auditFor, PINS } from '../approvals/testing.ts'
import { cityLedgerInvoices } from '../db/schema/city-ledger.ts'
import { folioPostings, folios, payments } from '../db/schema/folios.ts'
import { stays } from '../db/schema/reservations.ts'
import { setHotel } from '../finance/testing.ts'
import { folioOf } from '../folios/testing.ts'
import { writeCharge } from '../folios/write.ts'
import { loadPayments } from '../matching/pool.ts'
import { bookStay, cancel, rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { contentHashOf } from './invoices.ts'
import { addOpeningBalance, addOpeningBalanceInTx } from './opening.ts'
import {
  type Account,
  addAccount,
  checkOutWith,
  companyRow,
  corporateGuest,
  counterOf,
  type KoraCityLedger,
  koraCityLedger,
  pinSession,
  prepare,
} from './testing.ts'

const url = process.env.TEST_DATABASE_URL

type Problem = {
  code?: string
  limit?: string
  exposure?: string
  overBy?: string
  canAsk?: boolean
}

describe.skipIf(!url)('settle to city ledger', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraCityLedger
  let day = DAY
  // Every guest arrives on a fresh business date, so rooms and in-house stays never mix.
  const fresh = () => {
    day = addDays(day, 4)
    return day
  }

  beforeAll(async () => {
    k = await koraCityLedger(t)
  })

  // A guest at Victoria Island billed to the account for 2 nights (₦300,000.00 on Best available),
  // on the departure date: what check-out posts and settles.
  async function dueOut(account: Account, room = 0, nights = 2, where: 'vi' | 'ikeja' = 'vi') {
    const arrival = fresh()
    const g = await corporateGuest(t, k, account, { arrival, nights, room, at: where })
    await setHotel(t, g.hotelId, { businessDate: addDays(arrival, nights) })
    return g
  }

  const invoicesOf = (accountId: string) =>
    t.db.select().from(cityLedgerInvoices).where(eq(cityLedgerInvoices.accountId, accountId))

  describe('within the limit', () => {
    it('settles the company folio at check-out: payment without a shift, posting, invoice, settled folios and events', async () => {
      const acme = await addAccount(t, k.orgId)
      const g = await dueOut(acme)
      const before = await counterOf(t, k.hospitality.id)
      const ready = await prepare(t, k.frontDesk, g.stay.id)
      const b = companyRow(ready.data)
      expect(b?.balance).toBe('300000.00')
      expect(b?.label).toBe(`Folio B · ${acme.name}`)
      expect(b?.cityLedger).toMatchObject({
        available: true,
        blocked: null,
        check: { owes: '0.00', inHouse: '0.00', thisBill: '300000.00', over: null },
      })
      expect(ready.data.blockers).toEqual([])
      const done = await checkOutWith(t, k.frontDesk, g.stay.id, {
        folioId: b?.id,
        lpoNumber: 'ACM-PO-77120',
      })
      expect(done.out.status).toBe(200)
      const number = `KHL-${String(before?.nextNumber).padStart(6, '0')}`
      expect(done.out.data.invoice).toMatchObject({
        number,
        accountName: acme.name,
        amount: '300000.00',
      })
      const [invoice] = await invoicesOf(acme.id)
      expect(invoice).toMatchObject({
        kind: 'stay',
        numberText: number,
        amount: '300000.00',
        issueDate: addDays(day, 2),
        dueDate: addDays(day, 32),
        termsDays: 30,
        lpoNumber: 'ACM-PO-77120',
        status: 'issued',
        entityId: k.hospitality.id,
        propertyId: k.vi.id,
      })
      const [payment] = await t.db
        .select()
        .from(payments)
        .where(eq(payments.id, invoice?.paymentId ?? ''))
      expect(payment).toMatchObject({
        method: 'city_ledger',
        direction: 'in',
        shiftId: null,
        currency: 'NGN',
        amountNgn: '300000.00',
        reference: number,
        invoiceId: invoice?.id,
      })
      const [posting] = await t.db
        .select()
        .from(folioPostings)
        .where(eq(folioPostings.paymentId, payment?.id ?? ''))
      expect(posting?.gross).toBe('-300000.00')
      expect(posting?.description).toBe(`Payment · City ledger · ${acme.name} · Invoice ${number}`)
      const stayFolios = await t.db.select().from(folios).where(eq(folios.stayId, g.stay.id))
      expect(stayFolios.map((f) => f.status)).toEqual(['settled', 'settled'])
      expect(stayFolios.find((f) => f.letter === 'B')?.corporateAccountId).toBe(acme.id)
      expect((await counterOf(t, k.hospitality.id))?.nextNumber).toBe((before?.nextNumber ?? 0) + 1)
      for (const action of ['payment.taken', 'folio.settled_to_city_ledger', 'invoice.issued']) {
        const events = await auditFor(t, k.orgId, action)
        expect(events.some((e) => JSON.stringify(e.after).includes(number))).toBe(true)
      }
      const [settled] = (await auditFor(t, k.orgId, 'folio.settled_to_city_ledger')).filter(
        (e) => (e.after as { invoiceNumber: string }).invoiceNumber === number,
      )
      expect(settled?.after).toMatchObject({
        how: 'within',
        overBy: null,
        exposureAfter: '300000.00',
      })
      expect(settled?.after).not.toHaveProperty('exception')
      const [out2] = (await auditFor(t, k.orgId, 'stay.checked_out')).filter(
        (e) => (e.after as { stayId: string }).stayId === g.stay.id,
      )
      expect(out2?.after).toMatchObject({ invoice: { number } })
    })

    it('refuses a bare check-out while the company folio owes, and saves nothing', async () => {
      const acme = await addAccount(t, k.orgId)
      const g = await dueOut(acme, 1)
      const { out } = await checkOutWith(t, k.frontDesk, g.stay.id)
      expect(out.data.data?.code).toBe('BALANCE_NOT_ZERO')
      expect(await invoicesOf(acme.id)).toHaveLength(0)
      const [stay] = await t.db.select().from(stays).where(eq(stays.id, g.stay.id))
      expect(stay?.status).toBe('checked_in')
    })

    it('refuses to settle at check-out without city_ledger.settle, and saves nothing', async () => {
      const set = (allowed: boolean) =>
        t.rpc(k.owner.cookie, 'permissions/set', {
          role: 'front_desk',
          permission: 'city_ledger.settle',
          allowed,
          limit: null,
          reason: 'Only supervisors settle to companies this week',
        })
      await set(false)
      try {
        const acme = await addAccount(t, k.orgId)
        const g = await dueOut(acme)
        const before = await counterOf(t, k.hospitality.id)
        const ready = await prepare(t, k.frontDesk, g.stay.id)
        const b = companyRow(ready.data)
        const { out } = await checkOutWith(t, k.frontDesk, g.stay.id, { folioId: b?.id })
        expect(out.status).toBe(403)
        expect(await invoicesOf(acme.id)).toHaveLength(0)
        expect((await counterOf(t, k.hospitality.id))?.nextNumber).toBe(before?.nextNumber)
        const [stay] = await t.db.select().from(stays).where(eq(stays.id, g.stay.id))
        expect(stay?.status).toBe('checked_in')
      } finally {
        await set(true)
      }
    })

    it('freezes the invoice: its snapshot, hash, numbering and the trigger', async () => {
      const acme = await addAccount(t, k.orgId)
      const g = await dueOut(acme, 2)
      const prep = await prepare(t, k.frontDesk, g.stay.id)
      const done = await checkOutWith(t, k.frontDesk, g.stay.id, {
        folioId: companyRow(prep.data)?.id,
      })
      expect(done.out.status).toBe(200)
      const [invoice] = await invoicesOf(acme.id)
      const data = invoice?.snapshot as InvoiceData
      expect(invoice?.contentHash).toBe(contentHashOf(data))
      expect(data).toMatchObject({
        number: invoice?.numberText,
        issuer: {
          hotelName: 'Kora Victoria Island',
          entityName: 'Kora Hospitality Ltd',
          vatRegistered: true,
        },
        billTo: { name: acme.name, tin: acme.tin, accountNumber: expect.stringMatching(/^CL-/) },
        stay: { nights: 2, folioLabel: `Folio B · ${acme.name}` },
        total: '300000.00',
        paid: '0.00',
        totalDue: '300000.00',
        amountInWords: 'Three hundred thousand naira only',
        pricesIncludeTaxes: true,
        payTo: { bank: 'Zenith Bank', accountNumber: '0123454471' },
      })
      expect(data.lines).toHaveLength(2)
      expect(data.lines.map((l) => l.date)).toEqual([addDays(day, 2), addDays(day, 2)])
      // Taxes summed from the stored tax lines of its postings.
      const stored = await t.db.execute<{ total: string }>(sql`
        select coalesce(sum(l.amount), 0)::numeric(14,2)::text as total from posting_tax_lines l
        join folio_postings p on p.id = l.posting_id where p.folio_id = ${invoice?.folioId}::uuid`)
      const summed = data.taxes.reduce((s, tax) => s.plus(tax.amount), dec('0'))
      expect(toAmount(summed)).toBe(stored.rows[0]?.total)
      // Nothing but the void and e-invoice columns may change, and nothing is deleted.
      const id = invoice?.id as string
      for (const change of [
        sql`update city_ledger_invoices set amount = 1 where id = ${id}::uuid`,
        sql`update city_ledger_invoices set number = number + 1 where id = ${id}::uuid`,
        sql`update city_ledger_invoices set snapshot = '{}'::jsonb where id = ${id}::uuid`,
        sql`delete from city_ledger_invoices where id = ${id}::uuid`,
      ]) {
        await expect(t.db.execute(change)).rejects.toMatchObject({ cause: { code: '23001' } })
      }
    })

    it('replays the same check-out with the same invoice', async () => {
      const acme = await addAccount(t, k.orgId)
      const g = await dueOut(acme, 3)
      const prep = await prepare(t, k.frontDesk, g.stay.id)
      const key = newId()
      const choice = { folioId: companyRow(prep.data)?.id }
      const first = await checkOutWith(t, k.frontDesk, g.stay.id, choice, key)
      const again = await rpc<{ invoice: { id: string } }>(
        t,
        k.frontDesk.cookie,
        'checkOut/checkOut',
        {
          idempotencyKey: key,
          stayId: g.stay.id,
          version: prep.data.stay.version,
          cityLedger: choice,
        },
      )
      expect(again.status).toBe(200)
      expect(again.data.invoice).toEqual(first.out.data.invoice)
      expect(await invoicesOf(acme.id)).toHaveLength(1)
    })

    it('shows the invoice on the folio and refuses to void or refund the city ledger payment', async () => {
      const acme = await addAccount(t, k.orgId)
      const g = await dueOut(acme, 4)
      const prep = await prepare(t, k.frontDesk, g.stay.id)
      const done = await checkOutWith(t, k.frontDesk, g.stay.id, {
        folioId: companyRow(prep.data)?.id,
      })
      const page = await folioOf(t, k.gm, g.stay.id, 'B')
      const summary = page.data.folios.find((f) => f.letter === 'B')
      expect(summary?.invoice).toMatchObject({
        number: done.out.data.invoice?.number,
        status: 'issued',
        accountName: acme.name,
      })
      expect(summary?.company).toMatchObject({
        accountId: acme.id,
        name: acme.name,
        limit: '15000000.00',
        status: 'within',
      })
      const paid = page.data.postings.items.find((p) => p.payment?.method === 'city_ledger')
      expect(paid?.payment?.invoice).toMatchObject({
        number: done.out.data.invoice?.number,
        void: false,
      })
      expect(paid?.payment?.shiftNumber).toBeNull()
      const words = `This went to ${acme.name}'s city ledger. Reverse the check-out the same day, or ask finance.`
      const voided = await rpc(t, k.gm.cookie, 'payments/void', {
        idempotencyKey: newId(),
        paymentId: paid?.payment?.id,
        reason: 'Wrong folio',
      })
      expect(voided.data.data?.code).toBe('CANT_VOID_CITY_LEDGER')
      expect(voided.data.message).toBe(words)
      const refunded = await rpc(t, k.owner.cookie, 'payments/refund', {
        idempotencyKey: newId(),
        id: newId(),
        folioId: summary?.id,
        originalPaymentId: paid?.payment?.id,
        amount: '1000',
        method: 'cash',
        reason: 'Overpaid',
      })
      expect(refunded.data.data?.code).toBe('CANT_VOID_CITY_LEDGER')
      // Never a desk payment for matching (no shift, not a transfer or POS payment).
      const pool = await loadPayments(t.db, k.orgId, sql`p.id = ${paid?.payment?.id}::uuid`)
      expect(pool).toHaveLength(0)
    })
  })

  describe('the credit check', () => {
    it('counts what it owes with every company, other open company folios and nights slept but not posted', async () => {
      const acme = await addAccount(t, k.orgId)
      await t.db.transaction(async (tx) => {
        const access = await accessOf(k.finance.memberId)
        await addOpeningBalanceInTx(tx, access, {
          entityId: k.hospitality.id,
          propertyId: k.vi.id,
          accountId: acme.id,
          legacyNumber: 'VI/2610/0214',
          issueDate: addDays(DAY, -44),
          amount: '1000000',
        })
        await addOpeningBalanceInTx(tx, access, {
          entityId: k.phLtd.id,
          propertyId: k.ph.id,
          accountId: acme.id,
          legacyNumber: 'PH/2610/0011',
          issueDate: addDays(DAY, -20),
          amount: '500000',
        })
      })
      // Another guest of the account in house at Ikeja: one night slept, not yet posted.
      const arrival = fresh()
      await corporateGuest(t, k, acme, { at: 'ikeja', arrival, nights: 3, room: 0 })
      await setHotel(t, k.ikeja.id, { businessDate: addDays(arrival, 1) })
      const g = await corporateGuest(t, k, acme, { arrival, nights: 1, room: 5 })
      await setHotel(t, k.vi.id, { businessDate: addDays(arrival, 1) })
      const prep = await prepare(t, k.frontDesk, g.stay.id)
      expect(companyRow(prep.data)?.cityLedger?.check).toMatchObject({
        owes: '1500000.00',
        inHouse: '100000.00',
        thisBill: '150000.00',
        exposure: '1750000.00',
        left: '13250000.00',
        status: 'within',
      })
    })

    it('refuses an over-limit settlement without the permission or an approval, and saves nothing', async () => {
      const acme = await addAccount(t, k.orgId, { creditLimit: '200000.00' })
      const g = await dueOut(acme, 5)
      const before = await counterOf(t, k.hospitality.id)
      const prep = await prepare(t, k.frontDesk, g.stay.id)
      const b = companyRow(prep.data)
      expect(b?.cityLedger?.check).toMatchObject({
        overBy: '100000.00',
        over: 'ask',
        status: 'over',
      })
      // Over the limit the sheet asks for a reason: Settle is never the default silently.
      expect(prep.data.blockers).toEqual([])
      const bare = await checkOutWith(t, k.frontDesk, g.stay.id, { folioId: b?.id })
      expect(bare.out.data.data?.code).toBe('CREDIT_LIMIT_EXCEEDED')
      expect(bare.out.data.message).toBe(
        `${acme.name} went over its limit since you opened this. Add a reason and ask for approval.`,
      )
      const reasoned = await checkOutWith(t, k.frontDesk, g.stay.id, {
        folioId: b?.id,
        reason: 'Company confirmed payment',
      })
      expect(reasoned.out.data.data).toMatchObject({
        code: 'CREDIT_LIMIT_EXCEEDED',
        limit: '200000.00',
        exposure: '300000.00',
        overBy: '100000.00',
        canAsk: true,
      } satisfies Problem)
      expect(await invoicesOf(acme.id)).toHaveLength(0)
      expect((await counterOf(t, k.hospitality.id))?.nextNumber).toBe(before?.nextNumber)
      const events = await auditFor(t, k.orgId, 'folio.settled_to_city_ledger')
      expect(events.some((e) => (e.after as { accountId: string }).accountId === acme.id)).toBe(
        false,
      )
      const [stay] = await t.db.select().from(stays).where(eq(stays.id, g.stay.id))
      expect(stay?.status).toBe('checked_in')
    })

    it('lets a GM settle over the limit with a reason, and that is an exception', async () => {
      const acme = await addAccount(t, k.orgId, { creditLimit: '200000.00' })
      const g = await dueOut(acme, 0)
      const prep = await prepare(t, k.gm, g.stay.id)
      const b = companyRow(prep.data)
      expect(b?.cityLedger?.check?.over).toBe('exceed')
      const bare = await checkOutWith(t, k.gm, g.stay.id, { folioId: b?.id })
      expect(bare.out.data.data?.code).toBe('CREDIT_REASON_REQUIRED')
      const done = await checkOutWith(t, k.gm, g.stay.id, {
        folioId: b?.id,
        reason: 'Long-standing account',
      })
      expect(done.out.status).toBe(200)
      const [event] = (await auditFor(t, k.orgId, 'folio.settled_to_city_ledger')).filter(
        (e) => (e.after as { accountId: string }).accountId === acme.id,
      )
      expect(event?.reason).toBe('Long-standing account')
      expect(event?.after).toMatchObject({
        how: 'own',
        overBy: '100000.00',
        limit: '200000.00',
        exposureBefore: '0.00',
        exposureAfter: '300000.00',
        exception: 'credit_limit_exceeded',
        liveProperty: true,
      })
    })

    it('says why it can’t settle: no credit, archived, city ledger off', async () => {
      const none = await addAccount(t, k.orgId, { creditLimit: '0.00' })
      const g = await dueOut(none, 1)
      const prep = await prepare(t, k.frontDesk, g.stay.id)
      expect(companyRow(prep.data)?.cityLedger).toEqual({
        available: false,
        blocked: `${none.name} has no credit. Take payment.`,
        check: null,
      })
      expect(prep.data.blockers[0]).toMatch(/Folio B still has/)
      const refused = await checkOutWith(t, k.frontDesk, g.stay.id, {
        folioId: companyRow(prep.data)?.id,
      })
      expect(refused.out.data.data?.code).toBe('NO_CREDIT')
      await t.rpc(k.finance.cookie, 'paymentMethods/set', {
        propertyId: k.vi.id,
        method: 'city_ledger',
        enabled: false,
      })
      const acme = await addAccount(t, k.orgId)
      const h = await dueOut(acme, 2)
      const off = await prepare(t, k.frontDesk, h.stay.id)
      expect(companyRow(off.data)?.cityLedger?.blocked).toBe(
        'City ledger is off at Kora Victoria Island.',
      )
      const offOut = await checkOutWith(t, k.frontDesk, h.stay.id, {
        folioId: companyRow(off.data)?.id,
      })
      expect(offOut.out.data.data?.code).toBe('CITY_LEDGER_OFF')
      await t.rpc(k.finance.cookie, 'paymentMethods/set', {
        propertyId: k.vi.id,
        method: 'city_ledger',
        enabled: true,
      })
    })
  })

  describe('approval of kind credit_limit', () => {
    const ask = (folioId: string, reason = 'Company confirmed payment', key = newId()) => ({
      kind: 'credit_limit',
      settlement: { idempotencyKey: key, folioId, checkOut: true, reason },
    })
    const approveHere = (
      action: ReturnType<typeof ask>,
      approver = k.gm,
      pin: string = PINS.tunde,
    ) =>
      rpc<{ id: string; value: string; data?: { code?: string } }>(
        t,
        at(k.frontDesk, k.deviceCookie),
        'approvals/approveHere',
        { ...action, idempotencyKey: newId(), approverMemberId: approver.memberId, pin },
      )

    it('settles with Tunde’s PIN, once; never approved by the requester', async () => {
      const acme = await addAccount(t, k.orgId, { creditLimit: '200000.00' })
      const g = await dueOut(acme, 3)
      const prep = await prepare(t, k.frontDesk, g.stay.id)
      const folioId = companyRow(prep.data)?.id as string
      const approvers = await rpc<{ approvers: { name: string }[]; value: string }>(
        t,
        at(k.frontDesk, k.deviceCookie),
        'approvals/approvers',
        ask(folioId),
      )
      expect(approvers.status).toBe(200)
      expect(approvers.data.value).toBe('100000.00')
      expect(approvers.data.approvers.map((a) => a.name)[0]).toBe('Tunde Bello')
      expect(approvers.data.approvers.map((a) => a.name)).not.toContain('Chiamaka Eze')
      const self = await approveHere(ask(folioId), k.frontDesk, PINS.chiamaka)
      expect(self.data.data?.code).toBe('SELF_APPROVAL')
      const approved = await approveHere(ask(folioId))
      expect(approved.status).toBe(200)
      const choice = { folioId, reason: 'Company confirmed payment', approvalId: approved.data.id }
      const done = await checkOutWith(t, k.frontDesk, g.stay.id, choice)
      expect(done.out.status).toBe(200)
      const [event] = (await auditFor(t, k.orgId, 'folio.settled_to_city_ledger')).filter(
        (e) => (e.after as { accountId: string }).accountId === acme.id,
      )
      expect(event?.approverMemberId).toBe(k.gm.memberId)
      expect(event?.after).toMatchObject({
        how: 'pin_here',
        approverName: 'Tunde Bello',
        exception: 'credit_limit_exceeded',
      })
      // Reversed and checked out again with the same approval: it was used.
      const reversed = await rpc(t, k.gm.cookie, 'checkOut/reverse', {
        idempotencyKey: newId(),
        stayId: g.stay.id,
        reason: 'Checked out by mistake',
      })
      expect(reversed.status).toBe(200)
      const again = await checkOutWith(t, k.frontDesk, g.stay.id, choice)
      expect(again.out.data.data?.code).toBe('APPROVAL_USED')
    })

    it('asks again when the balance changed since the approval, and expires with the business date', async () => {
      const acme = await addAccount(t, k.orgId, { creditLimit: '200000.00' })
      const g = await dueOut(acme, 4)
      const prep = await prepare(t, k.frontDesk, g.stay.id)
      const folioId = companyRow(prep.data)?.id as string
      const approved = await approveHere(ask(folioId))
      expect(approved.status).toBe(200)
      await t.db.transaction(async (tx) =>
        addOpeningBalanceInTx(tx, await accessOf(k.finance.memberId), {
          entityId: k.hospitality.id,
          propertyId: k.vi.id,
          accountId: acme.id,
          legacyNumber: 'VI/2611/0001',
          issueDate: addDays(DAY, -3),
          amount: '5000',
        }),
      )
      const changed = await checkOutWith(t, k.frontDesk, g.stay.id, {
        folioId,
        reason: 'Company confirmed payment',
        approvalId: approved.data.id,
      })
      expect(changed.out.data.data?.code).toBe('APPROVAL_NOT_MATCHING')
      expect(changed.out.data.message).toBe(
        `${acme.name}'s balance changed since Tunde approved. Ask again.`,
      )
      const fresh2 = await approveHere(ask(folioId))
      await setHotel(t, k.vi.id, { businessDate: addDays(day, 3) })
      const late = await checkOutWith(t, k.frontDesk, g.stay.id, {
        folioId,
        reason: 'Company confirmed payment',
        approvalId: fresh2.data.id,
      })
      expect(late.out.data.data?.code).toBe('APPROVAL_EXPIRED')
    })

    it('is refused when the settlement is within the limit', async () => {
      const acme = await addAccount(t, k.orgId)
      const g = await dueOut(acme, 5)
      const prep = await prepare(t, k.frontDesk, g.stay.id)
      const asked = await approveHere(ask(companyRow(prep.data)?.id as string))
      expect(asked.data.data?.code).toBe('APPROVAL_NOT_NEEDED')
    })
  })

  describe('reverse check-out', () => {
    it('voids the invoice the same business date, keeps its number, and the next is one more', async () => {
      const acme = await addAccount(t, k.orgId)
      const g = await dueOut(acme, 0)
      const prep = await prepare(t, k.frontDesk, g.stay.id)
      const done = await checkOutWith(t, k.frontDesk, g.stay.id, {
        folioId: companyRow(prep.data)?.id,
      })
      const first = done.out.data.invoice?.number as string
      const reversed = await rpc(t, k.gm.cookie, 'checkOut/reverse', {
        idempotencyKey: newId(),
        stayId: g.stay.id,
        reason: 'Guest stayed on',
      })
      expect(reversed.status).toBe(200)
      const [invoice] = await invoicesOf(acme.id)
      expect(invoice).toMatchObject({
        numberText: first,
        status: 'void',
        voidedByName: 'Tunde Bello',
        voidReason: 'Guest stayed on',
      })
      const page = await folioOf(t, k.gm, g.stay.id, 'B')
      const b = page.data.folios.find((f) => f.letter === 'B')
      expect(b).toMatchObject({ status: 'open', balance: '300000.00' })
      expect(b?.invoice).toMatchObject({ number: first, status: 'void' })
      const voided = await auditFor(t, k.orgId, 'invoice.voided', invoice?.id)
      expect(voided).toHaveLength(1)
      const [rev] = (await auditFor(t, k.orgId, 'stay.check_out_reversed')).filter(
        (e) => (e.after as { stayId: string }).stayId === g.stay.id,
      )
      expect(rev?.after).toMatchObject({ invoicesVoided: [{ id: invoice?.id, number: first }] })
      // Already void: the trigger keeps the void as it was.
      await expect(
        t.db.execute(
          sql`update city_ledger_invoices set void_reason = 'x' where id = ${invoice?.id}::uuid`,
        ),
      ).rejects.toMatchObject({ cause: { code: '23001' } })
      const again = await checkOutWith(t, k.frontDesk, g.stay.id, {
        folioId: companyRow((await prepare(t, k.frontDesk, g.stay.id)).data)?.id,
      })
      expect(again.out.status).toBe(200)
      const n = Number(first.slice(4))
      expect(again.out.data.invoice?.number).toBe(`KHL-${String(n + 1).padStart(6, '0')}`)
    })

    it('refuses after the business date and leaves the invoice issued', async () => {
      const acme = await addAccount(t, k.orgId)
      const g = await dueOut(acme, 1)
      const prep = await prepare(t, k.frontDesk, g.stay.id)
      await checkOutWith(t, k.frontDesk, g.stay.id, { folioId: companyRow(prep.data)?.id })
      await setHotel(t, k.vi.id, { businessDate: addDays(day, 3) })
      const reversed = await rpc(t, k.gm.cookie, 'checkOut/reverse', {
        idempotencyKey: newId(),
        stayId: g.stay.id,
        reason: 'Guest stayed on',
      })
      expect(reversed.data.data?.code).toBe('REVERSE_NOT_SAME_DAY')
      const [invoice] = await invoicesOf(acme.id)
      expect(invoice?.status).toBe('issued')
    })
  })

  describe('a cancelled stay’s company folio', () => {
    // A company Folio B with a ₦25,000.00 charge (as a no-show penalty routed to the company).
    async function companyFolio(stayId: string, accountId: string) {
      const id = newId()
      const [stay] = await t.db.select().from(stays).where(eq(stays.id, stayId))
      await t.db.insert(folios).values({
        id,
        organizationId: k.orgId,
        propertyId: stay?.propertyId as string,
        reservationId: stay?.reservationId as string,
        stayId,
        letter: 'B',
        number: `${stayId.slice(-6)}-B`,
        payerName: 'Acme',
        corporateAccountId: accountId,
      })
      await t.db.transaction((tx) =>
        writeCharge(
          tx,
          {
            organizationId: k.orgId,
            memberId: k.gm.memberId,
            userName: 'Tunde Bello',
            deviceId: null,
          },
          { propertyId: stay?.propertyId as string, businessDate: day },
          {
            folioId: id,
            code: 'cancellation_penalty',
            breakdown: {
              currency: 'NGN',
              pricing: 'inclusive',
              category: 'accommodation',
              net: '25000.00',
              lines: [],
              rounding: '0.00',
              gross: '25000.00',
            },
            qty: 1,
            unitGross: '25000.00',
            source: 'penalty',
          },
        ),
      )
      return id
    }

    it('settles from the folio for a cancelled stay, and never for a stay still in house', async () => {
      const acme = await addAccount(t, k.orgId)
      const g = await dueOut(acme, 2)
      const inHouseB = await companyFolio(g.stay.id, acme.id)
      const early = await rpc(t, k.frontDesk.cookie, 'cityLedger/settleFolio', {
        idempotencyKey: newId(),
        folioId: inHouseB,
      })
      expect(early.data.data?.code).toBe('NOT_DUE_OUT')
      expect(early.data.message).toBe('Settle the company folio at check-out.')
      const arrival = addDays(fresh(), 3)
      const booked = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
        roomTypeId: k.types.dlk.id,
        ratePlanId: k.bar.id,
        arrival,
        departure: addDays(arrival, 1),
      })
      expect((await cancel(t, k.frontDesk.cookie, booked.id)).status).toBe(200)
      const cancelledB = await companyFolio(booked.stay.id, acme.id)
      const settled = await rpc<{ number: string; amount: string }>(
        t,
        k.frontDesk.cookie,
        'cityLedger/settleFolio',
        { idempotencyKey: newId(), folioId: cancelledB, lpoNumber: 'PO-1' },
      )
      expect(settled.status).toBe(200)
      expect(settled.data).toMatchObject({ amount: '25000.00', accountName: acme.name })
      const [folio] = await t.db.select().from(folios).where(eq(folios.id, cancelledB))
      expect(folio?.status).toBe('settled')
      const [invoice] = (await invoicesOf(acme.id)).filter((i) => i.folioId === cancelledB)
      expect(invoice).toMatchObject({ numberText: settled.data.number, lpoNumber: 'PO-1' })
      const theirs = await rpc(t, k.other.cookie, 'cityLedger/settleFolio', {
        idempotencyKey: newId(),
        folioId: cancelledB,
      })
      expect(theirs.status).toBe(404)
    })
  })

  describe('the departures list', () => {
    it('shows what goes to the company apart from the guest’s part', async () => {
      const acme = await addAccount(t, k.orgId)
      const g = await dueOut(acme, 3)
      const list = await rpc<{
        items: { stayId: string; balance: string | null; company: unknown }[]
      }>(t, k.frontDesk.cookie, 'frontDesk/list', { propertyId: k.vi.id, tab: 'departures' })
      const row = list.data.items.find((r) => r.stayId === g.stay.id)
      expect(row).toMatchObject({
        balance: '0.00',
        company: { amount: '300000.00', name: acme.name },
      })
    })
  })

  describe('scoping', () => {
    it('settles in a PIN session at its hotel, and the VAT registration is as on the issue date', async () => {
      const acme = await addAccount(t, k.orgId)
      const g = await dueOut(acme, 3)
      await t.db.execute(
        sql`update entities set pending_vat_registered = false, pending_vat_from = ${addDays(day, 2)}::date where id = ${k.hospitality.id}::uuid`,
      )
      const pin = await pinSession(t, k, k.frontDesk, PINS.chiamaka)
      const prep = await prepare(t, pin, g.stay.id)
      const done = await checkOutWith(t, pin, g.stay.id, { folioId: companyRow(prep.data)?.id })
      expect(done.out.status).toBe(200)
      await t.db.execute(
        sql`update entities set pending_vat_registered = null, pending_vat_from = null where id = ${k.hospitality.id}::uuid`,
      )
      const [invoice] = await invoicesOf(acme.id)
      expect(invoice?.snapshot).toMatchObject({ issuer: { vatRegistered: false } })
      expect(invoice?.deviceId).toBe(k.device.id)
    })

    it('never shows another group’s folio or account', async () => {
      const page = await rpc<FolioPage>(t, k.other.cookie, 'checkOut/prepare', { stayId: newId() })
      expect(page.status).toBe(404)
      const theirs = await t.db
        .select()
        .from(cityLedgerInvoices)
        .where(and(eq(cityLedgerInvoices.accountId, k.theirs.id)))
      expect(theirs).toHaveLength(0)
    })
  })

  describe('opening balances', () => {
    it('need corporate.credit: a GM who can receive payments is refused', async () => {
      const acme = await addAccount(t, k.orgId)
      const input = {
        entityId: k.hospitality.id,
        propertyId: k.vi.id,
        accountId: acme.id,
        legacyNumber: 'VI/2611/0999',
        issueDate: addDays(DAY, -10),
        amount: '25000',
      }
      await expect(addOpeningBalance(t.db, await accessOf(k.gm.memberId), input)).rejects.toThrow(
        'needs the right to set credit limits',
      )
      const added = await addOpeningBalance(t.db, await accessOf(k.finance.memberId), input)
      expect(added.id).toBeTruthy()
    })
  })

  // The finance member's access, as the middleware loads it (for the opening balance service).
  async function accessOf(memberId: string) {
    const { loadAccess } = await import('../tenancy/access.ts')
    const { members, users } = await import('../db/schema/auth.ts')
    const [row] = await t.db
      .select({ userId: members.userId, name: users.name })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(eq(members.id, memberId))
    const access = await loadAccess(
      t.db,
      k.orgId,
      { id: row?.userId ?? '', name: row?.name ?? '' },
      {
        allFeatures: true,
      },
    )
    if (!access) throw new Error('no access')
    return access
  }
})
