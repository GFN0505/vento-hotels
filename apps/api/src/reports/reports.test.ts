// Reports against the test database through the real HTTP flow (spec: stage-1-reports.md). Kora
// Victoria Island on D: a British guest and a Nigerian guest in house, a 10% discount, an arrival
// marked a no-show, then night audit closes D. The closed-day reports read that day close; the
// others read the dated rows; the register's export is recorded with its reason.
import {
  addDays,
  type DayCloseFigures,
  type NightAuditRun,
  newId,
  type ReportView,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type KoraCityLedger, koraCityLedger } from '../city-ledger/testing.ts'
import { auditEvents } from '../db/schema/governance.ts'
import { dayCloses } from '../db/schema/night-audit.ts'
import { inHouse, openShift } from '../folios/testing.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { checkIn, nigerian } from '../reservations/check-in/testing.ts'
import { DAY } from '../reservations/testing.ts'
import type { Person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('reports', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraCityLedger
  const D = DAY
  const report = (who: Person, input: Record<string, unknown>, propertyId?: string) =>
    rpc<ReportView>(t, who.cookie, 'reports/get', { propertyId: propertyId ?? k.vi.id, ...input })
  const cells = (view: ReportView, table = 0) => view.tables[table]?.rows.map((r) => r.cells) ?? []
  let noShowNumber: string
  const closeOf = async () => {
    const [close] = await t.db.select().from(dayCloses).where(eq(dayCloses.propertyId, k.vi.id))
    return close?.figures as DayCloseFigures | undefined
  }

  beforeAll(async () => {
    k = await koraCityLedger(t)
    await inHouse(t, k, D, 0, 2)
    const local = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: D,
      departure: addDays(D, 1),
      discount: { kind: 'percent', value: '10', reason: 'repeat_guest' },
    })
    const room = k.dlk[1]
    if (!room) throw new Error('no room')
    const checked = await checkIn(t, k.gm.cookie, local.stay, room.id, {
      businessDate: D,
      registrations: [nigerian()],
    })
    if (checked.status !== 200) throw new Error(`check-in failed: ${checked.data.message}`)
    const arrival = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: D,
      departure: addDays(D, 1),
    })
    noShowNumber = arrival.number
    const marked = await rpc(t, k.gm.cookie, 'nightAudit/markNoShows', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      reservations: [{ reservationId: arrival.id, version: arrival.detail.version }],
    })
    if (marked.status !== 200) throw new Error('no-show failed')
    const run = await rpc<NightAuditRun>(t, k.gm.cookie, 'nightAudit/start', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      businessDate: D,
    })
    if (run.data.status !== 'completed')
      throw new Error(`audit failed: ${JSON.stringify(run.data)}`)
  }, 180_000)

  it("reads the manager's flash from the day close, and says an open date isn't ready", async () => {
    const figures = await closeOf()
    const flash = await report(k.gm, { report: 'flash' })
    expect(flash.status).toBe(200)
    expect(flash.data.date).toBe(D)
    const occupancy = flash.data.figures.find((f) => f.label === 'Occupancy')
    expect(occupancy?.value).toBe(figures?.rooms.occupancyPercent)
    const total = cells(flash.data).find((c) => c.line === 'Total revenue')
    expect(total?.day).toBe(figures?.revenueNet)
    expect(flash.data.source).toContain('closed')
    const open = await report(k.gm, { report: 'flash', date: addDays(D, 1) })
    expect(open.data.empty).toContain('still open')
  })

  it('sums the closes for revenue and taxes, naming dates with no close', async () => {
    const figures = await closeOf()
    const revenue = await report(k.finance, { report: 'revenue', from: D, to: D })
    expect(revenue.status).toBe(200)
    expect(revenue.data.tables[0]?.total?.net).toBe(figures?.revenueNet)
    const taxes = await report(k.finance, { report: 'tax', from: addDays(D, -1), to: D })
    const taxTotal = figures?.taxes.reduce((sum, x) => sum + Number(x.amount), 0) ?? 0
    expect(Number(taxes.data.tables[0]?.total?.amount)).toBeCloseTo(taxTotal, 2)
    expect(taxes.data.notes.join(' ')).toContain('No day close for')
  })

  it('lists arrivals, in house and departures for a date', async () => {
    const arrivals = await report(k.frontDesk, { report: 'arrivals', date: D })
    expect(arrivals.data.tables[0]?.rows).toHaveLength(3)
    const noShow = arrivals.data.tables[0]?.rows.find((r) => r.cells.number === noShowNumber)
    expect(noShow).toMatchObject({ tone: 'rose', cells: { status: 'No-show' } })
    const inHouseRows = await report(k.frontDesk, { report: 'in_house', date: D })
    expect(cells(inHouseRows.data).map((c) => c.room)).toEqual(
      [k.dlk[0]?.number, k.dlk[1]?.number].sort(),
    )
    const leaving = await report(k.frontDesk, { report: 'departures', date: addDays(D, 1) })
    expect(leaving.data.tables[0]?.rows).toHaveLength(1)
  })

  it('shows the register masked, with foreign nationals only on request', async () => {
    const all = await report(k.frontDesk, { report: 'register', date: D })
    expect(all.status).toBe(200)
    expect(all.data.tables[0]?.rows).toHaveLength(2)
    expect(JSON.stringify(all.data)).not.toContain('A01234567')
    expect(JSON.stringify(all.data)).not.toContain('12345678901')
    const foreign = await report(k.frontDesk, { report: 'register', date: D, foreignOnly: true })
    expect(cells(foreign.data).map((c) => c.nationality)).toEqual(['British'])
    expect(cells(foreign.data)[0]?.id).toBe('Passport A0•••••67')
    const future = await report(k.frontDesk, { report: 'register', date: addDays(D, 5) })
    expect(future.data.data?.code).toBe('REPORT_DATES')
    // Finance doesn't see the register; front desk doesn't see the flash.
    expect((await report(k.finance, { report: 'register' })).status).toBe(403)
    expect((await report(k.frontDesk, { report: 'flash' })).status).toBe(403)
  })

  it('records every register export with its reason, and refuses one without', async () => {
    const none = await rpc(t, k.frontDesk.cookie, 'reports/exportRegister', {
      propertyId: k.vi.id,
      date: D,
      format: 'print',
      reason: ' ',
    })
    expect(none.status).toBe(400)
    const finance = await rpc(t, k.finance.cookie, 'reports/exportRegister', {
      propertyId: k.vi.id,
      date: D,
      format: 'print',
      reason: 'Audit check',
    })
    expect(finance.status).toBe(403)
    const done = await rpc<ReportView>(t, k.frontDesk.cookie, 'reports/exportRegister', {
      propertyId: k.vi.id,
      date: D,
      foreignOnly: true,
      format: 'csv',
      reason: 'Police request, Bar Beach division',
    })
    expect(done.status).toBe(200)
    expect(done.data.tables[0]?.rows).toHaveLength(1)
    const logged = await t.db
      .select()
      .from(auditEvents)
      .where(
        and(eq(auditEvents.propertyId, k.vi.id), eq(auditEvents.action, 'guest_register.exported')),
      )
    expect(logged).toHaveLength(1)
    expect(logged[0]).toMatchObject({
      reason: 'Police request, Bar Beach division',
      actorMemberId: k.frontDesk.memberId,
      after: { night: D, foreignOnly: true, format: 'csv', rows: 1, foreignRows: 1, masked: true },
    })
  })

  it('lists no-shows with their penalty, and discounts by staff', async () => {
    const ended = await report(k.gm, { report: 'no_shows', from: D, to: D })
    expect(cells(ended.data).map((c) => c.number)).toEqual([noShowNumber])
    const given = await report(k.gm, { report: 'discounts', from: D, to: D })
    expect(cells(given.data)).toEqual([
      expect.objectContaining({ percent: '10', reason: 'Repeat guest', by: 'Chiamaka Eze' }),
    ])
    // As recorded at booking: the plan price less the sold price over the stay's one night.
    const [event] = await t.db
      .select()
      .from(auditEvents)
      .where(
        and(eq(auditEvents.propertyId, k.vi.id), eq(auditEvents.action, 'stay.discount_applied')),
      )
    const recorded = (event?.after as { belowPlan?: string } | null)?.belowPlan
    expect(recorded).toMatch(/^\d+\.\d\d$/)
    expect(cells(given.data)[0]?.amount).toBe(recorded)
    expect(cells(given.data, 1)[0]).toMatchObject({ name: 'Chiamaka Eze', count: '1' })
  })

  it('reads cashier shifts, deposits held and city ledger ageing', async () => {
    // Chiamaka's open shift: listed, its takings hidden until she counts it (the blind count).
    await openShift(t, k, k.frontDesk)
    const shifts = await report(k.finance, {
      report: 'shifts',
      from: addDays(D, 1),
      to: addDays(D, 1),
    })
    expect(shifts.status).toBe(200)
    expect(cells(shifts.data)).toEqual([
      expect.objectContaining({
        cashier: 'Chiamaka Eze',
        closed: 'Open',
        cash: null,
        difference: null,
      }),
    ])
    // The cashier reads only their own shifts.
    const own = await report(k.cashier, {
      report: 'shifts',
      from: addDays(D, 1),
      to: addDays(D, 1),
    })
    expect(own.status).toBe(200)
    expect(own.data.tables[0]?.rows).toHaveLength(0)
    const deposits = await report(k.finance, { report: 'deposits' })
    expect(deposits.status).toBe(200)
    expect(deposits.data.date).toBeNull()
    const ageing = await report(k.finance, { report: 'ageing' })
    expect(ageing.status).toBe(200)
  })

  it('refuses periods over 92 days or backwards', async () => {
    const long = await report(k.gm, { report: 'no_shows', from: addDays(D, -100), to: D })
    expect(long.data.data?.code).toBe('REPORT_DATES')
    const backwards = await report(k.gm, { report: 'no_shows', from: D, to: addDays(D, -1) })
    expect(backwards.data.data?.code).toBe('REPORT_DATES')
  })

  it('keeps other groups and other hotels out', async () => {
    expect((await report(k.other, { report: 'arrivals' })).status).toBe(404)
    expect((await report(k.gm, { report: 'arrivals' }, k.ikeja.id)).status).toBe(404)
    const theirs = await rpc(t, k.other.cookie, 'reports/exportRegister', {
      propertyId: k.vi.id,
      format: 'print',
      reason: 'Police request',
    })
    expect(theirs.status).toBe(404)
  })
})
