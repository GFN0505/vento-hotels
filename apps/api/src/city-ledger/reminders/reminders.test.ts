// Statements and reminders (spec: docs/specs/stage-5-statements-reminders.md, "Tests"): the steps due
// on each day and each once, a paid-off invoice getting none, the 3-day catch-up then skip, the 1st's
// statement only with a balance or activity, the switches (company, account, feature) blocking the
// automatic letters and not Send now, Send now's 5-minute refusal, no billing email, Resend's 4xx
// failing the row, the webhook's delivered and bounced, a retried job sending once, the statement
// attachment with allocations and WHT, access to every hotel of the company, and another group.
import { createHmac } from 'node:crypto'
import {
  addDays,
  type CityLedgerMessageRow,
  type ImportJobView,
  instantAt,
  newId,
  type Page,
  type StatementLineView,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../../approvals/testing.ts'
import { cityLedgerInvoices, cityLedgerMessages } from '../../db/schema/city-ledger.ts'
import { switchFeature } from '../../features/switches.ts'
import { setHotel } from '../../finance/testing.ts'
import { importFile, statementCsv } from '../../matching/testing.ts'
import {
  CHECK_BEFORE_RESENDING,
  type EmailMessage,
  type EmailProvider,
} from '../../providers/email.ts'
import { ProviderRejected } from '../../providers/messaging.ts'
import { rpc } from '../../reservations/change/testing.ts'
import { DAY } from '../../reservations/testing.ts'
import { loadAccess } from '../../tenancy/access.ts'
import { createTestApp } from '../../test/harness.ts'
import { addOpeningBalanceInTx } from '../opening.ts'
import {
  type Account,
  addAccount,
  checkOutWith,
  companyRow,
  corporateGuest,
  type KoraCityLedger,
  koraCityLedger,
  prepare,
} from '../testing.ts'
import { queueDueLetters, stillQueued } from './schedule.ts'
import { letterFor, sendCityLedgerMessage } from './send.ts'
import { sendStatementNow } from './service.ts'

const url = process.env.TEST_DATABASE_URL
const at = (date: string) => instantAt(date, '08:00', 'Africa/Lagos')

class Recording implements EmailProvider {
  // Plays Resend unless a test sets false (ZeptoMail, decision 0049).
  idempotent = true
  readonly sent: EmailMessage[] = []
  readonly keys: (string | undefined)[] = []
  fail: 'none' | 'rejected' | 'outage' = 'none'
  async send(message: EmailMessage) {
    this.keys.push(message.idempotencyKey)
    if (this.fail === 'rejected') throw new ProviderRejected('Invalid `to` field')
    if (this.fail === 'outage') throw new Error('Resend answered 503')
    this.sent.push(message)
    return { id: `re_${newId()}` }
  }
}

describe.skipIf(!url)('statements and reminders', { timeout: 180_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraCityLedger
  let serial = 0

  beforeAll(async () => {
    k = await koraCityLedger(t)
    await switchFeature(t.db, k.orgId, { feature: 'finance', to: 'on', reason: 'Reminder tests' })
    const on = await rpc(t, k.finance.cookie, 'cityLedger/setCompanyReminders', {
      entityId: k.hospitality.id,
      on: true,
    })
    if (on.status !== 200) throw new Error(`company switch failed: ${on.data.message}`)
  })

  async function financeAccess() {
    const access = await loadAccess(t.db, k.orgId, { id: k.finance.userId, name: 'Kunle Ade' })
    if (!access) throw new Error('no access')
    return access
  }

  const account = (fields: Partial<Account> = {}) =>
    addAccount(t, k.orgId, { billingEmail: `ap${++serial}@acme.example`, ...fields })

  // An opening balance due on `due` (30 days' terms).
  async function invoiceDue(acct: Account, due: string, amount = '500000') {
    const access = await financeAccess()
    await t.db.transaction((tx) =>
      addOpeningBalanceInTx(tx, access, {
        entityId: k.hospitality.id,
        propertyId: k.vi.id,
        accountId: acct.id,
        legacyNumber: `VI/OLD/${++serial}`,
        issueDate: addDays(due, -30),
        amount,
      }),
    )
    const [row] = await t.db
      .select({ id: cityLedgerInvoices.id })
      .from(cityLedgerInvoices)
      .where(eq(cityLedgerInvoices.accountId, acct.id))
      .orderBy(sql`${cityLedgerInvoices.createdAt} desc`)
      .limit(1)
    return row?.id as string
  }

  const rowsOf = (accountId: string) =>
    t.db
      .select()
      .from(cityLedgerMessages)
      .where(eq(cityLedgerMessages.accountId, accountId))
      .orderBy(cityLedgerMessages.createdAt)

  const runOn = (date: string) => queueDueLetters(t.db, { now: at(date) })

  async function receive(acct: Account, invoiceId: string, amount: string, wht?: string) {
    const narration = `ACME TRF ${++serial}`
    await importFile(t, k.finance, {
      propertyId: k.vi.id,
      kind: 'bank_statement',
      bankAccountId: k.zenith.id,
      csv: statementCsv([{ date: DAY, narration, credit: amount }]),
    }).then((imported) => expect((imported.applied.data as ImportJobView).id).toBeTruthy())
    const lines = await rpc<Page<StatementLineView>>(t, k.finance.cookie, 'matching/lines/list', {
      propertyId: k.vi.id,
      pageSize: 100,
    })
    const line = lines.data.items.find((l) => l.narration === narration)
    const received = await rpc(t, k.finance.cookie, 'cityLedger/receive', {
      idempotencyKey: newId(),
      lineId: line?.id,
      accountId: acct.id,
      propertyId: k.vi.id,
      allocations: [
        {
          invoiceId,
          amount: amount.replace(/,/g, ''),
          ...(wht ? { wht: { amount: wht, certificateNumber: null } } : {}),
        },
      ],
    })
    expect(received.status).toBe(200)
  }

  describe('the daily job', () => {
    it('queues each reminder step on its day, once', async () => {
      const acct = await account()
      const due = '2027-02-15'
      const invoiceId = await invoiceDue(acct, due)
      await runOn(addDays(due, -4))
      expect(await rowsOf(acct.id)).toHaveLength(0)
      for (const [day, kind] of [
        [addDays(due, -3), 'before_due'],
        [due, 'due'],
        [addDays(due, 7), 'past_7'],
        [addDays(due, 30), 'past_30'],
      ] as const) {
        await runOn(day)
        await runOn(day)
        const rows = await rowsOf(acct.id)
        expect(rows.filter((r) => r.kind === kind)).toHaveLength(1)
        expect(rows.find((r) => r.kind === kind)).toMatchObject({ invoiceId, status: 'queued' })
      }
      expect(await rowsOf(acct.id)).toHaveLength(4)
    })

    it('sends a missed step up to 3 days late, then skips it', async () => {
      const late = await account()
      await invoiceDue(late, '2027-02-10')
      await runOn('2027-02-13')
      expect((await rowsOf(late.id)).map((r) => r.kind)).toEqual(['due'])
      const missed = await account()
      await invoiceDue(missed, '2027-02-10')
      await runOn('2027-02-14')
      expect(await rowsOf(missed.id)).toHaveLength(0)
    })

    it('sends nothing for an invoice paid off before its step', async () => {
      const acct = await account()
      const invoiceId = await invoiceDue(acct, '2027-03-10', '400000')
      await receive(acct, invoiceId, '400,000.00')
      await runOn('2027-03-07')
      await runOn('2027-03-10')
      expect(await rowsOf(acct.id)).toHaveLength(0)
    })

    it('sends the statement on the 1st with a balance, once per account, company and month', async () => {
      const owes = await account()
      await invoiceDue(owes, '2027-01-20')
      const nothing = await account()
      await runOn('2027-02-01')
      await runOn('2027-02-02')
      const statements = (await rowsOf(owes.id)).filter((r) => r.kind === 'statement')
      expect(statements).toHaveLength(1)
      expect(statements[0]).toMatchObject({
        periodFrom: '2027-01-01',
        periodTo: '2027-01-31',
        subject: 'Statement from Kora Hospitality Ltd · January 2027',
        recipient: owes.billingEmail,
      })
      expect(await rowsOf(nothing.id)).toHaveLength(0)
      await runOn('2027-02-05')
      expect((await rowsOf(owes.id)).filter((r) => r.kind === 'statement')).toHaveLength(1)
    })

    it('sends nothing automatic with the account switch off, or no billing email', async () => {
      const off = await account()
      const switched = await rpc(t, k.finance.cookie, 'cityLedger/setAccountReminders', {
        accountId: off.id,
        on: false,
      })
      expect(switched.status).toBe(200)
      const [event] = await auditFor(t, k.orgId, 'city_ledger.reminders_switched', off.id)
      expect(event).toMatchObject({
        before: { remindersOn: true },
        after: expect.objectContaining({ remindersOn: false }),
      })
      await invoiceDue(off, '2027-04-10')
      const noEmail = await account({ billingEmail: null })
      await invoiceDue(noEmail, '2027-04-10')
      await runOn('2027-04-10')
      expect(await rowsOf(off.id)).toHaveLength(0)
      expect(await rowsOf(noEmail.id)).toHaveLength(0)
    })

    it('sends nothing automatic with the company switch or the finance feature off', async () => {
      const acct = await account()
      await invoiceDue(acct, '2027-05-10')
      const off = await rpc(t, k.finance.cookie, 'cityLedger/setCompanyReminders', {
        entityId: k.hospitality.id,
        on: false,
      })
      expect(off.status).toBe(200)
      await runOn('2027-05-10')
      expect(await rowsOf(acct.id)).toHaveLength(0)
      await rpc(t, k.finance.cookie, 'cityLedger/setCompanyReminders', {
        entityId: k.hospitality.id,
        on: true,
      })
      await switchFeature(t.db, k.orgId, { feature: 'finance', to: 'off', reason: 'Test' })
      try {
        await runOn('2027-05-11')
        expect(await rowsOf(acct.id)).toHaveLength(0)
      } finally {
        await switchFeature(t.db, k.orgId, { feature: 'finance', to: 'on', reason: 'Test' })
      }
      await runOn('2027-05-12')
      expect(await rowsOf(acct.id)).toHaveLength(1)
    })
  })

  describe('sending', () => {
    it('never sends a ZeptoMail letter again after a worker died mid-send, and clears the mark', async () => {
      const acct = await account()
      await invoiceDue(acct, '2027-06-11', '420000')
      await runOn('2027-06-11')
      const [row] = await rowsOf(acct.id)
      const id = row?.id as string
      const email = new Recording()
      email.idempotent = false
      const markOf = async () =>
        (await t.db.select().from(cityLedgerMessages).where(eq(cityLedgerMessages.id, id)))[0]
      // An outage (the provider said no) clears the mark, so the next try may send.
      email.fail = 'outage'
      await expect(sendCityLedgerMessage({ db: t.db, email }, id)).rejects.toThrow()
      expect(await markOf()).toMatchObject({ status: 'queued', sendingAt: null })
      // Another worker still sending: try later, nothing sent.
      email.fail = 'none'
      await t.db
        .update(cityLedgerMessages)
        .set({ sendingAt: new Date() })
        .where(eq(cityLedgerMessages.id, id))
      await expect(sendCityLedgerMessage({ db: t.db, email }, id)).rejects.toThrow(
        /still being sent/,
      )
      // A worker that died 3 minutes ago: it may have gone, so a person decides.
      await t.db
        .update(cityLedgerMessages)
        .set({ sendingAt: new Date(Date.now() - 3 * 60_000) })
        .where(eq(cityLedgerMessages.id, id))
      expect(await sendCityLedgerMessage({ db: t.db, email }, id)).toBe('failed')
      expect(await markOf()).toMatchObject({
        status: 'failed',
        reason: CHECK_BEFORE_RESENDING,
        sendingAt: null,
      })
      expect(email.sent).toHaveLength(0)
    })

    it('sends a Resend letter again over a stale mark (its key drops the repeat), clearing it', async () => {
      const acct = await account()
      await invoiceDue(acct, '2027-06-12', '430000')
      await runOn('2027-06-12')
      const [row] = await rowsOf(acct.id)
      await t.db
        .update(cityLedgerMessages)
        .set({ sendingAt: new Date(Date.now() - 3 * 60_000) })
        .where(eq(cityLedgerMessages.id, row?.id as string))
      const email = new Recording()
      expect(await sendCityLedgerMessage({ db: t.db, email }, row?.id as string)).toBe('sent')
      expect((await rowsOf(acct.id))[0]).toMatchObject({ status: 'sent', sendingAt: null })
    })

    it('sends a reminder with the hotel company as sender, then never again on a retry', async () => {
      const acct = await account()
      await invoiceDue(acct, '2027-06-10', '750000')
      await runOn('2027-06-10')
      const [row] = await rowsOf(acct.id)
      const email = new Recording()
      email.fail = 'outage'
      await expect(sendCityLedgerMessage({ db: t.db, email }, row?.id as string)).rejects.toThrow()
      expect((await rowsOf(acct.id))[0]?.status).toBe('queued')
      email.fail = 'none'
      expect(await sendCityLedgerMessage({ db: t.db, email }, row?.id as string)).toBe('sent')
      expect(await sendCityLedgerMessage({ db: t.db, email }, row?.id as string)).toBe('sent')
      expect(email.sent).toHaveLength(1)
      expect(email.keys).toEqual([row?.id, row?.id])
      const [message] = email.sent
      expect(message).toMatchObject({
        to: acct.billingEmail,
        fromName: 'Kora Hospitality Ltd',
        subject: expect.stringMatching(/ is due today$/),
      })
      expect(message?.text).toContain('Amount open: ₦750,000.00')
      expect(message?.text).toContain('as the reference.')
      const [event] = await auditFor(t, k.orgId, 'city_ledger.message_sent', acct.id)
      expect(event).toMatchObject({ actorName: 'Vento', actorMemberId: null })
    })

    it('never sends a reminder for an invoice paid off after it was queued', async () => {
      const acct = await account()
      const invoiceId = await invoiceDue(acct, '2027-06-12', '300000')
      await runOn('2027-06-12')
      const [row] = await rowsOf(acct.id)
      await receive(acct, invoiceId, '300,000.00')
      const email = new Recording()
      expect(await sendCityLedgerMessage({ db: t.db, email }, row?.id as string)).toBe('failed')
      expect(email.sent).toHaveLength(0)
      expect((await rowsOf(acct.id))[0]).toMatchObject({
        status: 'failed',
        reason: 'No longer open',
      })
    })

    it('queues lost rows again, but fails those older than 3 days', async () => {
      const acct = await account()
      await invoiceDue(acct, '2027-06-14')
      await runOn('2027-06-14')
      const [row] = await rowsOf(acct.id)
      const id = row?.id as string
      const queuedAgo = (hours: number) =>
        t.db
          .update(cityLedgerMessages)
          .set({ createdAt: new Date(Date.now() - hours * 3_600_000) })
          .where(eq(cityLedgerMessages.id, id))
      const halfHourAgo = new Date(Date.now() - 30 * 60_000)
      await queuedAgo(2)
      expect(await stillQueued(t.db, halfHourAgo)).toContain(id)
      await queuedAgo(4 * 24)
      expect(await stillQueued(t.db, halfHourAgo)).not.toContain(id)
      expect((await rowsOf(acct.id))[0]).toMatchObject({
        status: 'failed',
        reason: 'Not sent in time',
      })
    })

    it('fails the row at once when Resend refuses it (4xx)', async () => {
      const acct = await account()
      await invoiceDue(acct, '2027-06-20')
      await runOn('2027-06-20')
      const [row] = await rowsOf(acct.id)
      const email = new Recording()
      email.fail = 'rejected'
      expect(await sendCityLedgerMessage({ db: t.db, email }, row?.id as string)).toBe('failed')
      expect((await rowsOf(acct.id))[0]).toMatchObject({
        status: 'failed',
        reason: 'Invalid `to` field',
      })
    })

    it('fails the row on the last retry when Resend stays down', async () => {
      const acct = await account()
      await invoiceDue(acct, '2027-06-21')
      await runOn('2027-06-21')
      const [row] = await rowsOf(acct.id)
      const email = new Recording()
      email.fail = 'outage'
      const done = await sendCityLedgerMessage({ db: t.db, email }, row?.id as string, {
        final: true,
      })
      expect(done).toBe('failed')
      expect((await rowsOf(acct.id))[0]?.reason).toBe(
        "Couldn't reach the email service. Send again later.",
      )
    })

    it('attaches the invoice PDF from its frozen snapshot, marked COPY, not a print', async () => {
      const acct = await account()
      const guest = await corporateGuest(t, k, acct, { arrival: DAY, nights: 2, room: 0 })
      await setHotel(t, guest.hotelId, { businessDate: addDays(DAY, 2) })
      const prep = await prepare(t, k.frontDesk, guest.stay.id)
      const done = await checkOutWith(t, k.frontDesk, guest.stay.id, {
        folioId: companyRow(prep.data)?.id,
      })
      expect(done.out.status).toBe(200)
      const [invoice] = await t.db
        .select()
        .from(cityLedgerInvoices)
        .where(and(eq(cityLedgerInvoices.accountId, acct.id), eq(cityLedgerInvoices.kind, 'stay')))
      if (!invoice) throw new Error('no stay invoice')
      await runOn(invoice.dueDate)
      const [row] = await rowsOf(acct.id)
      if (!row) throw new Error('no row')
      expect(row.subject).toBe(`${invoice.numberText} is due today`)
      const letter = await letterFor({ db: t.db, email: new Recording() }, row, at(invoice.dueDate))
      expect(letter.attachments[0]?.filename).toBe(`Invoice ${invoice.numberText}.pdf`)
      expect(letter.attachments[0]?.content.byteLength).toBeGreaterThan(1000)
      expect(letter.text).toContain('A copy of the invoice is attached.')
      expect(letter.text).toContain(`Use ${invoice.numberText} as the reference.`)
      expect(letter.text).not.toMatch(/minibar|Room \d/i)
      expect(await auditFor(t, k.orgId, 'invoice.printed', invoice.id)).toHaveLength(0)
    })

    it('shows allocations and WHT on the statement attached', async () => {
      const acct = await account()
      // Received on the import's date (25 Nov 2026): November's statement shows it.
      const invoiceId = await invoiceDue(acct, '2026-11-28', '1000000')
      await receive(acct, invoiceId, '900,000.00', '90000.00')
      await runOn('2026-12-01')
      const row = (await rowsOf(acct.id)).find((r) => r.kind === 'statement')
      if (!row) throw new Error('no statement row')
      const letter = await letterFor({ db: t.db, email: new Recording() }, row, at('2026-12-01'))
      const details = letter.statement?.lines.map((l) => l.detail) ?? []
      expect(details.some((d) => d.startsWith('Transfer received'))).toBe(true)
      expect(details.some((d) => d.startsWith('WHT deducted'))).toBe(true)
      expect(letter.statement?.closingBalance).toBe('10000.00')
      expect(letter.attachments[0]?.filename).toMatch(
        /^Statement CL-\d{4} 2026-11-01 to 2026-11-30\.pdf$/,
      )
      expect(letter.text).toContain('Balance due: ₦10,000.00')
    })
  })

  describe('Send now', () => {
    it('sends the statement whatever the switches say, then refuses for 5 minutes', async () => {
      const acct = await account()
      await invoiceDue(acct, '2026-11-20')
      await rpc(t, k.finance.cookie, 'cityLedger/setAccountReminders', {
        accountId: acct.id,
        on: false,
      })
      const before = t.email.sent.length
      const sent = await rpc<{ id: string; to: string }>(
        t,
        k.finance.cookie,
        'cityLedger/sendStatement',
        {
          accountId: acct.id,
          entityId: k.hospitality.id,
        },
      )
      expect(sent.status).toBe(200)
      expect(sent.data.to).toBe(acct.billingEmail)
      expect(t.email.sent.length).toBe(before + 1)
      const email = t.email.sent.at(-1)
      expect(email?.attachments?.[0]?.filename).toMatch(/\.pdf$/)
      expect(email?.subject).toMatch(/^Statement from Kora Hospitality Ltd · /)
      const [row] = await rowsOf(acct.id)
      expect(row).toMatchObject({ status: 'sent', sentByName: 'Kunle Ade', kind: 'statement' })
      const [event] = await auditFor(t, k.orgId, 'city_ledger.statement_sent', acct.id)
      expect(event).toMatchObject({ actorName: 'Kunle Ade' })
      const again = await rpc<{ message: string }>(
        t,
        k.finance.cookie,
        'cityLedger/sendStatement',
        {
          accountId: acct.id,
          entityId: k.hospitality.id,
        },
      )
      expect(again.status).toBe(409)
      expect(again.data.message).toMatch(/^Sent at \d\d:\d\d\. Try again in a few minutes\.$/)
    })

    it('refuses without a billing email and writes no row', async () => {
      const acct = await account({ billingEmail: null })
      const sent = await rpc<{ message: string }>(t, k.finance.cookie, 'cityLedger/sendStatement', {
        accountId: acct.id,
        entityId: k.hospitality.id,
      })
      expect(sent.status).toBe(400)
      expect(sent.data.message).toBe('Add a billing email to send statements and reminders')
      expect(await rowsOf(acct.id)).toHaveLength(0)
    })

    it('fails the row when Resend refuses it, says so, and lets finance try again at once', async () => {
      const acct = await account()
      const email = new Recording()
      email.fail = 'rejected'
      const input = { accountId: acct.id, entityId: k.hospitality.id }
      await expect(
        sendStatementNow({ db: t.db, email }, await financeAccess(), input),
      ).rejects.toMatchObject({
        message: "The statement wasn't sent. Invalid `to` field",
        data: { code: 'STATEMENT_NOT_SENT' },
      })
      expect((await rowsOf(acct.id))[0]).toMatchObject({ status: 'failed' })
      email.fail = 'none'
      await sendStatementNow({ db: t.db, email }, await financeAccess(), input)
      expect(email.sent).toHaveLength(1)
    })

    it('sends here when the job queue refuses, never leaving the row Queued', async () => {
      const acct = await account()
      const email = new Recording()
      const queue = {
        send: async () => {
          throw new Error('pg-boss is down')
        },
      }
      await sendStatementNow({ db: t.db, email, queue }, await financeAccess(), {
        accountId: acct.id,
        entityId: k.hospitality.id,
      })
      expect(email.sent).toHaveLength(1)
      expect((await rowsOf(acct.id))[0]).toMatchObject({ status: 'sent' })
    })

    it('needs every hotel of the company and the permission', async () => {
      const acct = await account()
      const limited = await rpc<{ data: { code: string } }>(
        t,
        k.viFinance.cookie,
        'cityLedger/sendStatement',
        { accountId: acct.id, entityId: k.hospitality.id },
      )
      expect(limited.status).toBe(403)
      expect(limited.data.data.code).toBe('COMPANY_ACCESS_REQUIRED')
      const company = await rpc(t, k.viFinance.cookie, 'cityLedger/setCompanyReminders', {
        entityId: k.hospitality.id,
        on: false,
      })
      expect(company.status).toBe(403)
      const desk = await rpc(t, k.frontDesk.cookie, 'cityLedger/sendStatement', {
        accountId: acct.id,
        entityId: k.hospitality.id,
      })
      expect(desk.status).toBe(403)
      expect(await rowsOf(acct.id)).toHaveLength(0)
    })
  })

  describe('the log and the webhook', () => {
    async function resend(type: string, emailId: string, extra: Record<string, unknown> = {}) {
      const body = JSON.stringify({ type, data: { email_id: emailId, ...extra } })
      const id = `msg_${newId()}`
      const timestamp = String(Math.floor(Date.now() / 1000))
      const signature = createHmac('sha256', Buffer.from('test-resend-secret'))
        .update(`${id}.${timestamp}.${body}`)
        .digest('base64')
      return t.app.request('/webhooks/messages/resend', {
        method: 'POST',
        headers: {
          'svix-id': id,
          'svix-timestamp': timestamp,
          'svix-signature': `v1,${signature}`,
        },
        body,
      })
    }

    it('moves sent to delivered or failed with Resend’s reason, newest first in the log', async () => {
      const acct = await account()
      await invoiceDue(acct, '2027-07-10')
      await runOn('2027-07-07')
      await runOn('2027-07-10')
      const email = new Recording()
      for (const row of await rowsOf(acct.id)) {
        await sendCityLedgerMessage({ db: t.db, email }, row.id)
      }
      const [first, second] = await rowsOf(acct.id)
      expect((await resend('email.delivered', first?.providerMessageId ?? '')).status).toBe(200)
      expect(
        (
          await resend('email.bounced', second?.providerMessageId ?? '', {
            bounce: { message: "The recipient's mailbox does not exist" },
          })
        ).status,
      ).toBe(200)
      // A late "delivered" never moves a failed row back.
      await resend('email.delivered', second?.providerMessageId ?? '')
      const log = await rpc<Page<CityLedgerMessageRow>>(
        t,
        k.finance.cookie,
        'cityLedger/messages',
        {
          accountId: acct.id,
        },
      )
      expect(log.status).toBe(200)
      expect(log.data.total).toBe(2)
      expect(log.data.items.map((r) => [r.status, r.sentBy, r.reason])).toEqual([
        ['failed', null, "Email bounced · The recipient's mailbox does not exist"],
        ['delivered', null, null],
      ])
      expect(log.data.items[1]?.title).toMatch(/^Reminder · VI\/OLD\/\d+ · 3 days before due$/)
    })

    it('keeps another group out', async () => {
      const acct = await account()
      await switchFeature(t.db, k.otherOrgId, { feature: 'finance', to: 'on', reason: 'Test' })
      const theirs = await rpc(t, k.other.cookie, 'cityLedger/messages', { accountId: acct.id })
      expect(theirs.status).toBe(404)
      const sw = await rpc(t, k.other.cookie, 'cityLedger/setAccountReminders', {
        accountId: acct.id,
        on: false,
      })
      expect(sw.status).toBe(404)
      const company = await rpc(t, k.other.cookie, 'cityLedger/setCompanyReminders', {
        entityId: k.hospitality.id,
        on: false,
      })
      expect(company.status).toBe(404)
    })
  })
})
