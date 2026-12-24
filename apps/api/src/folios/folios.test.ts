// Folios, postings, payments, refunds, transfers and check-out against the test database through
// the real HTTP flow (spec: stage-1-folios-and-payments.md, "Tests"). Kora Victoria Island, business
// date 25 Nov 2026, taxes as brick 3's starting rules (prices include taxes), live since 16 Nov.
import {
  type AuditEventView,
  addDays,
  Decimal,
  dec,
  type FolioPage,
  newId,
  type Page,
  type PostingView,
  toAmount,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor, PINS } from '../approvals/testing.ts'
import { countOf, submit, thousands } from '../cash/testing.ts'
import { folioPostings, payments, postingTaxLines } from '../db/schema/folios.ts'
import { rooms } from '../db/schema/rooms.ts'
import { setHotel } from '../finance/testing.ts'
import { rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { limitTo, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import {
  charge,
  folioOf,
  inHouse,
  type KoraFolios,
  koraFolios,
  nextRrn,
  openShift,
  options,
  take,
} from './testing.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('folios and payments', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraFolios
  let shiftId: string
  let day = DAY
  // Each guest arrives on a fresh business date, so rooms and availability never run out.
  const fresh = async () => {
    day = addDays(day, 5)
    await setHotel(t, k.vi.id, { businessDate: day })
    return day
  }
  const guest = async (room = 0, nights = 2) => inHouse(t, k, await fresh(), room, nights)

  beforeAll(async () => {
    k = await koraFolios(t)
    shiftId = (await openShift(t, k, k.frontDesk)).id
  })

  const lines = async (postingId: string) =>
    t.db.select().from(postingTaxLines).where(eq(postingTaxLines.postingId, postingId))

  describe('posting a charge', () => {
    it('stores its tax lines, which add up with the net and rounding to the gross', async () => {
      const g = await guest(0)
      const posted = await charge(t, k.frontDesk, g.stay.id, {
        unitGross: '8000',
        reference: 'LDR-1882',
      })
      expect(posted.status).toBe(200)
      const [row] = await t.db
        .select()
        .from(folioPostings)
        .where(eq(folioPostings.id, posted.data.id))
      const stored = await lines(posted.data.id)
      const sum = stored
        .reduce((s, l) => s.plus(l.amount), dec(row?.net ?? '0'))
        .plus(row?.rounding ?? '0')
      expect(toAmount(sum)).toBe('8000.00')
      expect(row?.gross).toBe('8000.00')
      const page = await folioOf(t, k.frontDesk, g.stay.id)
      expect(page.data.folios[0]?.balance).toBe('8000.00')
      expect(page.data.unposted.nights).toHaveLength(2)
      const events = await auditFor(t, k.orgId, 'posting.charged')
      expect(
        events.some((e) => (e.after as { postingId: string }).postingId === posted.data.id),
      ).toBe(true)
    })

    it('adds up for many prices, inclusive (property test over the seeded rules)', async () => {
      const g = await guest(1)
      for (const price of [
        '0.01',
        '1',
        '99.99',
        '1234.57',
        '8000',
        '6500',
        '12345.67',
        '999999.99',
      ]) {
        const posted = await charge(t, k.frontDesk, g.stay.id, { unitGross: price, qty: 3 })
        expect(posted.status).toBe(200)
        const [row] = await t.db
          .select()
          .from(folioPostings)
          .where(eq(folioPostings.id, posted.data.id))
        const stored = await lines(posted.data.id)
        const sum = stored
          .reduce((s, l) => s.plus(l.amount), dec(row?.net ?? '0'))
          .plus(row?.rounding ?? '0')
        expect(toAmount(sum)).toBe(toAmount(dec(price).times(3)))
      }
    })

    it('undoes within 8 seconds for the poster only, then voids with a reason, once', async () => {
      const g = await guest(2)
      const posted = await charge(t, k.frontDesk, g.stay.id)
      const byGm = await rpc(t, k.gm.cookie, 'postings/undo', {
        idempotencyKey: newId(),
        postingId: posted.data.id,
      })
      expect(byGm.data.data?.code).toBe('NOT_YOUR_POSTING')
      const undone = await rpc<PostingView>(t, k.frontDesk.cookie, 'postings/undo', {
        idempotencyKey: newId(),
        postingId: posted.data.id,
      })
      expect(undone.status).toBe(200)
      expect(undone.data.reversedBy?.kind).toBe('undo')
      const again = await rpc(t, k.frontDesk.cookie, 'postings/void', {
        idempotencyKey: newId(),
        postingId: posted.data.id,
        reason: 'Duplicate',
      })
      expect(again.data.data?.code).toBe('ALREADY_REVERSED')
      const second = await charge(t, k.frontDesk, g.stay.id, {
        chargeCode: 'minibar',
        unitGross: '6500',
      })
      const voided = await rpc<PostingView>(t, k.frontDesk.cookie, 'postings/void', {
        idempotencyKey: newId(),
        postingId: second.data.id,
        reason: 'Posted to wrong room',
      })
      expect(voided.status).toBe(200)
      const [event] = (await auditFor(t, k.orgId, 'posting.reversed')).filter(
        (e) => (e.after as { postingId: string }).postingId === second.data.id,
      )
      expect(event?.after).toMatchObject({ kind: 'void', exception: 'void', liveProperty: true })
      const page = await folioOf(t, k.frontDesk, g.stay.id)
      expect(page.data.folios[0]?.balance).toBe('0.00')
      expect(page.data.postings.items).toHaveLength(0)
      expect(page.data.voids).toBe(2)
    })

    it("needs an approval to void someone else's posting, bound to it", async () => {
      const g = await guest(3)
      const posted = await charge(t, k.gm, g.stay.id)
      const refused = await rpc(t, k.frontDesk.cookie, 'postings/void', {
        idempotencyKey: newId(),
        postingId: posted.data.id,
        reason: 'Posted to wrong room',
      })
      expect(refused.data.data?.code).toBe('VOID_NEEDS_APPROVAL')
      const approved = await rpc<{ id: string }>(
        t,
        `${k.frontDesk.cookie}; ${k.deviceCookie}`,
        'approvals/approveHere',
        {
          kind: 'posting_void',
          void: { postingId: posted.data.id, reason: 'Posted to wrong room' },
          idempotencyKey: newId(),
          approverMemberId: k.gm.memberId,
          pin: PINS.tunde,
        },
      )
      expect(approved.status).toBe(200)
      const wrongReason = await rpc(t, k.frontDesk.cookie, 'postings/void', {
        idempotencyKey: newId(),
        postingId: posted.data.id,
        reason: 'Duplicate',
        approvalId: approved.data.id,
      })
      expect(wrongReason.data.data?.code).toBe('APPROVAL_NOT_MATCHING')
      const voided = await rpc(t, k.frontDesk.cookie, 'postings/void', {
        idempotencyKey: newId(),
        postingId: posted.data.id,
        reason: 'Posted to wrong room',
        approvalId: approved.data.id,
      })
      expect(voided.status).toBe(200)
    })

    it('refuses any update or delete of postings, tax lines and payments', async () => {
      await expect(t.db.execute(sql`update folio_postings set gross = 1`)).rejects.toThrow()
      await expect(t.db.execute(sql`delete from posting_tax_lines`)).rejects.toThrow()
    })

    it("keeps another group's folio out of sight", async () => {
      const g = await guest(4)
      const seen = await folioOf(t, k.other, g.stay.id)
      expect(seen.status).toBe(404)
    })
  })

  describe('taking payments', () => {
    it('needs an open shift of your own', async () => {
      const g = await guest(5)
      const refused = await take(t, k.gm, g.stay.id, [{ method: 'cash', amount: '1000' }])
      expect(refused.data.data?.code).toBe('NO_OPEN_SHIFT')
    })

    it('splits US$ cash and POS in one step, at the server rate, change in naira', async () => {
      const g = await guest(0, 3)
      await charge(t, k.frontDesk, g.stay.id, { unitGross: '30000' })
      const rrn = nextRrn()
      const taken = await take(t, k.frontDesk, g.stay.id, [
        { method: 'pos_terminal', amount: '20000', posTerminalId: k.terminal.id, reference: rrn },
        { method: 'cash', currency: 'USD', amount: '10' },
      ])
      expect(taken.status).toBe(200)
      expect(taken.data.payments[1]).toMatchObject({ amountNgn: '10000.00', changeNgn: '6200.00' })
      expect(taken.data.balance).toBe('0.00')
      // The same RRN on another folio is refused, naming the booking.
      const other = await inHouse(t, k, day, 1, 3)
      const reused = await take(t, k.frontDesk, other.stay.id, [
        { method: 'pos_terminal', amount: '5000', posTerminalId: k.terminal.id, reference: rrn },
      ])
      expect(reused.data.data?.code).toBe('REFERENCE_USED')
      expect(reused.data.message).toContain(g.number)
    })

    // Round 2 N1: the desk measures foreign cash against the amount due (with nights still to
    // post, more than the posted balance) and says what the line pays; the rest is change.
    // Round 2 N1: foreign cash pays what the desk says it covers, never more than is due on the
    // server's own figures (the balance plus the nights still to post), and credit only by choice.
    describe('foreign cash against the amount due', () => {
      const dueOf = async (stayId: string) =>
        (await folioOf(t, k.frontDesk, stayId)).data.dueAtCheckOut
      const audited = async (paymentId: string) =>
        (
          await t.db.execute<{ after: Record<string, unknown> }>(
            sql`select after from audit_events where action = 'payment.taken' and after->>'paymentId' = ${paymentId}`,
          )
        ).rows[0]?.after

      it('pays up to the cover, the rest as change, and records the cover', async () => {
        const g = await guest(1, 3)
        await charge(t, k.frontDesk, g.stay.id, { unitGross: '10000' })
        // $10 = ₦16,200 at ₦1,620; the desk says it covers ₦15,000 (within what is due).
        const taken = await take(t, k.frontDesk, g.stay.id, [
          { method: 'cash', currency: 'USD', amount: '10', coverNgn: '15000.00' },
        ])
        expect(taken.status).toBe(200)
        expect(taken.data.payments[0]).toMatchObject({
          amountNgn: '15000.00',
          changeNgn: '1200.00',
        })
        expect(taken.data.balance).toBe('-5000.00')
        expect(await audited(taken.data.payments[0]?.id ?? '')).toMatchObject({
          coverNgn: '15000.00',
          keepAsCredit: false,
          changeNgn: '1200.00',
        })
      })

      it('never applies a cover above what is due: the extra is change, not credit', async () => {
        const g = await guest(1, 3)
        const due = await dueOf(g.stay.id)
        const taken = await take(t, k.frontDesk, g.stay.id, [
          { method: 'cash', currency: 'USD', amount: '1000', coverNgn: '9999999.00' },
        ])
        expect(taken.status).toBe(200)
        expect(taken.data.payments[0]?.amountNgn).toBe(due)
        expect(taken.data.payments[0]?.changeNgn).toBe(toAmount(dec('1620000').minus(due)))
        expect(await dueOf(g.stay.id)).toBe('0.00')
      })

      it('never applies more than the notes are worth', async () => {
        const g = await guest(1, 3)
        const taken = await take(t, k.frontDesk, g.stay.id, [
          { method: 'cash', currency: 'USD', amount: '10', coverNgn: '50000.00' },
        ])
        expect(taken.data.payments[0]).toMatchObject({ amountNgn: '16200.00', changeNgn: '0.00' })
      })

      it('refuses a cover of ₦0.00', async () => {
        const g = await guest(1, 3)
        const taken = await take(t, k.frontDesk, g.stay.id, [
          { method: 'cash', currency: 'USD', amount: '10', coverNgn: '0.00' },
        ])
        expect(taken.status).toBe(400)
      })

      it('gives change on a replay whose cover went stale after the balance dropped', async () => {
        const g = await guest(1, 3)
        const due = await dueOf(g.stay.id)
        // Another payment lands first; the device's line still says it covers the old amount due.
        await take(t, k.frontDesk, g.stay.id, [
          { method: 'cash', amount: toAmount(dec(due).minus('10000')) },
        ])
        const late = await take(t, k.frontDesk, g.stay.id, [
          { method: 'cash', currency: 'USD', amount: '10', coverNgn: due },
        ])
        expect(late.status).toBe(200)
        expect(late.data.payments[0]).toMatchObject({ amountNgn: '10000.00', changeNgn: '6200.00' })
        expect(await dueOf(g.stay.id)).toBe('0.00')
      })

      it('measures two foreign lines in one step against what is left after the first', async () => {
        const g = await guest(1, 3)
        const due = dec(await dueOf(g.stay.id))
        const first = toAmount(due.minus('5000'))
        const notes = due.dividedBy('1620').toDecimalPlaces(0, Decimal.ROUND_UP).toFixed(0)
        const both = await take(t, k.frontDesk, g.stay.id, [
          { method: 'cash', currency: 'USD', amount: notes, coverNgn: first },
          { method: 'cash', currency: 'USD', amount: '10', coverNgn: toAmount(due) },
        ])
        expect(both.status).toBe(200)
        expect(both.data.payments[0]?.amountNgn).toBe(first)
        expect(both.data.payments[1]).toMatchObject({ amountNgn: '5000.00', changeNgn: '11200.00' })
      })

      it('refuses a second foreign line left with nothing to pay, and takes neither', async () => {
        const g = await guest(1, 3)
        const due = await dueOf(g.stay.id)
        const notes = dec(due).dividedBy('1620').toDecimalPlaces(0, Decimal.ROUND_UP).toFixed(0)
        const none = await take(t, k.frontDesk, g.stay.id, [
          { method: 'cash', currency: 'USD', amount: notes, coverNgn: due },
          { method: 'cash', currency: 'USD', amount: '10', coverNgn: due },
        ])
        expect(none.status).toBe(409)
        expect((none.data as { data?: { code?: string } }).data?.code).toBe('NOTHING_LEFT_TO_PAY')
        expect(await dueOf(g.stay.id)).toBe(due)
      })

      it('keeps it all as credit only when the person chose it, and says so on the audit', async () => {
        const g = await guest(1, 3)
        const due = dec(await dueOf(g.stay.id))
        const notes = due.dividedBy('1620').toDecimalPlaces(0, Decimal.ROUND_UP).plus(10).toFixed(0)
        const kept = await take(t, k.frontDesk, g.stay.id, [
          { method: 'cash', currency: 'USD', amount: notes, keepAsCredit: true },
        ])
        const worth = toAmount(dec(notes).times('1620'))
        expect(kept.data.payments[0]).toMatchObject({ amountNgn: worth, changeNgn: '0.00' })
        expect(await audited(kept.data.payments[0]?.id ?? '')).toMatchObject({ keepAsCredit: true })
      })
    })

    it('is idempotent: a resend returns the first payment', async () => {
      const g = await guest(2, 3)
      const body = {
        idempotencyKey: newId(),
        stayId: g.stay.id,
        letter: 'A',
        lines: [{ id: newId(), method: 'cash', currency: 'NGN', amount: '5000' }],
        occurredAt: new Date().toISOString(),
        businessDate: DAY,
      }
      const first = await rpc<{ payments: { id: string }[] }>(
        t,
        k.frontDesk.cookie,
        'payments/take',
        body,
      )
      const second = await rpc<{ payments: { id: string }[] }>(
        t,
        k.frontDesk.cookie,
        'payments/take',
        body,
      )
      expect(second.data.payments[0]?.id).toBe(first.data.payments[0]?.id)
      const rows = await t.db
        .select()
        .from(payments)
        .where(
          eq(payments.folioId, (await folioOf(t, k.frontDesk, g.stay.id)).data.folios[0]?.id ?? ''),
        )
      expect(rows).toHaveLength(1)
      await expect(t.db.execute(sql`update payments set amount = 1`)).rejects.toThrow()
      await expect(t.db.execute(sql`delete from payments`)).rejects.toThrow()
    })

    it('offers the shift, methods, terminals and the US$ rate', async () => {
      const offered = await options(t, k.frontDesk, k.vi.id)
      expect(offered.data.shift?.id).toBe(shiftId)
      expect(offered.data.pos.terminals[0]?.atMyDrawer).toBe(true)
      expect(offered.data.fx.find((f) => f.currency === 'USD')?.cbn?.rate).toBe('1620')
    })
  })

  describe('refunds and transfers', () => {
    it('refunds within the limit, asks above it, and never past the credit', async () => {
      const g = await guest(3, 3)
      await take(t, k.frontDesk, g.stay.id, [{ method: 'cash', amount: '50000' }])
      const folioId = (await folioOf(t, k.frontDesk, g.stay.id)).data.folios[0]?.id ?? ''
      const over = await rpc(t, k.frontDesk.cookie, 'payments/refund', {
        idempotencyKey: newId(),
        id: newId(),
        folioId,
        originalPaymentId: null,
        amount: '60000',
        method: 'cash',
        reason: 'Unused deposit',
      })
      expect(over.data.data?.code).toBe('REFUND_OVER_CREDIT')
      const ok = await rpc(t, k.frontDesk.cookie, 'payments/refund', {
        idempotencyKey: newId(),
        id: newId(),
        folioId,
        originalPaymentId: null,
        amount: '20000',
        method: 'cash',
        reason: 'Unused deposit',
      })
      expect(ok.status).toBe(200)
      const key = newId()
      const body = {
        idempotencyKey: key,
        id: newId(),
        folioId,
        originalPaymentId: null,
        amount: '20000.01',
        method: 'cash' as const,
        reason: 'Unused deposit',
      }
      const needs = await rpc(t, k.frontDesk.cookie, 'payments/refund', body)
      expect(needs.data.data?.code).toBe('REFUND_OVER_LIMIT')
      const approved = await rpc<{ id: string }>(
        t,
        `${k.frontDesk.cookie}; ${k.deviceCookie}`,
        'approvals/approveHere',
        {
          kind: 'refund',
          refund: {
            idempotencyKey: key,
            folioId,
            originalPaymentId: null,
            amount: '20000.01',
            method: 'cash',
            reason: 'Unused deposit',
          },
          idempotencyKey: newId(),
          approverMemberId: k.gm.memberId,
          pin: PINS.tunde,
        },
      )
      expect(approved.status).toBe(200)
      const refunded = await rpc(t, k.frontDesk.cookie, 'payments/refund', {
        ...body,
        approvalId: approved.data.id,
      })
      expect(refunded.status).toBe(200)
      const events = await auditFor(t, k.orgId, 'payment.refunded')
      expect(events.every((e) => (e.after as { exception: string }).exception === 'refund')).toBe(
        true,
      )
    })

    it('never refunds more on a payment than it brought in, with earlier refunds counted', async () => {
      const g = await guest(1, 3)
      const taken = await take(t, k.frontDesk, g.stay.id, [
        { method: 'cash', amount: '10000' },
        { method: 'cash', amount: '8000' },
      ])
      const [small] = taken.data.payments
      const folioId = (await folioOf(t, k.frontDesk, g.stay.id)).data.folios[0]?.id ?? ''
      const refund = (amount: string) =>
        rpc(t, k.frontDesk.cookie, 'payments/refund', {
          idempotencyKey: newId(),
          id: newId(),
          folioId,
          originalPaymentId: small?.id,
          amount,
          method: 'cash',
          reason: 'Unused deposit',
        })
      // ₦18,000.00 credit, but the ₦10,000.00 payment caps a refund tied to it.
      const over = await refund('12000')
      expect(over.data.data?.code).toBe('REFUND_OVER_PAYMENT')
      expect(over.data.message).toBe('That payment was ₦10,000.00. Refund up to ₦10,000.00.')
      expect((await refund('6000')).status).toBe(200)
      const again = await refund('4000.01')
      expect(again.data.message).toBe(
        'That payment was ₦10,000.00 and part was refunded already. Refund up to ₦4,000.00.',
      )
      expect((await refund('4000')).status).toBe(200)
      const events = await auditFor(t, k.orgId, 'payment.refunded')
      expect(
        events.filter(
          (e) => (e.after as { originalPaymentId: string }).originalPaymentId === small?.id,
        ),
      ).toHaveLength(2)
      // Fix brief D15: the reservation's audit trail shows the money on its folios too.
      const trail = await rpc<Page<AuditEventView>>(t, k.gm.cookie, 'audit/list', {
        entityType: 'reservation',
        entityId: g.id,
        pageSize: 50,
      })
      const actions = trail.data.items.map((e) => e.action)
      expect(actions.filter((a) => a === 'payment.taken')).toHaveLength(2)
      expect(actions.filter((a) => a === 'payment.refunded')).toHaveLength(2)
      expect(actions).toContain('reservation.created')
      // Never another booking's money.
      const other = await guest(2, 1)
      await take(t, k.frontDesk, other.stay.id, [{ method: 'cash', amount: '1000' }])
      const later = await rpc<Page<AuditEventView>>(t, k.gm.cookie, 'audit/list', {
        entityType: 'reservation',
        entityId: g.id,
        pageSize: 50,
      })
      expect(later.data.total).toBe(trail.data.total)
    })

    it('never voids a refund, and never refunds a voided payment', async () => {
      const g = await guest(3, 2)
      const taken = await take(t, k.frontDesk, g.stay.id, [
        { method: 'cash', amount: '5000' },
        { method: 'cash', amount: '3000' },
      ])
      const [voidedOne, kept] = taken.data.payments
      const folioId = (await folioOf(t, k.frontDesk, g.stay.id)).data.folios[0]?.id ?? ''
      const refund = (originalPaymentId: string | undefined, amount: string) =>
        rpc(t, k.frontDesk.cookie, 'payments/refund', {
          idempotencyKey: newId(),
          id: newId(),
          folioId,
          originalPaymentId,
          amount,
          method: 'cash',
          reason: 'Unused deposit',
        })
      expect((await refund(kept?.id, '1000')).status).toBe(200)
      const page = await folioOf(t, k.frontDesk, g.stay.id)
      const refundRow = page.data.postings.items.find((p) => p.kind === 'refund')
      // A refund has no Void, and the server refuses one.
      expect(refundRow?.actions.void).toBeNull()
      const voidRefund = await rpc(t, k.frontDesk.cookie, 'postings/void', {
        idempotencyKey: newId(),
        postingId: refundRow?.id,
        reason: 'Posted to wrong room',
      })
      expect(voidRefund.status).not.toBe(200)
      // The ₦5,000.00 payment voided: nothing of it to give back, though the folio has credit.
      const voided = await rpc(t, k.frontDesk.cookie, 'payments/void', {
        idempotencyKey: newId(),
        paymentId: voidedOne?.id,
        reason: 'Duplicate',
      })
      expect(voided.status).toBe(200)
      expect((await refund(voidedOne?.id, '1000')).status).toBe(404)
      // What's left on the kept payment is still refundable.
      expect((await refund(kept?.id, '2000')).status).toBe(200)
    })

    it('keeps a reservation’s audit trail to its own organization and hotels', async () => {
      const g = await guest(5, 1)
      await take(t, k.frontDesk, g.stay.id, [{ method: 'cash', amount: '2000' }])
      const trail = (who: { cookie: string }, entityId: string) =>
        rpc<Page<AuditEventView>>(t, who.cookie, 'audit/list', {
          entityType: 'reservation',
          entityId,
          pageSize: 50,
        })
      const own = await trail(k.gm, g.id)
      expect(own.data.items.map((e) => e.action)).toContain('payment.taken')
      // Another group's owner, and a GM limited to Ikeja, see nothing of it.
      expect((await trail(k.other, g.id)).data.total).toBe(0)
      const ikejaGm = await person(t, k.orgId, 'Chidi Eze', 'general_manager')
      await limitTo(t, k.owner, ikejaGm, [k.ikeja.id])
      expect((await trail(ikejaGm, g.id)).data.total).toBe(0)
      // Not an id: refused as a bad request, never a server error.
      expect((await trail(k.gm, 'VI-2612-0483')).status).toBe(400)
    })

    it('waits for a manager to confirm a transfer before check-out, never the taker', async () => {
      const g = await guest(4, 1)
      const prep = await rpc<{ nightsTotal: string; blockers: string[] }>(
        t,
        k.frontDesk.cookie,
        'checkOut/prepare',
        { stayId: g.stay.id },
      )
      expect(prep.status).toBe(200)
      // Pays the one night by transfer.
      await t.db.execute(sql`select 1`)
      const due = prep.data.nightsTotal
      const transfer = await take(t, k.frontDesk, g.stay.id, [
        {
          method: 'bank_transfer',
          amount: due,
          reference: `100004${newId().slice(-8).replace(/-/g, '0')}`,
        },
      ])
      expect(transfer.status).toBe(200)
      const paymentId = transfer.data.payments[0]?.id ?? ''
      const self = await rpc(t, k.frontDesk.cookie, 'payments/confirmTransfer', {
        idempotencyKey: newId(),
        paymentId,
      })
      expect(self.status).toBe(403)
      // Moves the business date to the departure, then tries.
      const version = (await folioOf(t, k.frontDesk, g.stay.id)).data.stay.version
      const blocked = await rpc(t, k.frontDesk.cookie, 'checkOut/checkOut', {
        idempotencyKey: newId(),
        stayId: g.stay.id,
        version,
      })
      expect(blocked.data.data?.code).toBe('TRANSFER_NOT_CONFIRMED')
      const confirmed = await rpc(t, k.gm.cookie, 'payments/confirmTransfer', {
        idempotencyKey: newId(),
        paymentId,
      })
      expect(confirmed.data.message ?? confirmed.status).toBe(200)
      const out = await rpc<{ nightsPosted: number; early: boolean }>(
        t,
        k.frontDesk.cookie,
        'checkOut/checkOut',
        {
          idempotencyKey: newId(),
          stayId: g.stay.id,
          version,
        },
      )
      expect(out.status).toBe(200)
      expect(out.data.nightsPosted).toBe(1)
      const [room] = await t.db.select().from(rooms).where(eq(rooms.id, g.room.id))
      expect(room?.housekeepingStatus).toBe('dirty')
      const page = await folioOf(t, k.frontDesk, g.stay.id)
      expect(page.data.folios[0]?.status).toBe('settled')
      // A reversal: not by the person who checked out; a GM can.
      const own = await rpc(t, k.frontDesk.cookie, 'checkOut/reverse', {
        idempotencyKey: newId(),
        stayId: g.stay.id,
        reason: 'Wrong guest',
      })
      expect(own.status).toBe(403)
      const reversed = await rpc<FolioPage['stay']>(t, k.gm.cookie, 'checkOut/reverse', {
        idempotencyKey: newId(),
        stayId: g.stay.id,
        reason: 'Wrong guest',
      })
      expect(reversed.status).toBe(200)
      expect(reversed.data.status).toBe('checked_in')
      // The night stays posted once: a second charge for it is impossible.
      await expect(
        t.db.execute(sql`insert into room_night_charges (organization_id, property_id, stay_id, stay_night_id, generation, posting_id)
          select organization_id, property_id, stay_id, stay_night_id, 2, posting_id from room_night_charges where stay_id = ${g.stay.id}::uuid`),
      ).rejects.toThrow()
    })
  })

  describe('Folio B and moves', () => {
    it('moves a charge to Folio B with the same tax lines', async () => {
      const g = await guest(5, 2)
      const added = await rpc(t, k.frontDesk.cookie, 'folios/addB', {
        stayId: g.stay.id,
        payerName: 'Lumière SARL',
      })
      expect(added.status).toBe(200)
      const posted = await charge(t, k.frontDesk, g.stay.id)
      const moved = await rpc<{ moved: number }>(t, k.frontDesk.cookie, 'postings/move', {
        idempotencyKey: newId(),
        postingIds: [posted.data.id],
        toLetter: 'B',
        reason: 'Company pays',
      })
      expect(moved.data.moved).toBe(1)
      const a = await folioOf(t, k.frontDesk, g.stay.id, 'A')
      const b = await folioOf(t, k.frontDesk, g.stay.id, 'B')
      expect(a.data.folios.find((f) => f.letter === 'A')?.balance).toBe('0.00')
      expect(b.data.folios.find((f) => f.letter === 'B')?.balance).toBe('8000.00')
      expect(b.data.postings.items[0]?.moveNote).toBe('Moved from Folio A')
      expect(b.data.postings.items[0]?.taxLines.length).toBeGreaterThan(0)
    })
  })

  describe("the shift's expected totals", () => {
    it('include cash, change given, refunds and POS when the count is submitted', async () => {
      const halima = k.cashier
      const shift = await openShift(t, k, halima, k.desk2.id)
      const g = await guest(0, 4)
      await charge(t, k.frontDesk, g.stay.id, { unitGross: '10000' })
      await take(t, halima, g.stay.id, [
        { method: 'cash', amount: '4000' },
        // Round 2 N1: the desk's cover; the change still comes out of the drawer's naira.
        { method: 'cash', currency: 'USD', amount: '10', coverNgn: '6000.00' },
      ])
      const [counted] = [
        await submit(
          t,
          halima,
          countOf(shift, thousands(20), { pos: '0', foreign: [{ currency: 'USD', amount: '10' }] }),
        ),
      ]
      expect(counted?.status).toBe(200)
      const countedLines =
        (counted?.data as { lines?: { kind: string; currency: string; expected: string }[] })
          ?.lines ?? []
      const cash = countedLines.find((l) => l.kind === 'cash' && l.currency === 'NGN')
      // Float 20,000 + 4,000 − change (16,200 − 6,000 owed = 10,200).
      expect(cash?.expected).toBe('13800.00')
      const usd = countedLines.find((l) => l.currency === 'USD')
      expect(usd?.expected).toBe('10.00')
      // A payment on the counted shift is refused.
      const late = await take(t, halima, g.stay.id, [{ method: 'cash', amount: '1' }])
      expect(late.data.data?.code).toBe('SHIFT_NOT_OPEN')
    })
  })

  it('keeps references unique: one transfer alert pays one bill', async () => {
    const ref = `REF${newId().slice(-10).replace(/-/g, '')}`
    const a = await guest(1, 4)
    const b = await inHouse(t, k, day, 2, 4)
    const [first, second] = await Promise.all([
      take(t, k.frontDesk, a.stay.id, [
        { method: 'bank_transfer', amount: '1000', reference: ref },
      ]),
      take(t, k.frontDesk, b.stay.id, [
        { method: 'bank_transfer', amount: '1000', reference: ref },
      ]),
    ])
    expect([first.status, second.status].sort()).toEqual([200, 409])
    const rows = await t.db
      .select()
      .from(payments)
      .where(and(eq(payments.reference, ref.toUpperCase())))
    expect(rows).toHaveLength(1)
  })

  it('confirms a transfer from the inbox in the approver’s transaction', async () => {
    const g = await guest(3, 2)
    const taken = await take(t, k.frontDesk, g.stay.id, [
      {
        method: 'bank_transfer',
        amount: '2000',
        reference: `INB${newId().slice(-10).replace(/-/g, '')}`,
      },
    ])
    const paymentId = taken.data.payments[0]?.id ?? ''
    const asked = await rpc<{ id: string }>(t, k.frontDesk.cookie, 'approvals/request', {
      kind: 'transfer_confirmation',
      transfer: { paymentId },
      idempotencyKey: newId(),
      approverMemberId: k.gm.memberId,
    })
    expect(asked.status).toBe(200)
    const approved = await rpc(t, k.gm.cookie, 'approvals/approve', {
      id: asked.data.id,
      pin: PINS.tunde,
    })
    expect(approved.status).toBe(200)
    const page = await folioOf(t, k.frontDesk, g.stay.id)
    expect(page.data.folios[0]?.unconfirmed).toEqual([])
    const [event] = (await auditFor(t, k.orgId, 'payment.transfer_confirmed')).filter(
      (e) => (e.after as { paymentId: string }).paymentId === paymentId,
    )
    expect(event?.after).toMatchObject({ how: 'inbox', confirmedBy: 'Tunde Bello' })
  })

  it('voids a payment on its open shift, and frees its reference', async () => {
    const g = await guest(4, 2)
    const rrn = nextRrn()
    const taken = await take(t, k.frontDesk, g.stay.id, [
      { method: 'pos_terminal', amount: '3000', posTerminalId: k.terminal.id, reference: rrn },
    ])
    const paymentId = taken.data.payments[0]?.id ?? ''
    const voided = await rpc(t, k.frontDesk.cookie, 'payments/void', {
      idempotencyKey: newId(),
      paymentId,
      reason: 'Duplicate',
    })
    expect(voided.status).toBe(200)
    const rows = await t.db.select().from(payments).where(eq(payments.reversesId, paymentId))
    expect(rows[0]).toMatchObject({ direction: 'out', shiftId, amountNgn: '3000.00' })
    const again = await take(t, k.frontDesk, g.stay.id, [
      { method: 'pos_terminal', amount: '3000', posTerminalId: k.terminal.id, reference: rrn },
    ])
    expect(again.status).toBe(200)
  })

  it('never lets a payment slip past a count submitted at the same moment', async () => {
    const who = k.finance
    const desk3 = await t.rpc<{ id: string; message?: string }>(
      k.finance.cookie,
      'cash/drawers/create',
      {
        propertyId: k.vi.id,
        name: 'Desk 3',
        posTerminalIds: [],
        reason: 'A third desk for the race test',
      },
    )
    if (!desk3.data.id) throw new Error(`drawer failed: ${desk3.data.message}`)
    for (let round = 0; round < 10; round++) {
      const shift = await openShift(t, k, who, desk3.data.id)
      const g = await guest(round % 6, 1)
      const [paid, counted] = await Promise.all([
        take(t, who, g.stay.id, [{ method: 'cash', amount: '1000' }]),
        submit(
          t,
          who,
          countOf(shift, thousands(20), { pos: '0', foreign: [{ currency: 'USD', amount: '0' }] }),
        ),
      ])
      expect(counted.data.message ?? counted.status).toBe(200)
      const cash = (
        counted.data as { lines?: { kind: string; currency: string; expected: string }[] }
      ).lines?.find((l) => l.kind === 'cash' && l.currency === 'NGN')
      // Either the count expected the payment, or the payment was refused.
      if (paid.status === 200) expect(cash?.expected).toBe('21000.00')
      else expect(cash?.expected).toBe('20000.00')
      await t.rpc(who.cookie, 'cash/close', {
        idempotencyKey: newId(),
        shiftId: shift.id,
        version: (counted.data as { version: number }).version,
        floatKept: '0.00',
        reason: 'Test round, counted to the safe',
        bagNumber: `T-${round}`,
        ...(paid.status === 200 ? {} : {}),
      })
    }
  })
})
