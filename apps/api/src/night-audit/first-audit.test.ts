// The first night audit before go-live (going-live.md step 13; decision 0036): the hotel follows its
// calendar until then, takes the imported opening balances (city ledger invoices, deposits brought
// forward on future reservations) and the first audit closes the go-live day, marks the hotel live and
// brings those balances forward. Kora Victoria Island, imports made on 23 Nov, go-live day 25 Nov 2026.
import {
  DATA_IMPORT_COLUMNS,
  type DataImportJob,
  type DataImportKind,
  type DayClose,
  type NightAuditRun,
  newId,
  type TaxSetup,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { addAccount } from '../city-ledger/testing.ts'
import { cityLedgerInvoices } from '../db/schema/city-ledger.ts'
import { auditEvents } from '../db/schema/governance.ts'
import { dayCloses } from '../db/schema/night-audit.ts'
import { properties } from '../db/schema/tenancy.ts'
import { setHotel } from '../finance/testing.ts'
import { toCsv } from '../imports/csv.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { DAY, koraBooking } from '../reservations/testing.ts'
import type { Person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { followCalendar } from './follow-calendar.ts'

const url = process.env.TEST_DATABASE_URL

type K = Awaited<ReturnType<typeof koraBooking>>

describe.skipIf(!url)('the first night audit before go-live', { timeout: 180_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  const GO_LIVE = DAY
  const IMPORT_DAY = '2026-11-23'
  let k: K
  let acmeName = ''

  const file = (kind: DataImportKind, rows: Record<string, string>[]) =>
    toCsv([
      DATA_IMPORT_COLUMNS[kind].map((c) => c.header),
      ...rows.map((row) => DATA_IMPORT_COLUMNS[kind].map((c) => row[c.key] ?? '')),
    ])
  async function importFile(who: Person, kind: DataImportKind, rows: Record<string, string>[]) {
    const job = await rpc<DataImportJob>(t, who.cookie, 'dataImport/create', {
      propertyId: k.vi.id,
      kind,
      fileName: `${kind}.csv`,
      content: Buffer.from(file(kind, rows), 'utf8').toString('base64'),
    })
    expect(job.data.problems, JSON.stringify(job.data.problems)).toEqual([])
    const done = await rpc<DataImportJob>(t, who.cookie, 'dataImport/apply', {
      idempotencyKey: newId(),
      jobId: job.data.id,
      skipProblems: false,
    })
    expect(done.status).toBe(200)
    return done.data
  }
  const hotel = async () =>
    (await t.db.select().from(properties).where(eq(properties.id, k.vi.id)))[0]
  const audit = (businessDate: string) =>
    rpc<NightAuditRun>(t, k.gm.cookie, 'nightAudit/start', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      businessDate,
    })
  const closeFor = async (businessDate: string) => {
    const closes = await t.db.select().from(dayCloses).where(eq(dayCloses.propertyId, k.vi.id))
    const row = closes.find((c) => c.businessDate === businessDate)
    if (!row) throw new Error(`no close for ${businessDate}`)
    return {
      row,
      view: (await rpc<DayClose>(t, k.gm.cookie, 'nightAudit/closes/get', { id: row.id })).data,
    }
  }
  const balance = (close: DayClose, key: string) =>
    close.figures.balances.find((b) => b.key === key)

  beforeAll(async () => {
    k = await koraBooking(t)
    await setHotel(t, k.vi.id, { businessDate: IMPORT_DAY, liveSince: null })
    // Taxes verified by finance, as the checklist asks before go-live.
    const setup = await rpc<TaxSetup>(t, k.finance.cookie, 'taxes/get', { propertyId: k.vi.id })
    expect(setup.data.setUp).toBe(true)
    for (const rate of setup.data.taxes.flatMap((tax) => tax.rates).filter((r) => r.toVerify)) {
      const verified = await rpc(t, k.finance.cookie, 'taxes/verify', {
        propertyId: k.vi.id,
        rateId: rate.id,
        source: 'Nigeria Tax Act 2025',
      })
      if (verified.status !== 200) throw new Error('verify failed')
    }
    const acme = await addAccount(t, k.orgId, { name: 'Acme Opening Ltd', number: 900 })
    acmeName = acme.name
    await importFile(k.finance, 'opening_balances', [
      {
        company: acme.name,
        hotel: 'Kora Victoria Island',
        invoice: 'VI/2610/0214',
        date: '2026-10-12',
        amount: '3720000',
      },
      {
        company: acme.name,
        hotel: 'Kora Victoria Island',
        invoice: 'VI/2611/0362',
        date: '2026-11-02',
        amount: '2160000',
      },
    ])
    await importFile(k.gm, 'reservations', [
      {
        reference: 'OLD-1',
        firstName: 'Ngozi',
        lastName: 'Opening',
        phone: '+2348035500001',
        arrival: '2026-12-10',
        departure: '2026-12-12',
        roomType: 'EXK',
        ratePlan: 'BAR',
        deposit: '150000',
        depositDate: '2026-11-20',
        depositMethod: 'Transfer',
        depositReference: 'FT26112045',
      },
    ])
  })

  it('follows the calendar until the first audit: 06:00 Lagos on 25 Nov moves the date from 23 Nov to 25 Nov, and the hotel is not live', async () => {
    expect((await hotel())?.liveSince).toBeNull()
    await followCalendar(t.db, new Date('2026-11-25T06:00:00Z'))
    expect(await hotel()).toMatchObject({ businessDate: GO_LIVE, liveSince: null })
  })

  it('dates an opening invoice imported on the go-live day with that business date', async () => {
    await importFile(k.finance, 'opening_balances', [
      {
        company: acmeName,
        hotel: 'Kora Victoria Island',
        invoice: 'VI/2611/0470',
        date: '2026-11-20',
        amount: '120000',
      },
    ])
    const [row] = await t.db
      .select({ businessDate: cityLedgerInvoices.businessDate })
      .from(cityLedgerInvoices)
      .where(
        and(
          eq(cityLedgerInvoices.organizationId, k.orgId),
          eq(cityLedgerInvoices.legacyNumber, 'VI/2611/0470'),
        ),
      )
    expect(row?.businessDate).toBe(GO_LIVE)
  })

  it('closes the go-live day, makes the hotel live from it and moves the date one day on', async () => {
    const run = await audit(GO_LIVE)
    expect(run.data, JSON.stringify(run.data)).toMatchObject({ status: 'completed' })
    expect(await hotel()).toMatchObject({ businessDate: '2026-11-26', liveSince: GO_LIVE })
  })

  it('brings the imported city ledger invoices forward in the first day close, balanced; one imported on the go-live day is its movement', async () => {
    const { row, view } = await closeFor(GO_LIVE)
    expect(row.firstClose).toBe(true)
    expect(balance(view, 'city_ledger')).toMatchObject({
      broughtForward: '5880000.00',
      movement: '120000.00',
      carriedForward: '6000000.00',
    })
    expect(view.figures.balanced).toBe(true)
  })

  it('brings the deposits brought forward into the first day close as credit on guest folios and as deposits held', async () => {
    const { view } = await closeFor(GO_LIVE)
    expect(balance(view, 'guest_folios')).toMatchObject({
      broughtForward: '-150000.00',
      movement: '0.00',
      carriedForward: '-150000.00',
    })
    expect(view.figures.depositsHeld).toBe('150000.00')
  })

  it('records the go-live in the audit trail on the first close', async () => {
    const { row } = await closeFor(GO_LIVE)
    const events = await t.db.select().from(auditEvents).where(eq(auditEvents.entityId, row.runId))
    const completed = events.find((e) => e.action === 'night_audit.completed')
    expect(completed?.after).toMatchObject({ firstAudit: true, liveSince: GO_LIVE })
    expect(await auditFor(t, k.orgId, 'night_audit.completed')).toHaveLength(1)
  })

  it('starts the second day close from the first one’s carried forward, with no second go-live', async () => {
    await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: '2026-12-20',
      departure: '2026-12-21',
    })
    const run = await audit('2026-11-26')
    expect(run.data.status).toBe('completed')
    const { row, view } = await closeFor('2026-11-26')
    expect(row.firstClose).toBe(false)
    expect(balance(view, 'city_ledger')?.broughtForward).toBe('6000000.00')
    expect(balance(view, 'guest_folios')?.broughtForward).toBe('-150000.00')
    expect(await hotel()).toMatchObject({ liveSince: GO_LIVE, businessDate: '2026-11-27' })
  })

  it('refuses a deposit import once the hotel is live', async () => {
    const job = await rpc<DataImportJob>(t, k.gm.cookie, 'dataImport/create', {
      propertyId: k.vi.id,
      kind: 'reservations',
      fileName: 'late.csv',
      content: Buffer.from(
        file('reservations', [
          {
            reference: 'OLD-2',
            firstName: 'Late',
            lastName: 'Deposit',
            phone: '+2348035500002',
            arrival: '2026-12-15',
            departure: '2026-12-16',
            roomType: 'EXK',
            ratePlan: 'BAR',
            deposit: '1000',
            depositDate: '2026-11-26',
          },
        ]),
        'utf8',
      ).toString('base64'),
    })
    expect(job.data.problems[0]?.message).toBe(
      'Kora Victoria Island is live. Take deposits at the desk.',
    )
  })
})
