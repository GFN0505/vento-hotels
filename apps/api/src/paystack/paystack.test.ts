// Paystack at the desk through the real HTTP flow (spec: stage-1-paystack-desk-payments.md, "Tests"):
// Kora Victoria Island (live) on 25 Nov 2026, Kora Hospitality Ltd's Paystack paying into Zenith
// ••••4471, fee paid by the guest. Paystack itself is in memory (MemoryPaystack): Verify returns what
// the test says the guest paid; webhooks are signed with the real HMAC.
import {
  addDays,
  dec,
  type FolioPage,
  newId,
  type PaymentRequestView,
  type PaystackCard,
  toAmount,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { shiftPayments } from '../cash/shifts/expected.ts'
import { folios, payments } from '../db/schema/folios.ts'
import { auditEvents } from '../db/schema/governance.ts'
import {
  paymentProviderConnections,
  paymentRequests,
  providerEvents,
  providerSettlements,
} from '../db/schema/paystack.ts'
import { folioOf, inHouse, type KoraFolios, koraFolios, openShift } from '../folios/testing.ts'
import { signatureOf } from '../integrations/paystack/mapping.ts'
import type { JobData, JobName } from '../jobs/queue.ts'
import { importFile, statementCsv } from '../matching/testing.ts'
import { bookStay, detailOf, rpc } from '../reservations/change/testing.ts'
import { nigerian } from '../reservations/check-in/testing.ts'
import { DAY, quote } from '../reservations/testing.ts'
import { roomsOf } from '../tape-chart/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { sweepRequests } from './checks.ts'
import { processEvent } from './events.ts'
import { recordProviderPayment } from './record.ts'
import { openSecret } from './secrets.ts'
import { syncSettlements } from './settlements.ts'
import {
  ask,
  chargeBody,
  connect,
  depsOf,
  LIVE_KEY,
  paid,
  postWebhook,
  TEST_KEY,
  tokenOf,
} from './testing.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('Paystack at the desk', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraFolios
  let room = 0
  const sent: { name: JobName; data: JobData<JobName> }[] = []

  beforeAll(async () => {
    k = await koraFolios(t)
    await openShift(t, k, k.frontDesk)
    // Webhook events go to a queue the test works by hand.
    t.payments.queue = {
      async send(name, data) {
        sent.push({ name, data })
      },
    }
  })

  // A booking of its own a few weeks out (its payments are deposits); one room night each.
  const guest = async () => {
    const arrival = addDays(DAY, 20 + room++)
    return bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival,
      departure: addDays(arrival, 1),
    })
  }
  const workQueue = async () => {
    for (const job of sent.splice(0)) {
      if (job.name === 'paystack.event') {
        await processEvent(depsOf(t), (job.data as { eventId: string }).eventId).catch(() => {})
      }
    }
  }

  describe('connection', () => {
    it('checks the key with Paystack, refuses a test key on a live hotel and needs finance', async () => {
      t.paystack.keys.add(TEST_KEY)
      const rejected = await connect(t, k, { secretKey: 'sk_live_madeUpKey1234' })
      expect(rejected.data.message).toBe(
        "Paystack didn't accept this key. Copy it again from your Paystack dashboard.",
      )
      const test = await connect(t, k, { secretKey: TEST_KEY })
      expect(test.data.message).toBe(
        'This is a test key. Kora Victoria Island is live; connect the live key.',
      )
      const desk = await rpc(t, k.frontDesk.cookie, 'paystack/connection/connect', {
        propertyId: k.vi.id,
        secretKey: LIVE_KEY,
        paysIntoBankAccountId: k.zenith.id,
      })
      expect(desk.status).toBe(403)
      // Paystack can't change while nobody is connected.
      const none = await rpc(t, k.finance.cookie, 'paystack/connection/rotateWebhook', {
        propertyId: k.vi.id,
      })
      expect(none.data.data?.code).toBe('PAYSTACK_NOT_CONNECTED')
    })

    it('connects, seals the key, never returns or audits it, and emails the owners', async () => {
      const connected = await connect(t, k)
      expect(connected.status).toBe(200)
      const card = connected.data
      expect(card.connection).toMatchObject({
        provider: 'paystack',
        mode: 'live',
        keyLast4: '4f2a',
        feePayer: 'guest',
        paysInto: { label: 'Zenith Bank ••••4471' },
      })
      expect(card.connection?.feeRates[0]?.words).toBe(
        '1.5% + ₦100, ₦100 waived under ₦2,500, capped at ₦2,000',
      )
      expect(card.connection?.webhookUrl).toMatch(/^http:\/\/localhost:5180\/webhooks\/paystack\//)
      expect(JSON.stringify(card)).not.toContain(LIVE_KEY)
      // The front desk reads Settings › Payments? No: but the GM does, without the webhook URL.
      const gm = await rpc<PaystackCard>(t, k.gm.cookie, 'paystack/connection/get', {
        propertyId: k.vi.id,
      })
      expect(JSON.stringify(gm.data)).not.toContain(LIVE_KEY)
      // Sealed at rest.
      const [row] = await t.db
        .select()
        .from(paymentProviderConnections)
        .where(eq(paymentProviderConnections.id, card.connection?.id ?? ''))
      expect(row?.secretKeySealed.startsWith('v1.')).toBe(true)
      expect(JSON.stringify(row)).not.toContain(LIVE_KEY)
      const audits = await t.db
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.organizationId, k.orgId))
      expect(JSON.stringify(audits)).not.toContain(LIVE_KEY)
      const [event] = await auditFor(t, k.orgId, 'paystack.connected')
      expect(event?.after).toMatchObject({
        keyEnding: '4f2a',
        exception: 'setup_changed',
        liveProperty: true,
      })
      expect(t.email.lastTo(k.owner.email)?.text).toContain(
        "Kora Hospitality Ltd's Paystack account was changed by Kunle Ade",
      )
      // A security alert: from Vento on the shared address, not the hotel (decision 0049).
      expect(t.email.lastTo(k.owner.email)?.fromName).toBeUndefined()
      expect(t.email.lastTo(k.owner.email)?.fromLocalPart).toBeUndefined()
      const again = await connect(t, k)
      expect(again.data.data?.code).toBe('PAYSTACK_ALREADY_CONNECTED')
    })

    it('needs every hotel of the company within access; a PIN session never changes it', async () => {
      const limited = await rpc(t, k.viFinance.cookie, 'paystack/connection/rotateWebhook', {
        propertyId: k.vi.id,
      })
      // Folake is limited to Victoria Island; Kora Ikeja GRA belongs to the same company.
      expect([403]).toContain(limited.status)
      const other = await rpc(t, k.other.cookie, 'paystack/connection/get', { propertyId: k.vi.id })
      expect(other.status).toBe(404)
    })
  })

  describe('requests', () => {
    it("offers Paystack in Take payment with the company's fee rate", async () => {
      const options = await rpc<{ paystack: { feePayer: string; blocked: string | null } }>(
        t,
        k.frontDesk.cookie,
        'payments/options',
        { propertyId: k.vi.id },
      )
      expect(options.data.paystack).toMatchObject({ feePayer: 'guest', blocked: null })
    })

    it('shows a one-time account for the amount plus the fee, one per folio', async () => {
      const g = await guest()
      const shown = await ask(t, k.frontDesk, g.stay.id, 'transfer', '299900.00')
      expect(shown.status).toBe(200)
      expect(shown.data).toMatchObject({
        status: 'waiting',
        applied: '299900.00',
        guestFee: '2000.00',
        gross: '301900.00',
        account: { number: '9912345678', bank: 'Paystack-Titan' },
      })
      // Paystack got ids and an address we own, nothing about the guest.
      const last = t.paystack.requests.at(-1)
      expect(last?.email).toMatch(/^vh_.+@guests\.vento\.invalid$/)
      expect(Object.keys(last?.metadata ?? {}).sort()).toEqual([
        'entityId',
        'organizationId',
        'propertyId',
        'requestId',
      ])
      const second = await ask(t, k.frontDesk, g.stay.id, 'card', '1000.00')
      expect(second.data.message).toBe('A ₦301,900.00 transfer is already waiting on this folio.')
      const small = await ask(t, k.frontDesk, (await guest()).stay.id, 'card', '99.99')
      expect(small.data.message).toBe('Enter at least ₦100.00 for Paystack.')
      const [created] = await auditFor(t, k.orgId, 'payment_request.created', shown.data.id)
      expect(created?.after).toMatchObject({ gross: '301900.00', guestFee: '2000.00' })
    })

    it('needs your own open shift here and payment.take', async () => {
      const g = await guest()
      const gm = await ask(t, k.gm, g.stay.id, 'transfer', '1000.00')
      expect(gm.data.message).toBe('Open a shift to take payments.')
      const other = await ask(t, k.other, g.stay.id, 'transfer', '1000.00')
      expect(other.status).toBe(404)
    })

    it('marks the request failed and falls back when Paystack does not answer', async () => {
      const g = await guest()
      t.paystack.failNext = 'unavailable'
      const shown = await ask(t, k.frontDesk, g.stay.id, 'transfer', '5000.00')
      expect(shown.data.data?.code).toBe('PAYSTACK_UNAVAILABLE')
      const folio = await folioOf(t, k.frontDesk, g.stay.id)
      expect(folio.data.paymentRequest?.status).toBe('failed')
      // A failed request never holds the folio.
      expect((await ask(t, k.frontDesk, g.stay.id, 'transfer', '5000.00')).status).toBe(200)
    })

    it("reads Paystack's limit in our words", async () => {
      const g = await guest()
      t.paystack.failNext = 'amount_too_large'
      const shown = await ask(t, k.frontDesk, g.stay.id, 'transfer', '25000000.00')
      expect(shown.data.message).toBe(
        "Paystack can't take ₦25,000,000.00 in one payment. Split it into two payments.",
      )
    })

    it('makes the card QR on the server', async () => {
      const g = await guest()
      const shown = await ask(t, k.frontDesk, g.stay.id, 'card', '14500.00')
      expect(shown.data).toMatchObject({ gross: '14822.34', guestFee: '322.34' })
      expect(shown.data.qrSvg?.startsWith('<svg')).toBe(true)
      expect(shown.data.checkoutUrl).toContain(`vh_${shown.data.id}`)
    })
  })

  describe('webhook and recording', () => {
    let token = ''
    beforeAll(async () => {
      token = await tokenOf(t, k.vi.entityId)
    })

    it('refuses unknown tokens and bad signatures, and stores a signed event once', async () => {
      const g = await guest()
      const request = (await ask(t, k.frontDesk, g.stay.id, 'transfer', '299900.00')).data
      const body = chargeBody(request, k.orgId, 30190000)
      expect((await postWebhook(t, 'nope', body, LIVE_KEY)).status).toBe(404)
      expect((await postWebhook(t, token, body, null)).status).toBe(401)
      expect((await postWebhook(t, token, body, TEST_KEY)).status).toBe(401)
      // A body changed after signing.
      const tampered = await t.app.request(`/webhooks/paystack/${token}`, {
        method: 'POST',
        headers: { 'x-paystack-signature': signatureOf(body, LIVE_KEY) },
        body: body.replace('30190000', '99'),
      })
      expect(tampered.status).toBe(401)
      t.paystack.transactions.set(`vh_${request.id}`, paid(request, k.orgId, '301900.00'))
      const started = Date.now()
      const ok = await postWebhook(t, token, chargeBody(request, k.orgId, 30190000), LIVE_KEY)
      expect(ok.status).toBe(200)
      expect(Date.now() - started).toBeLessThan(500)
      await workQueue()
      const folio = await folioOf(t, k.frontDesk, g.stay.id)
      const row = folio.data.postings.items.find((p) => p.payment?.method === 'paystack')
      expect(row?.description).toBe('Payment · Paystack transfer')
      expect(row?.payment?.paystack).toMatchObject({
        guestFee: '2000.00',
        gross: '301900.00',
        differed: false,
        late: false,
      })
      expect(row?.gross).toBe('-299900.00')
      // A replay: 200, nothing new.
      for (let i = 0; i < 3; i++) {
        const replay = await postWebhook(t, token, chargeBody(request, k.orgId, 30190000), LIVE_KEY)
        expect(replay.status).toBe(200)
      }
      await workQueue()
      const rows = await t.db
        .select()
        .from(payments)
        .where(eq(payments.paymentRequestId, request.id))
      expect(rows).toHaveLength(1)
      const [taken] = await auditFor(t, k.orgId, 'payment.taken')
      expect(taken?.actorName).toBe('Paystack')
      expect(taken?.after).toMatchObject({
        provider: 'paystack',
        confirmedBy: 'paystack',
        requestedBy: 'Chiamaka Eze',
        applied: '299900.00',
        guestFee: '2000.00',
      })
    })

    it('never records without a successful Verify with our reference, in naira', async () => {
      const deps = depsOf(t)
      const g = await guest()
      const request = (await ask(t, k.frontDesk, g.stay.id, 'transfer', '5000.00')).data
      expect(await recordProviderPayment(deps, request.id)).toBe('pending')
      t.paystack.transactions.set(
        `vh_${request.id}`,
        paid(request, k.orgId, request.gross, { status: 'abandoned' }),
      )
      expect(await recordProviderPayment(deps, request.id)).toBe('pending')
      t.paystack.transactions.set(
        `vh_${request.id}`,
        paid(request, k.orgId, request.gross, { currency: 'USD' }),
      )
      expect(await recordProviderPayment(deps, request.id)).toBe('mismatch')
      t.paystack.transactions.set(
        `vh_${request.id}`,
        paid(request, k.orgId, request.gross, { reference: 'vh_someone-else' }),
      )
      expect(await recordProviderPayment(deps, request.id)).toBe('mismatch')
      t.paystack.transactions.set(
        `vh_${request.id}`,
        paid(request, k.orgId, request.gross, { metadata: { organizationId: k.otherHotel.id } }),
      )
      expect(await recordProviderPayment(deps, request.id)).toBe('mismatch')
      const none = await t.db
        .select()
        .from(payments)
        .where(eq(payments.paymentRequestId, request.id))
      expect(none).toHaveLength(0)
    })

    it("stores another group's metadata with an error and posts nothing", async () => {
      const g = await guest()
      const request = (await ask(t, k.frontDesk, g.stay.id, 'transfer', '6000.00')).data
      t.paystack.transactions.set(`vh_${request.id}`, paid(request, k.orgId, request.gross))
      const body = chargeBody(request, k.otherHotel.id, 609137)
      expect((await postWebhook(t, token, body, LIVE_KEY)).status).toBe(200)
      await workQueue()
      const [event] = await t.db
        .select()
        .from(providerEvents)
        .where(eq(providerEvents.reference, `vh_${request.id}`))
      expect(event?.error).toBe('metadata_mismatch')
      const rows = await t.db
        .select()
        .from(payments)
        .where(eq(payments.paymentRequestId, request.id))
      expect(rows).toHaveLength(0)
    })

    it('marks events that are not ours and records nothing', async () => {
      const body = JSON.stringify({
        event: 'charge.success',
        data: { id: 991, reference: 'website-booking-77', amount: 100, currency: 'NGN' },
      })
      expect((await postWebhook(t, token, body, LIVE_KEY)).status).toBe(200)
      const refund = JSON.stringify({ event: 'refund.processed', data: { id: 992 } })
      expect((await postWebhook(t, token, refund, LIVE_KEY)).status).toBe(200)
      await workQueue()
      const rows = await t.db
        .select({ outcome: providerEvents.outcome })
        .from(providerEvents)
        .where(sql`${providerEvents.providerEventKey} in ('991', '992')`)
      expect(rows.map((r) => r.outcome).sort()).toEqual(['ignored', 'not_ours'])
    })

    it('records a different amount as what arrived, flagged', async () => {
      const g = await guest()
      const request = (await ask(t, k.frontDesk, g.stay.id, 'transfer', '299900.00')).data
      t.paystack.transactions.set(
        `vh_${request.id}`,
        paid(request, k.orgId, '300000.00', { fee: '2000.00' }),
      )
      expect(await recordProviderPayment(depsOf(t), request.id)).toBe('recorded')
      const view = await rpc<PaymentRequestView>(t, k.frontDesk.cookie, 'paymentRequests/get', {
        id: request.id,
      })
      expect(view.data.payment).toMatchObject({
        applied: '298000.00',
        received: '300000.00',
        differed: true,
      })
    })

    it('records a payment after Stop waiting as late, and races once', async () => {
      const g = await guest()
      const request = (await ask(t, k.frontDesk, g.stay.id, 'card', '14500.00')).data
      const stopped = await rpc<PaymentRequestView>(t, k.frontDesk.cookie, 'paymentRequests/stop', {
        id: request.id,
      })
      expect(stopped.data.status).toBe('stopped')
      t.paystack.transactions.set(`vh_${request.id}`, paid(request, k.orgId, request.gross))
      // The webhook's job and the server's check at once: one payment.
      const outcomes = await Promise.all(
        Array.from({ length: 6 }, () => recordProviderPayment(depsOf(t), request.id)),
      )
      expect(outcomes.filter((o) => o === 'recorded')).toHaveLength(1)
      const rows = await t.db
        .select()
        .from(payments)
        .where(eq(payments.paymentRequestId, request.id))
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ late: true, cardBrand: 'visa', cardLast4: '4081' })
      const folio = await folioOf(t, k.frontDesk, g.stay.id)
      const row = folio.data.postings.items.find((p) => p.payment?.method === 'paystack')
      expect(row?.description).toBe('Payment · Paystack card · Visa ••••4081')
    })

    it('is never counted on the shift, and never voided', async () => {
      const [row] = await t.db
        .select()
        .from(payments)
        .where(and(eq(payments.method, 'paystack'), eq(payments.organizationId, k.orgId)))
        .limit(1)
      const lines = await shiftPayments(t.db, row?.shiftId ?? '')
      expect(lines.every((line) => (line.method as string) !== 'paystack')).toBe(true)
      const voided = await rpc(t, k.frontDesk.cookie, 'payments/void', {
        idempotencyKey: newId(),
        paymentId: row?.id,
        reason: 'Posted to wrong room',
      })
      expect(voided.data.message).toBe(
        "Paystack payments can't be voided. Refund the guest instead.",
      )
      // Fix brief D55: the folio doesn't offer Void on it either, and says why.
      const [folio] = await t.db
        .select({ stayId: folios.stayId, letter: folios.letter })
        .from(folios)
        .where(eq(folios.id, row?.folioId ?? ''))
      const page = await folioOf(t, k.frontDesk, folio?.stayId ?? '', folio?.letter as 'A')
      const shown = page.data.postings.items.find((p) => p.payment?.id === row?.id)
      expect(shown?.actions.void).toBeNull()
      expect(shown?.voidBlocked).toBe('Confirmed by Paystack, so it is refunded, not voided.')
    })

    it('after Change key, still accepts the old key for 7 days, then not', async () => {
      const NEW_KEY = 'sk_live_koraRotated7c3d'
      t.paystack.keys.add(NEW_KEY)
      // Change key waits for waiting payments, as disconnect does.
      const g = await guest()
      await ask(t, k.frontDesk, g.stay.id, 'transfer', '1000.00')
      const refused = await rpc(t, k.finance.cookie, 'paystack/connection/changeKey', {
        propertyId: k.vi.id,
        secretKey: NEW_KEY,
      })
      expect(refused.data.data?.code).toBe('REQUEST_WAITING')
      await t.db
        .update(paymentRequests)
        .set({ status: 'stopped' })
        .where(
          and(eq(paymentRequests.status, 'waiting'), eq(paymentRequests.organizationId, k.orgId)),
        )
      const changed = await rpc<PaystackCard>(
        t,
        k.finance.cookie,
        'paystack/connection/changeKey',
        {
          propertyId: k.vi.id,
          secretKey: NEW_KEY,
        },
      )
      expect(changed.data.connection?.keyLast4).toBe('7c3d')
      const [event] = await auditFor(t, k.orgId, 'paystack.key_changed')
      expect(JSON.stringify(event)).not.toContain(NEW_KEY)
      const body = JSON.stringify({ event: 'transfer.success', data: { id: 7001 } })
      expect((await postWebhook(t, token, body, LIVE_KEY)).status).toBe(200)
      expect((await postWebhook(t, token, body.replace('7001', '7002'), NEW_KEY)).status).toBe(200)
      await t.db
        .update(paymentProviderConnections)
        .set({ previousKeyUntil: new Date(Date.now() - 1000) })
        .where(eq(paymentProviderConnections.organizationId, k.orgId))
      expect((await postWebhook(t, token, body.replace('7001', '7003'), LIVE_KEY)).status).toBe(401)
      // Back to the key the other tests sign with.
      await rpc(t, k.finance.cookie, 'paystack/connection/changeKey', {
        propertyId: k.vi.id,
        secretKey: LIVE_KEY,
      })
      await workQueue()
    })

    it("never lets another group's URL record this group's payment", async () => {
      // Another group connects its own Paystack.
      const OTHER_KEY = 'sk_live_otherGroupKey99zz'
      t.paystack.keys.add(OTHER_KEY)
      const account = await rpc<{ id: string }>(t, k.other.cookie, 'bankAccounts/create', {
        propertyId: k.otherHotel.id,
        bankName: 'Access Bank',
        accountNumber: '0099887766',
        accountName: 'Other Ltd',
        currency: 'NGN',
        guestTransfer: false,
        reason: 'Paystack payouts',
      })
      expect(account.status).toBe(200)
      const theirs = await rpc<PaystackCard>(t, k.other.cookie, 'paystack/connection/connect', {
        propertyId: k.otherHotel.id,
        secretKey: OTHER_KEY,
        paysIntoBankAccountId: account.data.id,
      })
      expect(theirs.status).toBe(200)
      const [row] = await t.db
        .select({ sealed: paymentProviderConnections.webhookTokenSealed })
        .from(paymentProviderConnections)
        .where(eq(paymentProviderConnections.id, theirs.data.connection?.id ?? ''))
      const theirToken = openSecret(row?.sealed ?? '')
      // Our request, its reference sent to their URL with their key.
      const g = await guest()
      const request = (await ask(t, k.frontDesk, g.stay.id, 'transfer', '7000.00')).data
      t.paystack.transactions.set(`vh_${request.id}`, paid(request, k.orgId, request.gross))
      const body = chargeBody(request, k.orgId, 710660)
      expect((await postWebhook(t, theirToken, body, OTHER_KEY)).status).toBe(200)
      expect((await postWebhook(t, theirToken, body, LIVE_KEY)).status).toBe(401)
      await workQueue()
      const [event] = await t.db
        .select()
        .from(providerEvents)
        .where(eq(providerEvents.connectionId, theirs.data.connection?.id ?? ''))
      expect(event?.organizationId).not.toBe(k.orgId)
      const rows = await t.db
        .select()
        .from(payments)
        .where(eq(payments.paymentRequestId, request.id))
      expect(rows).toHaveLength(0)
    })

    it("leaves the folio as asked when Paystack keeps a higher fee (a foreign card): the hotel's", async () => {
      const g = await guest()
      const request = (await ask(t, k.frontDesk, g.stay.id, 'card', '14500.00')).data
      t.paystack.transactions.set(
        `vh_${request.id}`,
        paid(request, k.orgId, request.gross, { fee: '678.07' }),
      )
      expect(await recordProviderPayment(depsOf(t), request.id)).toBe('recorded')
      const [row] = await t.db
        .select()
        .from(payments)
        .where(eq(payments.paymentRequestId, request.id))
      expect(row).toMatchObject({
        amountNgn: '14500.00',
        guestFee: '322.34',
        grossPaid: '14822.34',
        providerFee: '678.07',
        amountDiffered: false,
      })
    })

    it('is never a matching candidate', async () => {
      const list = await rpc<{ items: { id: string }[] }>(
        t,
        k.finance.cookie,
        'matching/payments/list',
        { propertyId: k.vi.id },
      )
      const ids = new Set(list.data.items.map((p) => p.id))
      const mine = await t.db
        .select({ id: payments.id })
        .from(payments)
        .where(and(eq(payments.method, 'paystack'), eq(payments.organizationId, k.orgId)))
      expect(mine.length).toBeGreaterThan(0)
      expect(mine.some((p) => ids.has(p.id))).toBe(false)
    })
  })

  describe('waiting, expiry and check-out', () => {
    it('holds check-out while a request waits; Stop waiting lets it go', async () => {
      const g = await inHouse(t, k, DAY, 0, 1)
      const request = (await ask(t, k.frontDesk, g.stay.id, 'transfer', '2000.00')).data
      const prep = await rpc<{ blockers: string[] }>(t, k.frontDesk.cookie, 'checkOut/prepare', {
        stayId: g.stay.id,
      })
      expect(prep.data.blockers).toContain(
        'A ₦2,030.46 Paystack transfer is still waiting. Wait for it or stop waiting.',
      )
      const folio = await folioOf(t, k.frontDesk, g.stay.id)
      expect(folio.data.paymentRequest).toMatchObject({ id: request.id, status: 'waiting' })
      const other = await rpc(t, k.other.cookie, 'paymentRequests/stop', { id: request.id })
      expect(other.status).toBe(404)
      await rpc(t, k.frontDesk.cookie, 'paymentRequests/stop', { id: request.id })
      const after = await rpc<{ blockers: string[] }>(t, k.frontDesk.cookie, 'checkOut/prepare', {
        stayId: g.stay.id,
      })
      expect(after.data.blockers.some((b) => b.includes('Paystack'))).toBe(false)
    })

    it('expires 10 minutes after its time, after one last check', async () => {
      const g = await guest()
      const request = (await ask(t, k.frontDesk, g.stay.id, 'transfer', '3000.00')).data
      await t.db
        .update(paymentRequests)
        .set({ expiresAt: new Date(Date.now() - 11 * 60 * 1000) })
        .where(eq(paymentRequests.id, request.id))
      const before = t.paystack.verifyCalls
      const swept = await sweepRequests(depsOf(t))
      expect(swept.expired).toBeGreaterThanOrEqual(1)
      expect(t.paystack.verifyCalls).toBeGreaterThan(before)
      const view = await rpc<PaymentRequestView>(t, k.frontDesk.cookie, 'paymentRequests/get', {
        id: request.id,
      })
      expect(view.data.status).toBe('expired')
      const [event] = await auditFor(t, k.orgId, 'payment_request.expired', request.id)
      expect(event?.actorName).toBe('Paystack')
    })

    it('reports a walk-in checked in on a request that lapsed as Not covered; a request covers its own stay only', async () => {
      // Brick 13b: Mr Okoro walks in on a Paystack transfer; it counts while it waits.
      await openShift(t, k, k.gm, k.desk2.id).catch(() => undefined)
      const departure = addDays(DAY, 1)
      const quoted = await quote(t, k.gm.cookie, k.vi.id, {
        roomTypeId: k.types.jrs.id,
        ratePlanId: k.bar.id,
        arrival: DAY,
        departure,
      })
      const jrs = await roomsOf(t, k.owner.cookie, k.vi.id, k.types.jrs.id)
      const requestId = newId()
      const walked = await rpc<{ stayId: string; reservationId: string }>(
        t,
        k.gm.cookie,
        'walkIn/checkIn',
        {
          booking: {
            idempotencyKey: newId(),
            propertyId: k.vi.id,
            guest: {
              kind: 'new',
              fields: {
                firstName: 'Emeka',
                lastName: 'Okoro',
                phone: '+2348031234567',
                nationality: 'NG',
              },
            },
            source: 'direct',
            stays: [
              {
                roomTypeId: k.types.jrs.id,
                ratePlanId: k.bar.id,
                arrival: DAY,
                departure,
                adults: 1,
                children: 0,
                quoteHash: quoted.data.quoteHash,
                roomId: jrs[jrs.length - 1]?.id,
              },
            ],
          },
          registrations: [nigerian({ firstName: 'Emeka', lastName: 'Okoro' })],
          idDocument: { kind: 'skip', reason: 'Camera not working' },
          printCard: false,
          durationSeconds: 50,
          paystack: { requestId, kind: 'transfer', applied: quoted.data.totals.total },
        },
      )
      expect(walked.status, JSON.stringify(walked.data)).toBe(200)
      // Another guest's stay never counts Mr Okoro's request.
      const other = await guest()
      const prepared = await rpc<{ cover: { paystackWaiting: string } | null }>(
        t,
        k.frontDesk.cookie,
        'checkIn/prepare',
        { stayId: other.stay.id },
      )
      expect(prepared.data.cover?.paystackWaiting ?? '0.00').toBe('0.00')
      await t.db
        .update(paymentRequests)
        .set({ expiresAt: new Date(Date.now() - 11 * 60 * 1000) })
        .where(eq(paymentRequests.id, requestId))
      await sweepRequests(depsOf(t))
      const [event] = await auditFor(t, k.orgId, 'stay.not_covered', walked.data.reservationId)
      expect(event?.after).toMatchObject({
        cause: 'paystack_lapsed',
        exception: 'not_covered',
        amount: toAmount(quoted.data.totals.total),
      })
      expect(event?.actorName).toBe('Paystack')
    })

    it('records through the server check when no webhook comes', async () => {
      const g = await guest()
      const request = (await ask(t, k.frontDesk, g.stay.id, 'transfer', '4000.00')).data
      t.paystack.transactions.set(`vh_${request.id}`, paid(request, k.orgId, request.gross))
      await t.db
        .update(paymentRequests)
        .set({ nextCheckAt: new Date(Date.now() - 1000) })
        .where(eq(paymentRequests.id, request.id))
      const swept = await sweepRequests(depsOf(t))
      expect(swept.recorded).toBeGreaterThanOrEqual(1)
      const folio = await folioOf(t, k.frontDesk, g.stay.id)
      expect(folio.data.paymentRequest).toBeNull()
      expect(folio.data.folios[0]?.balance).not.toBe(folio.data.dueAtCheckOut)
    })

    it('takes a deposit on a booking, and shows on Deposits held as Paystack transfer', async () => {
      const arrival = addDays(DAY, 9)
      const booked = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
        roomTypeId: k.types.dlk.id,
        ratePlanId: k.bar.id,
        arrival,
        departure: addDays(arrival, 1),
      })
      const request = (await ask(t, k.frontDesk, booked.stay.id, 'transfer', '150000.00')).data
      expect(request.gross).toBe('152000.00')
      t.paystack.transactions.set(`vh_${request.id}`, paid(request, k.orgId, request.gross))
      expect(await recordProviderPayment(depsOf(t), request.id)).toBe('recorded')
      const held = await rpc<{ items: { stayId: string; paidBy: string }[] }>(
        t,
        k.gm.cookie,
        'deposits/list',
        { propertyId: k.vi.id },
      )
      expect(held.data.items.find((d) => d.stayId === booked.stay.id)?.paidBy).toBe(
        'Paystack transfer',
      )
      const page: FolioPage = (await folioOf(t, k.frontDesk, booked.stay.id)).data
      expect(page.postings.items[0]?.payment?.deposit).toBe(true)
    })

    // Bug report P1-1: an underpaid deposit said "Balance ₦0.00" (the folio, before nights post)
    // while the reservation page showed most of the stay still to pay. stayLeft is the page's figure.
    it('says what the stay still owes after a deposit paid short, as the reservation page does', async () => {
      const arrival = addDays(DAY, 11)
      const booked = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
        roomTypeId: k.types.dlk.id,
        ratePlanId: k.bar.id,
        arrival,
        departure: addDays(arrival, 2),
      })
      const request = (await ask(t, k.frontDesk, booked.stay.id, 'transfer', '100000.00')).data
      t.paystack.transactions.set(
        `vh_${request.id}`,
        paid(request, k.orgId, '99000.00', { fee: '1500.00' }),
      )
      expect(await recordProviderPayment(depsOf(t), request.id)).toBe('recorded')
      const view = (
        await rpc<PaymentRequestView>(t, k.frontDesk.cookie, 'paymentRequests/get', {
          id: request.id,
        })
      ).data
      expect(view.payment).toMatchObject({ applied: '97500.00', differed: true })
      const detail = await detailOf(t, k.frontDesk.cookie, booked.id)
      expect(detail.paid).toBe('97500.00')
      expect(view.stayLeft).toBe(toAmount(dec(detail.quotedTotal).minus(detail.paid)))
      expect(dec(view.stayLeft).greaterThan(0)).toBe(true)
      expect(dec(view.balance).greaterThan(0)).toBe(false)
    })
  })

  describe('settlements', () => {
    it("fetches Paystack's settlements and sets the bank line aside by itself, once", async () => {
      t.paystack.settlements.push({
        id: 'SET-25NOV',
        settledOn: DAY,
        netTotal: '148000.00',
        status: 'success',
      })
      expect(await syncSettlements(depsOf(t))).toBeGreaterThanOrEqual(1)
      const imported = await importFile(t, k.finance, {
        propertyId: k.vi.id,
        kind: 'bank_statement',
        bankAccountId: k.zenith.id,
        csv: statementCsv([
          {
            date: addDays(DAY, 1),
            narration: 'PAYSTACK SETTLEMENT KORA HOSPITALITY',
            credit: '148000.00',
          },
        ]),
      })
      expect(imported.applied.data.result).toMatchObject({ paystack: 1 })
      const [event] = await auditFor(t, k.orgId, 'statement_line.set_aside')
      expect(event?.after).toMatchObject({ category: 'paystack_settlement', auto: true })
      expect(event?.after).not.toHaveProperty('exception')
      // A second fetch stores nothing new.
      await syncSettlements(depsOf(t))
      const stored = await t.db
        .select()
        .from(providerSettlements)
        .where(
          and(
            eq(providerSettlements.providerSettlementId, 'SET-25NOV'),
            eq(providerSettlements.organizationId, k.orgId),
          ),
        )
      expect(stored).toHaveLength(1)
    })
  })

  describe('disconnect and Demo Paystack', () => {
    it('refuses to disconnect while a payment waits, then emails the owners', async () => {
      const waiting = await rpc(t, k.finance.cookie, 'paystack/connection/disconnect', {
        propertyId: k.vi.id,
        reason: 'Moving to the new account',
      })
      expect(waiting.data.data?.code).toBe('REQUEST_WAITING')
      expect(waiting.data.message).toMatch(/still waiting\. Try again after \d\d:\d\d\./)
      await t.db
        .update(paymentRequests)
        .set({ status: 'stopped' })
        .where(eq(paymentRequests.status, 'waiting'))
      const done = await rpc<PaystackCard>(t, k.finance.cookie, 'paystack/connection/disconnect', {
        propertyId: k.vi.id,
        reason: 'Moving to the new account',
      })
      expect(done.data.connection).toBeNull()
      expect(t.email.lastTo(k.owner.email)?.text).toContain('was disconnected by Kunle Ade')
      const g = await guest()
      expect((await ask(t, k.frontDesk, g.stay.id, 'transfer', '1000.00')).data.data?.code).toBe(
        'PAYSTACK_NOT_CONNECTED',
      )
    })

    it('is refused on servers without demo payments', async () => {
      t.payments.demoAllowed = false
      const refused = await connect(t, k, { demo: true })
      expect(refused.status).toBe(400)
      t.payments.demoAllowed = true
    })

    it('plays Paystack locally: paid, a different amount, expired', async () => {
      const connected = await connect(t, k, { demo: true })
      expect(connected.data.connection).toMatchObject({ provider: 'demo', mode: 'test' })
      const g = await guest()
      const request = (await ask(t, k.frontDesk, g.stay.id, 'transfer', '299900.00')).data
      expect(request).toMatchObject({ demo: true, gross: '301900.00' })
      expect(request.account?.number).toMatch(/^99\d{8}$/)
      const paidOne = await rpc<PaymentRequestView>(t, k.frontDesk.cookie, 'paymentRequests/demo', {
        id: request.id,
        outcome: 'pay',
      })
      expect(paidOne.data).toMatchObject({ status: 'paid', payment: { applied: '299900.00' } })
      const g2 = await guest()
      const second = (await ask(t, k.frontDesk, g2.stay.id, 'transfer', '299900.00')).data
      const different = await rpc<PaymentRequestView>(
        t,
        k.frontDesk.cookie,
        'paymentRequests/demo',
        { id: second.id, outcome: 'pay_different' },
      )
      expect(different.data.payment).toMatchObject({ received: '300000.00', differed: true })
      const g3 = await guest()
      const third = (await ask(t, k.frontDesk, g3.stay.id, 'card', '5000.00')).data
      const expired = await rpc<PaymentRequestView>(t, k.frontDesk.cookie, 'paymentRequests/demo', {
        id: third.id,
        outcome: 'expire',
      })
      expect(expired.data.status).toBe('expired')
      // Demo settlements: each business date's demo payments, net of fees.
      expect(await syncSettlements(depsOf(t))).toBeGreaterThanOrEqual(1)
    })
  })
})
