// Printing invoices and statements through the real HTTP flow (spec: "Invoices · Print",
// "Statement", permissions rows "Print an invoice" and "Print a statement"): copy numbers and their
// audit events, the PDF behind each 5-minute link rendered from the frozen snapshot with the
// row's void status, the refusals (scoping, another group, opening balances, a member limited to
// one of the company's two hotels, more than 500 lines) and expired or tampered links.
import {
  addDays,
  type InvoiceData,
  newId,
  type Page,
  type ReceiptView,
  type StatementLineView,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import {
  type Account,
  addAccount,
  checkOutWith,
  companyRow,
  corporateGuest,
  type KoraCityLedger,
  koraCityLedger,
  prepare,
} from '../city-ledger/testing.ts'
import { cityLedgerInvoices } from '../db/schema/city-ledger.ts'
import { setHotel } from '../finance/testing.ts'
import { importFile, statementCsv } from '../matching/testing.ts'
import { rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { loadAccess } from '../tenancy/access.ts'
import { type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { renderInvoice } from './invoice.ts'
import { invoiceLinkFor } from './ledger-link.ts'
import { statementData } from './statement-data.ts'

// Each render is recorded, so a test can see what the PDF was drawn from.
vi.mock('./invoice.ts', async (original) => {
  const real = await original<typeof import('./invoice.ts')>()
  return { ...real, renderInvoice: vi.fn(real.renderInvoice) }
})

const url = process.env.TEST_DATABASE_URL
const SECRET = 'test-only-secret-that-is-at-least-32-characters'

type Link = { url: string; copy: number; lines?: number }
type Problem = { code?: string; lines?: number }

describe.skipIf(!url)('printing invoices and statements', { timeout: 180_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraCityLedger
  let acme: Account
  let attendant: Person
  let day = DAY
  const invoices: Record<'vi' | 'ikeja' | 'voided' | 'opening', string> = {
    vi: '',
    ikeja: '',
    voided: '',
    opening: '',
  }

  const invoiceLink = (who: Person, invoiceId: string) =>
    rpc<Link>(t, who.cookie, 'documents/invoiceLink', { invoiceId })
  const statementLink = (who: Person, input: Record<string, string>) =>
    rpc<Link>(t, who.cookie, 'documents/statementLink', input)
  const period = () => ({
    accountId: acme.id,
    entityId: k.hospitality.id,
    from: addDays(DAY, -60),
    to: day,
  })
  const invoiceRow = async (id: string) =>
    (await t.db.select().from(cityLedgerInvoices).where(eq(cityLedgerInvoices.id, id)))[0]

  // A guest billed to Acme for 2 nights, checked out to the city ledger on the departure date.
  async function settled(at: 'vi' | 'ikeja', room: number) {
    day = addDays(day, 4)
    const g = await corporateGuest(t, k, acme, { arrival: day, nights: 2, room, at })
    day = addDays(day, 2)
    await setHotel(t, g.hotelId, { businessDate: day })
    const who = at === 'vi' ? k.frontDesk : k.owner
    const prep = await prepare(t, who, g.stay.id)
    const done = await checkOutWith(t, who, g.stay.id, { folioId: companyRow(prep.data)?.id })
    if (done.out.status !== 200) throw new Error(`check-out failed: ${done.out.data.message}`)
    const [row] = await t.db
      .select({ id: cityLedgerInvoices.id })
      .from(cityLedgerInvoices)
      .where(eq(cityLedgerInvoices.stayId, g.stay.id))
    if (!row) throw new Error('no invoice')
    return { ...g, invoiceId: row.id }
  }

  async function financeAccess() {
    const access = await loadAccess(
      t.db,
      k.orgId,
      { id: k.finance.userId, name: 'Kunle Ade' },
      { allFeatures: true },
    )
    if (!access) throw new Error('no access')
    return access
  }

  beforeAll(async () => {
    k = await koraCityLedger(t)
    acme = await addAccount(t, k.orgId, { name: 'Acme Energy Ltd' })
    attendant = await person(t, k.orgId, 'Bisi Ola', 'room_attendant')
    const { addOpeningBalanceInTx } = await import('../city-ledger/opening.ts')
    const access = await financeAccess()
    invoices.opening = (
      await t.db.transaction((tx) =>
        addOpeningBalanceInTx(tx, access, {
          entityId: k.hospitality.id,
          propertyId: k.vi.id,
          accountId: acme.id,
          legacyNumber: 'VI/2610/0214',
          issueDate: addDays(DAY, -44),
          amount: '1720000',
        }),
      )
    ).id
    invoices.vi = (await settled('vi', 0)).invoiceId
    invoices.ikeja = (await settled('ikeja', 0)).invoiceId
    const reversedStay = await settled('vi', 1)
    invoices.voided = reversedStay.invoiceId
    const reversed = await rpc(t, k.gm.cookie, 'checkOut/reverse', {
      idempotencyKey: newId(),
      stayId: reversedStay.stay.id,
      reason: 'Checked out by mistake',
    })
    if (reversed.status !== 200) throw new Error('reverse failed')
    // A transfer from Acme on Zenith ••••4471, received to the city ledger.
    const imported = await importFile(t, k.finance, {
      propertyId: k.vi.id,
      kind: 'bank_statement',
      bankAccountId: k.zenith.id,
      csv: statementCsv([
        {
          date: day,
          narration: 'TRF FROM ACME ENERGY',
          reference: 'FT2611250091',
          credit: '500,000.00',
        },
      ]),
    })
    if (imported.applied.status !== 200) throw new Error('import failed')
    const lines = await rpc<Page<StatementLineView>>(t, k.finance.cookie, 'matching/lines/list', {
      propertyId: k.vi.id,
      pageSize: 100,
    })
    const line = lines.data.items.find((l) => l.narration === 'TRF FROM ACME ENERGY')
    const received = await rpc<ReceiptView>(t, k.finance.cookie, 'cityLedger/receive', {
      idempotencyKey: newId(),
      lineId: line?.id,
      accountId: acme.id,
      propertyId: k.vi.id,
    })
    if (received.status !== 200) throw new Error(`receive failed: ${JSON.stringify(received.data)}`)
  })

  describe('an invoice', () => {
    it('prints the original then REPRINT · copy 2, each an invoice.printed event', async () => {
      const first = await invoiceLink(k.frontDesk, invoices.vi)
      expect(first.status).toBe(200)
      expect(first.data.copy).toBe(1)
      expect(first.data.url).toMatch(/^\/api\/files\/invoice\?t=/)
      const second = await invoiceLink(k.finance, invoices.vi)
      expect(second.data.copy).toBe(2)
      const events = (await auditFor(t, k.orgId, 'invoice.printed', invoices.vi)).sort(
        (a, b) => (a.after as { copy: number }).copy - (b.after as { copy: number }).copy,
      )
      const row = await invoiceRow(invoices.vi)
      expect(events.map((e) => e.after)).toEqual([
        expect.objectContaining({ invoiceId: invoices.vi, number: row?.numberText, copy: 1 }),
        expect.objectContaining({ copy: 2, print: 'reprint' }),
      ])
      expect(events[0]).toMatchObject({
        actorName: 'Chiamaka Eze',
        propertyId: k.vi.id,
        entityType: 'city_ledger_invoice',
      })
    })

    it('serves the PDF from the frozen snapshot with the copy number, inline and never cached', async () => {
      const link = await invoiceLink(k.frontDesk, invoices.vi)
      const res = await t.call(link.data.url, {})
      expect(res.status).toBe(200)
      const row = await invoiceRow(invoices.vi)
      expect(res.headers.get('content-type')).toBe('application/pdf')
      expect(res.headers.get('cache-control')).toBe('no-store')
      expect(res.headers.get('content-disposition')).toBe(
        `inline; filename="invoice-${row?.numberText}.pdf"`,
      )
      expect(
        Buffer.from(await res.arrayBuffer())
          .subarray(0, 5)
          .toString(),
      ).toBe('%PDF-')
      expect(vi.mocked(renderInvoice)).toHaveBeenLastCalledWith(row?.snapshot as InvoiceData, {
        copy: link.data.copy,
        void: false,
      })
    })

    it('stamps a voided invoice VOID, keeping its number', async () => {
      const link = await invoiceLink(k.gm, invoices.voided)
      expect(link.data.copy).toBe(1)
      const res = await t.call(link.data.url, {})
      expect(res.status).toBe(200)
      const row = await invoiceRow(invoices.voided)
      expect(row?.status).toBe('void')
      expect(vi.mocked(renderInvoice)).toHaveBeenLastCalledWith(row?.snapshot as InvoiceData, {
        copy: 1,
        void: true,
      })
    })

    it('is not found at a hotel outside access, from another group, or for an unknown id', async () => {
      for (const [who, id] of [
        [k.frontDesk, invoices.ikeja],
        [k.other, invoices.vi],
        [k.finance, newId()],
      ] as const) {
        const refused = await invoiceLink(who, id)
        expect(refused.status).toBe(404)
        expect((refused.data as { data?: Problem }).data?.code).toBe('INVOICE_NOT_FOUND')
      }
      expect((await invoiceLink(k.owner, invoices.ikeja)).status).toBe(200)
    })

    it('refuses someone who reads neither folios nor the city ledger, writing nothing', async () => {
      const before = (await auditFor(t, k.orgId, 'invoice.printed', invoices.ikeja)).length
      const refused = await invoiceLink(attendant, invoices.ikeja)
      expect(refused.status).toBe(403)
      expect((await auditFor(t, k.orgId, 'invoice.printed', invoices.ikeja)).length).toBe(before)
    })

    it('has no PDF for an opening balance, and hides it from folio readers', async () => {
      const refused = await invoiceLink(k.finance, invoices.opening)
      expect(refused.status).toBe(400)
      expect(refused.data).toMatchObject({
        message: 'VI/2610/0214 is an opening balance from your old system. Print it from there.',
        data: { code: 'INVOICE_NOT_PRINTABLE' },
      })
      expect((await invoiceLink(k.frontDesk, invoices.opening)).status).toBe(404)
    })

    it('answers 404 to an expired, tampered or missing link', async () => {
      const stale = invoiceLinkFor(
        SECRET,
        { organizationId: k.orgId, invoiceId: invoices.vi, copy: 1 },
        Date.now() - 6 * 60 * 1000,
      )
      const fresh = (await invoiceLink(k.frontDesk, invoices.vi)).data.url
      const [body, signature] = (new URL(fresh, 'http://x').searchParams.get('t') ?? '').split('.')
      const claims = JSON.parse(Buffer.from(body ?? '', 'base64url').toString())
      const forged = Buffer.from(JSON.stringify({ ...claims, copy: claims.copy + 1 })).toString(
        'base64url',
      )
      const otherGroup = invoiceLinkFor(SECRET, {
        organizationId: k.otherOrgId,
        invoiceId: invoices.vi,
        copy: 1,
      })
      for (const path of [
        stale,
        `/api/files/invoice?t=${forged}.${signature}`,
        '/api/files/invoice',
        otherGroup,
        // A statement link never opens an invoice: each purpose signs with its own key.
        fresh.replace('/api/files/invoice', '/api/files/statement'),
      ]) {
        const res = await t.call(path, {})
        expect(res.status).toBe(404)
        expect(res.headers.get('cache-control')).toBe('no-store')
      }
    })
  })

  describe('a statement', () => {
    it('builds the period from the ledger: opening, invoices, a void, a receipt, ageing and pay-to', async () => {
      const data = await statementData(
        t.db,
        await financeAccess(),
        period(),
        new Date('2026-11-29T11:04:00Z'),
      )
      const vi = await invoiceRow(invoices.vi)
      const voided = await invoiceRow(invoices.voided)
      expect(data.issuer).toMatchObject({ entityName: 'Kora Hospitality Ltd' })
      expect(data.account).toMatchObject({ name: 'Acme Energy Ltd', termsDays: 30 })
      expect(data.openingBalance).toBe('0.00')
      expect(data.lines.map((l) => l.reference)).toEqual([
        'VI/2610/0214',
        vi?.numberText,
        expect.stringMatching(/^KHL-/),
        voided?.numberText,
        voided?.numberText,
        'FT2611250091',
      ])
      expect(data.lines[0]).toMatchObject({ detail: 'Opening balance', charges: '1720000.00' })
      expect(data.lines[1]?.detail).toMatch(/^[A-Z]\. .+ · VI · 2 nights$/)
      expect(data.lines[2]?.detail).toMatch(/^[A-Z]\. .+ · .+ · 2 nights$/)
      expect(data.lines[4]).toMatchObject({ charges: `-${voided?.amount}` })
      expect(data.lines[4]?.detail).toMatch(/^Void · /)
      expect(data.lines[5]).toMatchObject({
        // Stage 5 brick 3: the line names the invoices the transfer was allocated to.
        detail: 'Transfer received · Zenith ••••4471 · VI/2610/0214 ₦500,000.00',
        payments: '500000.00',
      })
      expect(data.closingBalance).toBe(data.lines.at(-1)?.balance)
      expect(data.ageing.total).toBe(data.closingBalance)
      expect(data.payTo).toEqual([
        expect.objectContaining({ bank: 'Zenith Bank', hotels: ['Kora Victoria Island'] }),
      ])
      expect(data.generatedLine).toBe('Generated by Vento · 29 Nov 2026 12:04 · Kunle Ade')
      // From after the opening balance: it is carried as the opening balance instead.
      const later = await statementData(t.db, await financeAccess(), {
        ...period(),
        from: addDays(DAY, -1),
      })
      expect(later.openingBalance).toBe('1720000.00')
      expect(later.lines[0]?.reference).toBe(vi?.numberText)
    })

    it('prints for finance with the account, company, period and closing balance audited', async () => {
      const first = await statementLink(k.finance, period())
      expect(first.status).toBe(200)
      expect(first.data).toMatchObject({ copy: 1, lines: 6 })
      expect(first.data.url).toMatch(/^\/api\/files\/statement\?t=/)
      expect((await statementLink(k.finance, period())).data.copy).toBe(2)
      const event = (await auditFor(t, k.orgId, 'statement.printed', acme.id)).find(
        (e) => (e.after as { copy: number }).copy === 1,
      )
      expect(event?.after).toMatchObject({
        accountId: acme.id,
        entityId: k.hospitality.id,
        entityName: 'Kora Hospitality Ltd',
        from: period().from,
        to: period().to,
        lines: 6,
        copy: 1,
      })
      const after = event?.after as { closingBalance: string; accountNumber: string } | undefined
      const data = await statementData(t.db, await financeAccess(), period())
      expect(after?.closingBalance).toBe(data.closingBalance)
      const res = await t.call(first.data.url, {})
      expect(res.status).toBe(200)
      expect(res.headers.get('content-disposition')).toBe(
        `inline; filename="statement-${after?.accountNumber}.pdf"`,
      )
      expect(res.headers.get('cache-control')).toBe('no-store')
      expect(
        Buffer.from(await res.arrayBuffer())
          .subarray(0, 5)
          .toString(),
      ).toBe('%PDF-')
    })

    it('needs someone who works at every hotel of the company', async () => {
      for (const who of [k.gm, k.viFinance]) {
        const refused = await statementLink(who, period())
        expect(refused.status).toBe(403)
        expect(refused.data).toMatchObject({
          message:
            'Statements cover every Kora Hospitality Ltd hotel. Only someone who works at all of them can print one. Ask finance.',
          data: { code: 'COMPANY_ACCESS_REQUIRED' },
        })
      }
      expect((await statementLink(k.frontDesk, period())).status).toBe(403)
      expect((await statementLink(k.other, period())).status).toBe(404)
    })

    it('refuses more than 500 lines before writing anything', async () => {
      const busy = await addAccount(t, k.orgId)
      await t.db.insert(cityLedgerInvoices).values(
        Array.from({ length: 501 }, (_, i) => ({
          organizationId: k.orgId,
          entityId: k.hospitality.id,
          accountId: busy.id,
          kind: 'opening' as const,
          numberText: `OLD/${i}`,
          legacyNumber: `OLD/${i}`,
          issueDate: addDays(DAY, -30),
          dueDate: DAY,
          termsDays: 30,
          amount: '1000.00',
          byMemberId: k.finance.memberId,
          byName: 'Kunle Ade',
          businessDate: DAY,
        })),
      )
      const refused = await statementLink(k.finance, { ...period(), accountId: busy.id })
      expect(refused.status).toBe(400)
      expect(refused.data).toMatchObject({
        message: 'This statement has 501 lines. Pick a shorter period.',
        data: { code: 'STATEMENT_TOO_LONG', lines: 501 },
      })
      expect(await auditFor(t, k.orgId, 'statement.printed', busy.id)).toHaveLength(0)
    })

    it('refuses a From after To', async () => {
      const refused = await statementLink(k.finance, {
        ...period(),
        from: day,
        to: addDays(day, -1),
      })
      expect(refused.status).toBe(400)
      expect((refused.data as { data?: Problem }).data?.code).toBe('STATEMENT_PERIOD')
    })
  })
})
