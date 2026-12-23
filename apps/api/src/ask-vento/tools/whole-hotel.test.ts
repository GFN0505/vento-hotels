// Ask Vento's whole-hotel tools (docs/specs/stage-6-ask-vento-whole-hotel.md) against the test
// database: Kora Victoria Island with rooms and rates from the reservation fixtures, a stay booked
// for Sarah Collins and twelve rooms out of order (one with her name typed in the note). Each tool
// is closed when its module is off and when the person lacks its read permission; a GM limited to
// Victoria Island never reads Ikeja; no tool's output carries a guest's name or typed words; lists
// stop at 10 and say how many more.
import { ASK_VENTO_PAGES, type Feature, newId } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hotelsInView } from '../../analytics/view.ts'
import { roomOutOfOrder, rooms } from '../../db/schema/rooms.ts'
import { switchFeature } from '../../features/switches.ts'
import { MockAskVentoModel } from '../../integrations/ask-vento/mock.ts'
import { book, DAY, type KoraBooking, koraBooking } from '../../reservations/testing.ts'
import { type Access, loadAccess } from '../../tenancy/access.ts'
import { createTestApp } from '../../test/harness.ts'
import { type ToolState, toolHandler } from '../tools.ts'

const url = process.env.TEST_DATABASE_URL
const GUEST = 'Collins'

// Every new tool, its module, and the input it is asked with.
const period = { hotel: '', period: 'this_month', from: '', to: '' }
const today = { hotel: '', period: 'today', from: '', to: '' }
const TOOLS: { name: string; features: Feature[]; input: Record<string, unknown> }[] = [
  { name: 'reservations_summary', features: ['front_desk'], input: period },
  { name: 'rooms_and_prices', features: ['front_desk'], input: { hotel: '' } },
  { name: 'housekeeping_now', features: ['housekeeping'], input: { hotel: '' } },
  { name: 'maintenance_jobs', features: ['housekeeping'], input: period },
  { name: 'restaurant_and_bar', features: ['restaurant_pos'], input: period },
  { name: 'stores_and_orders', features: ['inventory'], input: { hotel: '' } },
  { name: 'money_and_audit', features: ['front_desk', 'finance'], input: period },
  { name: 'staff_today', features: ['hr_payroll'], input: { hotel: '' } },
  { name: 'daily_exceptions', features: ['front_desk'], input: today },
]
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

  beforeAll(async () => {
    k = await koraBooking(t)
    for (const feature of FEATURES) {
      await switchFeature(t.db, k.orgId, { feature, to: 'on', reason: 'Tests' })
    }
    const made = await book(t, k.owner.cookie, k.vi.id, [
      { roomTypeId: k.types.dlk.id, ratePlanId: k.bar.id, arrival: DAY, departure: '2026-11-27' },
    ])
    if (made.status !== 200) throw new Error('booking failed')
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
  })

  it('answers every tool for the owner, with links to known pages and no guest name or note', async () => {
    for (const tool of [...TOOLS, { name: 'approvals_waiting', input: { hotel: '' } }]) {
      const result = await run(owner, tool.name, tool.input, k.vi.id)
      expect(errorOf(result.output), tool.name).toBeUndefined()
      const words = JSON.stringify(result.output)
      if (process.env.SHOW) console.log(tool.name, words.slice(0, 700))
      expect(words, tool.name).not.toContain(GUEST)
      expect(words, tool.name).not.toContain('flooded')
      for (const link of result.links) {
        expect(ASK_VENTO_PAGES as readonly string[]).toContain(link.to)
      }
    }
  })

  it('closes each tool when its module is off, and without its read permission', async () => {
    const none = Object.fromEntries(
      Object.entries(owner.rules).map(([key, rule]) => [key, { ...rule, allowed: false }]),
    ) as Access['rules']
    for (const tool of TOOLS) {
      const off = { ...owner, features: owner.features.filter((f) => !tool.features.includes(f)) }
      const closed = await run(off, tool.name, tool.input, k.vi.id)
      expect(closed.isError, tool.name).toBe(true)
      expect(errorOf(closed.output), tool.name).toMatch(/^You don't have .+ in Vento\.$/)
      const barred = await run({ ...owner, rules: none }, tool.name, tool.input, k.vi.id)
      expect(barred.isError, tool.name).toBe(true)
      expect(errorOf(barred.output), tool.name).toMatch(/^You don't have access to /)
    }
  })

  it('keeps a GM limited to Victoria Island out of Ikeja GRA', async () => {
    for (const name of ['housekeeping_now', 'rooms_and_prices']) {
      const ikeja = await run(gm, name, { hotel: 'Kora Ikeja GRA' }, null)
      expect(ikeja.isError, name).toBe(true)
      const all = await run(gm, name, { hotel: 'All hotels' }, null)
      const hotels = (all.output as { hotels: { hotel: string }[] }).hotels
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
      'Nothing is below its reorder level at Kora Victoria Island.',
    )
  })

  it('lists the 10 rooms out of order longest first and says 2 more', async () => {
    const { output } = await run(owner, 'housekeeping_now', { hotel: 'Kora Victoria Island' }, null)
    const [vi] = (
      output as {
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
