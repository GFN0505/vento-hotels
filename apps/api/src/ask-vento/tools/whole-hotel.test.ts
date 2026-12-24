// Ask Vento's whole-hotel tools (docs/specs/stage-6-ask-vento-whole-hotel.md) against the test
// database: Kora Victoria Island with rooms and rates from the reservation fixtures, a stay booked
// for Sarah Collins and twelve rooms out of order (one with her name typed in the note). Each tool
// is closed when its module is off and when the person lacks its read permission; a GM limited to
// Victoria Island never reads Ikeja; no tool's output carries a guest's name or typed words; lists
// stop at 10 and say how many more.
import {
  ASK_VENTO_PAGES,
  defaultRule,
  type Feature,
  MEMBER_ROLES,
  newId,
  type Permission,
  type StockItem,
  type StoreDetail,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hotelsInView } from '../../analytics/view.ts'
import { addAccount } from '../../city-ledger/testing.ts'
import { approvals } from '../../db/schema/approvals.ts'
import { folioPostings, folios } from '../../db/schema/folios.ts'
import { reservations, stays } from '../../db/schema/reservations.ts'
import { roomOutOfOrder, rooms } from '../../db/schema/rooms.ts'
import { switchFeature } from '../../features/switches.ts'
import { MockAskVentoModel } from '../../integrations/ask-vento/mock.ts'
import { book, DAY, type KoraBooking, koraBooking } from '../../reservations/testing.ts'
import { type Access, loadAccess } from '../../tenancy/access.ts'
import { limitTo, person } from '../../tenancy/testing.ts'
import { createTestApp } from '../../test/harness.ts'
import { type ToolState, toolHandler } from '../tools.ts'
import { POS_SALES_READERS } from './pos.ts'

const url = process.env.TEST_DATABASE_URL
const GUEST = 'Collins'

// Every new tool (or part of a tool, under its key), its module, and the input it is asked with.
const period = { hotel: '', period: 'this_month', from: '', to: '' }
const today = { hotel: '', period: 'today', from: '', to: '' }
const leakage = { ...period, kinds: [] }
type Tool = { name: string; part?: string; features: Feature[]; input: Record<string, unknown> }
const TOOLS: Tool[] = [
  { name: 'reservations_summary', features: ['front_desk'], input: period },
  { name: 'rooms_and_prices', features: ['front_desk'], input: { hotel: '' } },
  {
    name: 'today_at_hotel',
    part: 'housekeeping',
    features: ['housekeeping'],
    input: { hotel: '' },
  },
  { name: 'maintenance_jobs', features: ['housekeeping'], input: period },
  { name: 'restaurant_and_bar', features: ['restaurant_pos'], input: period },
  { name: 'stores_and_orders', features: ['inventory'], input: { hotel: '' } },
  { name: 'money_and_audit', features: ['front_desk', 'finance'], input: period },
  { name: 'staff_today', features: ['hr_payroll'], input: { hotel: '' } },
  { name: 'daily_exceptions', features: ['front_desk'], input: today },
  { name: 'discounts_and_voids', part: 'roomChecks', features: ['front_desk'], input: leakage },
  { name: 'money_and_audit', part: 'tax', features: ['finance'], input: period },
  { name: 'companies_and_agents', features: ['front_desk', 'guests_sales'], input: period },
  { name: 'maintenance_jobs', part: 'power', features: ['housekeeping'], input: period },
]
const partOf = (output: unknown, tool: Pick<Tool, 'part'>) =>
  // A call with every part closed fails whole, with the main part's reason.
  (tool.part && (output as Record<string, unknown>)[tool.part]) || output
const FEATURES: Feature[] = [
  'front_desk',
  'housekeeping',
  'restaurant_pos',
  'inventory',
  'finance',
  'hr_payroll',
  'rosters_attendance',
  'analytics',
  'ask_vento',
  'guests_sales',
]

describe.skipIf(!url)('Ask Vento whole-hotel tools', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraBooking
  let owner: Access
  let gm: Access

  const signIn = async (id: string, name: string) => {
    const access = await loadAccess(t.db, k.orgId, { id, name })
    if (!access) throw new Error('no access')
    return access
  }
  const run = async (access: Access, name: string, input: unknown, propertyId: string | null) => {
    const { live, notLive } = await hotelsInView(t.db, access, null)
    const visible = [...live, ...notLive].sort((a, b) => a.name.localeCompare(b.name))
    const inView = visible.find((h) => h.id === propertyId) ?? null
    const state: ToolState = { used: [], links: [] }
    const ctx = { db: t.db, access, visible, inView, today: DAY }
    const result = await toolHandler(ctx, state)(name, input)
    return { ...result, links: state.links }
  }
  const errorOf = (output: unknown) => (output as { error?: string }).error
  // The owner allowed only these permissions, for the tools that answer part by part.
  const onlyAllowed = (...allowed: Permission[]): Access => ({
    ...owner,
    rules: Object.fromEntries(
      Object.entries(owner.rules).map(([key, rule]) => [
        key,
        { ...rule, allowed: allowed.includes(key as Permission) },
      ]),
    ) as Access['rules'],
  })
  let counter: Access
  let reservationId: string

  beforeAll(async () => {
    k = await koraBooking(t)
    for (const feature of FEATURES) {
      await switchFeature(t.db, k.orgId, { feature, to: 'on', reason: 'Tests' })
    }
    const made = await book(t, k.owner.cookie, k.vi.id, [
      { roomTypeId: k.types.dlk.id, ratePlanId: k.bar.id, arrival: DAY, departure: '2026-11-27' },
    ])
    if (made.status !== 200) throw new Error('booking failed')
    reservationId = made.data.id
    const viRooms = await t.db
      .select({ id: rooms.id })
      .from(rooms)
      .where(eq(rooms.propertyId, k.vi.id))
    for (const [i, room] of viRooms.slice(0, 12).entries()) {
      await t.db.insert(roomOutOfOrder).values({
        organizationId: k.orgId,
        propertyId: k.vi.id,
        roomId: room.id,
        fromDate: `2026-11-2${i % 5}`,
        backInService: '2026-12-31',
        reason: 'plumbing',
        reasonText: `Ms Sarah ${GUEST} flooded the bathroom`,
        note: `Called ${GUEST}`,
        businessDate: DAY,
        byMemberId: k.gm.memberId,
        byName: 'Tunde Bello',
        idempotencyKey: newId(),
      })
    }
    owner = await signIn(k.owner.userId, 'Adaeze Okafor')
    gm = await signIn(k.gm.userId, 'Tunde Bello')
    // A request waiting for Tunde, about Sarah Collins's stay.
    const now = new Date()
    await t.db.insert(approvals).values({
      organizationId: k.orgId,
      propertyId: k.vi.id,
      kind: 'stay_discount',
      permission: 'stay.rate_override',
      value: '20',
      valueKind: 'percent',
      status: 'pending',
      requesterMemberId: k.frontDesk.memberId,
      requesterName: 'Chiamaka Eze',
      requesterLimit: '12',
      approverMemberId: k.gm.memberId,
      approverName: 'Tunde Bello',
      bindingHash: 'test',
      subject: { guestName: `Sarah ${GUEST}`, hotelName: 'Kora Victoria Island' },
      actionKey: newId(),
      comment: `For ${GUEST}`,
      businessDate: DAY,
      requestedAt: now,
      expiresAt: new Date(now.getTime() + 30 * 60 * 1000),
      idempotencyKey: newId(),
    })
    // A kitchen store with tilapia below its reorder level, and Grace, who counts blind.
    const store = await t.rpc<StoreDetail>(k.owner.cookie, 'stores/create', {
      propertyId: k.vi.id,
      name: 'Kitchen store',
      kind: 'kitchen',
    })
    const fish = await t.rpc<StockItem>(k.owner.cookie, 'stores/createItem', {
      name: 'Tilapia (whole)',
      category: 'food',
      purchaseUnit: 'carton',
      issueUnit: 'kg',
      perPurchase: '10',
    })
    const added = await t.rpc<StoreDetail>(k.owner.cookie, 'stores/addItem', {
      storeId: store.data.id,
      itemId: fish.data.id,
      par: '40',
      reorder: '12',
    })
    const line = added.data.lines?.[0]
    if (!line) throw new Error(`stores setup failed: ${JSON.stringify(added.data)}`)
    const opened = await t.rpc<StoreDetail>(k.owner.cookie, 'stores/setOpening', {
      storeItemId: line.storeItemId,
      quantity: '5',
      unitCost: '4000',
      idempotencyKey: newId(),
    })
    if (opened.status !== 200) throw new Error(`opening failed: ${JSON.stringify(opened.data)}`)
    const grace = await person(t, k.orgId, 'Grace Effiong', 'housekeeping_supervisor')
    await limitTo(t, k.owner, grace, [k.vi.id])
    counter = await signIn(grace.userId, 'Grace Effiong')
  })

  it('answers every tool for the owner, with links to known pages and no guest name or note', async () => {
    for (const tool of TOOLS) {
      const result = await run(owner, tool.name, tool.input, k.vi.id)
      expect(errorOf(result.output), tool.name).toBeUndefined()
      expect(errorOf(partOf(result.output, tool)), tool.part).toBeUndefined()
      const words = JSON.stringify(result.output)
      if (process.env.SHOW) console.log(tool.name, words.slice(0, 700))
      expect(words, tool.name).not.toContain(GUEST)
      expect(words, tool.name).not.toContain('flooded')
      for (const link of result.links) {
        expect(ASK_VENTO_PAGES as readonly string[]).toContain(link.to)
      }
    }
  })

  it('closes each tool and part when its module is off, and without its read permission', async () => {
    const none = Object.fromEntries(
      Object.entries(owner.rules).map(([key, rule]) => [key, { ...rule, allowed: false }]),
    ) as Access['rules']
    for (const tool of TOOLS) {
      const label = tool.part ?? tool.name
      const off = { ...owner, features: owner.features.filter((f) => !tool.features.includes(f)) }
      // A part closed beside an open main part says why; with the main part closed too, the call fails.
      const expectClosed = (result: { output: unknown; isError?: boolean }, why: RegExp) => {
        if (tool.part && result.isError) return
        expect(errorOf(partOf(result.output, tool)), label).toMatch(why)
      }
      expectClosed(await run(off, tool.name, tool.input, k.vi.id), /^You don't have .+ in Vento\.$/)
      const barred = await run({ ...owner, rules: none }, tool.name, tool.input, k.vi.id)
      expectClosed(barred, /^You don't have access to /)
      // Every part here shares its main part's module and is closed with it, so the call fails;
      // but the approvals waiting beside the exceptions are the person's own, open to everyone.
      expect(barred.isError, label).toBe(tool.name === 'daily_exceptions' ? undefined : true)
    }
  })

  it('answers the parts that are open, and fails the call only when every part is closed', async () => {
    // Leakage off and on: the room checks still answer beside the closed discounts, and back.
    const checksOnly = await run(
      onlyAllowed('room_discrepancy.resolve'),
      'discounts_and_voids',
      leakage,
      k.vi.id,
    )
    expect(checksOnly.isError).toBeUndefined()
    expect(errorOf(checksOnly.output)).toBeDefined()
    expect(
      (checksOnly.output as { roomChecks: { hotels: unknown[] } }).roomChecks.hotels,
    ).toHaveLength(1)
    // No sleepers or skippers found: no Leakage button for them either.
    expect(checksOnly.links).toEqual([])
    // Housekeeping off closes maintenance and the power log together: the call fails.
    const off = { ...owner, features: owner.features.filter((f) => f !== 'housekeeping') }
    const closed = await run(off, 'maintenance_jobs', period, k.vi.id)
    expect(closed.isError).toBe(true)
    expect(closed.output).toEqual({ error: expect.stringMatching(/in Vento\.$/) })
  })

  it('answers money and staff part by part: one part open, the others named as closed', async () => {
    const money = await run(onlyAllowed('payment.match'), 'money_and_audit', period, k.vi.id)
    const m = money.output as {
      hotels: { moneyIn: unknown; nightAudit: unknown; paymentsNotMatched: unknown }[]
      supplierBills: unknown
    }
    expect(m.hotels[0]?.moneyIn).toBe("You don't have access to money in.")
    expect(m.hotels[0]?.nightAudit).toBe("You don't have access to night audit.")
    expect(m.hotels[0]?.paymentsNotMatched).toEqual(expect.objectContaining({ payments: 0 }))
    expect(m.supplierBills).toBe("You don't have access to supplier bills.")
    expect((money.output as { tax: unknown }).tax).toEqual({
      error: "You don't have access to tax.",
    })
    expect(money.links.map((l) => l.to)).toEqual(['/cash/matching'])

    const staff = await run(onlyAllowed('leave.approve'), 'staff_today', { hotel: '' }, k.vi.id)
    const p = staff.output as {
      hotels: { roster: unknown; leave: unknown }[]
      lastPayroll: unknown
    }
    expect(p.hotels[0]?.roster).toBe("You don't have access to rosters.")
    expect(p.hotels[0]?.leave).toEqual(expect.objectContaining({ staffOnLeave: 0, names: [] }))
    expect(p.lastPayroll).toBe("You don't have access to payroll.")
  })

  it("reads only the asker's own approvals, without the guest or the comment", async () => {
    const waiting = (output: unknown) =>
      (output as { waitingForYourApproval: unknown }).waitingForYourApproval
    const mine = await run(gm, 'daily_exceptions', today, null)
    expect(waiting(mine.output)).toMatchObject({
      waitingForYou: 1,
      byKind: [{ kind: expect.any(String), count: 1 }],
      oldestFirst: [expect.objectContaining({ askedBy: 'Chiamaka Eze' })],
    })
    expect(JSON.stringify(mine.output)).not.toContain(GUEST)
    expect(mine.links.map((l) => l.to)).toContain('/approvals')
    const owners = await run(owner, 'daily_exceptions', today, null)
    expect(waiting(owners.output)).toMatchObject({ waitingForYou: 0, oldestFirst: [] })
    // Nothing waiting: no Approvals button beside the exceptions.
    expect(owners.links.map((l) => l.to)).not.toContain('/approvals')
  })

  it('offers no page for an added part with nothing to show', async () => {
    // No power logged at Victoria Island: a maintenance answer has no Power log button.
    const jobs = await run(owner, 'maintenance_jobs', period, k.vi.id)
    expect((jobs.output as { power: { hotels: unknown[] } }).power.hotels).toEqual([
      { hotel: 'Kora Victoria Island', daysLogged: 0 },
    ])
    expect(jobs.links.map((l) => l.to)).not.toContain('/maintenance/power')
  })

  it('gives a blind counter the items below reorder level without the quantity on hand', async () => {
    const own = await run(owner, 'stores_and_orders', { hotel: '' }, k.vi.id)
    type Stores = { hotels: { belowReorder: { item: string; onHand: string | null }[] }[] }
    expect((own.output as Stores).hotels[0]?.belowReorder).toEqual([
      expect.objectContaining({ item: 'Tilapia (whole)', onHand: '5.000' }),
    ])
    const blind = await run(counter, 'stores_and_orders', { hotel: '' }, k.vi.id)
    expect((blind.output as Stores).hotels[0]?.belowReorder).toEqual([
      expect.objectContaining({ item: 'Tilapia (whole)', onHand: null }),
    ])
    expect(JSON.stringify(blind.output)).not.toContain('5.000')
  })

  it('shows restaurant and bar sales only to those who read the Revenue report', () => {
    const roles = MEMBER_ROLES.filter((role) =>
      POS_SALES_READERS.some((p) => defaultRule(role, p).allowed),
    )
    expect(roles).toEqual(['owner', 'group_admin', 'general_manager', 'finance'])
  })

  it('links All hotels to the hotels that have the items, not the first hotel', async () => {
    const { links } = await run(owner, 'today_at_hotel', { hotel: 'All hotels' }, null)
    expect(links.map((l) => l.label)).toContain(
      'Open Housekeeping, out of order, Kora Victoria Island',
    )
    expect(links.map((l) => l.label)).not.toContain(
      'Open Housekeeping, out of order, Kora Ikeja GRA',
    )
    const stores = await run(owner, 'stores_and_orders', { hotel: 'All hotels' }, null)
    expect(stores.links.map((l) => l.propertyId)).toEqual([k.vi.id])
  })

  it('keeps a GM limited to Victoria Island out of Ikeja GRA in the room checks and power log', async () => {
    const parts = [
      { name: 'discounts_and_voids', part: 'roomChecks', input: leakage },
      { name: 'maintenance_jobs', part: 'power', input: period },
    ]
    for (const tool of parts) {
      const ikeja = await run(gm, tool.name, { ...tool.input, hotel: 'Kora Ikeja GRA' }, null)
      expect(ikeja.isError, tool.part).toBe(true)
      const all = await run(gm, tool.name, { ...tool.input, hotel: 'All hotels' }, null)
      const hotels = (partOf(all.output, tool) as { hotels: { hotel: string }[] }).hotels
      expect(
        hotels.map((h) => h.hotel),
        tool.part,
      ).toEqual(['Kora Victoria Island'])
    }
    // Companies run on the GM's hotels; tax returns are per company, and Tunde sees one hotel of it.
    const companies = await run(
      gm,
      'companies_and_agents',
      { ...period, hotel: 'All hotels' },
      null,
    )
    expect(companies.isError).toBeUndefined()
    expect(companies.links.every((l) => l.propertyId === null)).toBe(true)
    const money = await run(gm, 'money_and_audit', { ...period, hotel: 'All hotels' }, null)
    expect(errorOf(partOf(money.output, { part: 'tax' }))).toBe("You don't have access to tax.")
    // Finance limited to Victoria Island reads tax, but the company's return covers Ikeja too.
    const kunle = await person(t, k.orgId, 'Kunle Ade', 'finance')
    await limitTo(t, k.owner, kunle, [k.vi.id])
    const finance = await signIn(kunle.userId, 'Kunle Ade')
    const theirs = await run(finance, 'money_and_audit', { ...period, hotel: 'All hotels' }, null)
    expect(errorOf(partOf(theirs.output, { part: 'tax' }))).toMatch(/^Tax returns are per company/)
    // The owner sees the whole company's return, said to cover every hotel in it.
    const owners = await run(owner, 'money_and_audit', period, k.vi.id)
    expect(partOf(owners.output, { part: 'tax' })).toMatchObject({
      covers: expect.stringMatching(/whole company/),
      companies: [expect.objectContaining({ returns: expect.any(Array) })],
    })
  })

  it('gives companies room nights to the front desk, and the naira only to figure readers', async () => {
    // Sarah's stay booked for a company, with one room night of ₦150,000 before taxes posted.
    const account = await addAccount(t, k.orgId, { name: 'Lumen Events Ltd' })
    await t.db
      .update(reservations)
      .set({ corporateAccountId: account.id })
      .where(eq(reservations.id, reservationId))
    const [stay] = await t.db.select().from(stays).where(eq(stays.reservationId, reservationId))
    if (!stay) throw new Error('no stay')
    const [folio] = await t.db
      .insert(folios)
      .values({
        organizationId: k.orgId,
        propertyId: k.vi.id,
        reservationId,
        stayId: stay.id,
        letter: 'A',
        number: 'VI-TEST-A',
      })
      .returning()
    if (!folio) throw new Error('no folio')
    await t.db.insert(folioPostings).values({
      organizationId: k.orgId,
      propertyId: k.vi.id,
      folioId: folio.id,
      kind: 'charge',
      chargeCode: 'room_night',
      department: 'rooms',
      gross: '180000.00',
      net: '150000.00',
      businessDate: DAY,
      serviceDate: DAY,
      source: 'room_night',
      byMemberId: k.gm.memberId,
      byName: 'Tunde Bello',
    })
    const month = { ...period, period: 'dates', from: '2026-11-01', to: '2026-11-30' }
    type Top = { companies: { top: Record<string, unknown>[] }; roomRevenue?: string }
    const own = await run(owner, 'companies_and_agents', month, k.vi.id)
    expect((own.output as Top).companies.top).toEqual([
      {
        name: 'Lumen Events Ltd',
        roomNights: 1,
        bookings: 1,
        roomRevenueBeforeTaxes: '₦150,000.00',
      },
    ])
    const desk = await signIn(k.frontDesk.userId, 'Chiamaka Eze')
    const theirs = await run(desk, 'companies_and_agents', month, k.vi.id)
    const top = theirs.output as Top
    expect(top.companies.top).toEqual([{ name: 'Lumen Events Ltd', roomNights: 1, bookings: 1 }])
    expect(top.roomRevenue).toMatch(/^Not shown/)
    expect(JSON.stringify(theirs.output)).not.toContain('₦')
    // What companies owe is the city ledger's, closed to the front desk beside the nights.
    expect(errorOf((theirs.output as { owedOnCityLedger: unknown }).owedOnCityLedger)).toBeDefined()
    // A GM limited to Victoria Island asking about Ikeja gets nothing.
    const ikeja = await run(gm, 'companies_and_agents', { ...month, hotel: 'Kora Ikeja GRA' }, null)
    expect(ikeja.isError).toBe(true)
  })

  it('keeps a GM limited to Victoria Island out of Ikeja GRA', async () => {
    for (const tool of [
      { name: 'today_at_hotel', part: 'housekeeping' },
      { name: 'rooms_and_prices' },
    ]) {
      const ikeja = await run(gm, tool.name, { hotel: 'Kora Ikeja GRA' }, null)
      expect(ikeja.isError, tool.name).toBe(true)
      const all = await run(gm, tool.name, { hotel: 'All hotels' }, null)
      const hotels = (partOf(all.output, tool) as { hotels: { hotel: string }[] }).hotels
      expect(hotels.map((h) => h.hotel)).toEqual(['Kora Victoria Island'])
    }
  })

  it('answers the demo questions on rooms out of order and low stock from the real tools', async () => {
    const { live, notLive } = await hotelsInView(t.db, owner, null)
    const visible = [...live, ...notLive]
    const handler = toolHandler(
      {
        db: t.db,
        access: owner,
        visible,
        inView: visible.find((h) => h.id === k.vi.id) ?? null,
        today: DAY,
      },
      { used: [], links: [] },
    )
    const model = new MockAskVentoModel()
    const ask = (question: string) =>
      model.answer({ instructions: '', context: '', history: [], question, tools: [] }, handler, {
        signal: new AbortController().signal,
        maxRounds: 8,
      })
    const rooms = await ask('Which rooms are out of order?')
    expect(rooms).toMatchObject({ kind: 'text', suggestions: [] })
    expect(rooms.kind === 'text' && rooms.text).toContain(
      'Kora Victoria Island: 12 out of order (room 101, plumbing since 2026-11-20',
    )
    const stock = await ask('Any stock running low?')
    expect(stock.kind === 'text' && stock.text).toBe(
      'Kora Victoria Island: 1 item is below the reorder level (Tilapia (whole) in Kitchen store).',
    )
  })

  it('lists the 10 rooms out of order longest first and says 2 more', async () => {
    const { output } = await run(owner, 'today_at_hotel', { hotel: 'Kora Victoria Island' }, null)
    const [vi] = (
      partOf(output, { part: 'housekeeping' }) as {
        hotels: {
          outOfOrder: number
          outOfOrderRooms: { since: string }[]
          moreOutOfOrder: number
        }[]
      }
    ).hotels
    expect(vi?.outOfOrder).toBe(12)
    expect(vi?.outOfOrderRooms).toHaveLength(10)
    expect(vi?.moreOutOfOrder).toBe(2)
    expect(vi?.outOfOrderRooms[0]?.since).toBe('2026-11-20')
  })
})
