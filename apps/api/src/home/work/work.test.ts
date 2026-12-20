// home.work (spec: docs/specs/stage-5-role-homes-polish.md): every role's Home in one read. Each part
// counts what the list behind it shows, only at hotels within access, never another group's, and is
// null when the module is switched off or the person can't open that list.
import type { FrontDeskList, HomePart, HomeWork, PosCheck, PosMenu } from '@vento/shared'
import { newId } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { switchFeature } from '../../features/switches.ts'
import { inHouse, type KoraFolios, koraFolios, openShift } from '../../folios/testing.ts'
import { bookStay, rpc } from '../../reservations/change/testing.ts'
import { DAY } from '../../reservations/testing.ts'
import { seedPos } from '../../seed/pos.ts'
import { loadAccess } from '../../tenancy/access.ts'
import { limitTo, type Person, person } from '../../tenancy/testing.ts'
import { createTestApp } from '../../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)("Home's work for every role", () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraFolios
  let ikejaGm: Person
  let waiter: Person
  let storekeeper: Person
  let hr: Person
  let fnb: Person
  const work = (who: Person, parts: HomePart[], propertyId: string | null = k.vi.id) =>
    rpc<HomeWork>(t, who.cookie, 'home/work', { propertyId, parts })

  beforeAll(async () => {
    k = await koraFolios(t)
    for (const feature of ['restaurant_pos', 'hr_payroll', 'inventory', 'finance'] as const) {
      await switchFeature(t.db, k.orgId, { feature, to: 'on', reason: 'Home tests' })
    }
    ikejaGm = await person(t, k.orgId, 'Bola Ojo', 'general_manager')
    await limitTo(t, k.owner, ikejaGm, [k.ikeja.id])
    waiter = await person(t, k.orgId, 'Emeka Nwosu', 'waiter')
    await limitTo(t, k.owner, waiter, [k.vi.id])
    storekeeper = await person(t, k.orgId, 'Musa Danladi', 'storekeeper')
    await limitTo(t, k.owner, storekeeper, [k.vi.id])
    hr = await person(t, k.orgId, 'Yetunde Ogunleye', 'hr')
    await limitTo(t, k.owner, hr, [k.vi.id, k.ikeja.id])
    fnb = await person(t, k.orgId, 'Femi Adeyemi', 'fnb_manager')
    await limitTo(t, k.owner, fnb, [k.vi.id])
    await inHouse(t, k, DAY, 0, 2)
    await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: DAY,
      departure: '2026-11-27',
    })
  }, 180_000)

  it("counts the front desk's day as the Arrivals list does", async () => {
    const res = await work(k.frontDesk, ['desk'])
    expect(res.status).toBe(200)
    const list = await rpc<FrontDeskList>(t, k.frontDesk.cookie, 'frontDesk/list', {
      propertyId: k.vi.id,
      tab: 'arrivals',
    })
    const c = list.data.counts
    expect(res.data.desk).toMatchObject({
      arrivals: { toCome: c.toCome, checkedIn: c.checkedInToday },
      departures: { due: c.departures, checkedOut: c.checkedOutToday },
      inHouse: { rooms: c.inHouse, guests: c.inHouseGuests },
      unassigned: c.unassigned,
      notReady: c.notReady,
      pastCheckOut: c.pastCheckOut,
      outOfOrder: list.data.tonight.outOfOrder,
    })
    // Counted over every stay, never a page of the list.
    const ready = list.data.items.filter(
      (row) =>
        row.status === 'confirmed' && (row.readiness === 'clean' || row.readiness === 'inspected'),
    ).length
    expect(res.data.desk?.roomsReady).toBe(ready)
    expect(res.data.desk?.tonight.left).toBeLessThanOrEqual(res.data.desk?.tonight.sellable ?? 0)
    expect(res.data.hotels.map((h) => h.id)).toEqual([k.vi.id])
    // Parts not asked for stay null.
    expect(res.data.pos).toBeNull()
  })

  it('drops the parts a role cannot open instead of refusing the page', async () => {
    const res = await work(waiter, ['myTables', 'finance', 'people', 'stores', 'bookings', 'setup'])
    expect(res.status).toBe(200)
    expect(res.data.myTables).toMatchObject({ open: 0, checks: [] })
    expect(res.data.finance).toBeNull()
    expect(res.data.people).toBeNull()
    expect(res.data.stores).toBeNull()
    expect(res.data.bookings).toBeNull()
    expect(res.data.setup).toBeNull()

    const stores = (await work(storekeeper, ['stores', 'people'])).data
    expect(stores.stores?.requisitions).toMatchObject({ toIssue: 0, toApprove: 0 })
    expect(stores.stores?.deliveries).toMatchObject({ due: 0, late: 0, short: 0 })
    expect(stores.people).toBeNull()
  })

  it('gives the cashier their shift and payments by count, never a drawer total', async () => {
    const before = (await work(k.frontDesk, ['cashier'])).data.cashier
    expect(before?.shift).toEqual({ state: 'none' })
    const shift = await openShift(t, k, k.frontDesk)
    const open = (await work(k.frontDesk, ['cashier'])).data.cashier
    expect(open?.shift).toMatchObject({ state: 'open', number: shift.number, drawerName: 'Desk 1' })
    expect(open?.payments).toEqual([])
    expect(JSON.stringify(open)).not.toMatch(/expected|float|amount/i)
  })

  it('gives revenue the bookings picture with rooms left per type tonight', async () => {
    const bookings = (await work(k.sade, ['bookings'])).data.bookings
    expect(bookings?.madeToday).toBeGreaterThanOrEqual(1)
    expect(bookings?.arrivalsToday).toBeGreaterThanOrEqual(1)
    expect(bookings?.roomsLeft.length).toBeGreaterThan(0)
    for (const type of bookings?.roomsLeft ?? []) {
      expect(type.left).toBeLessThanOrEqual(type.sellable)
    }
  })

  it('sums All hotels over the hotels within access only', async () => {
    const all = (await work(k.owner, ['desk', 'finance', 'people', 'setup'], null)).data
    expect(all.hotels.length).toBeGreaterThan(1)
    expect(all.setup?.hotelsNotLive).toBeGreaterThanOrEqual(0)
    const people = await work(hr, ['people'], null)
    expect(people.data.hotels).toHaveLength(2)
    // Someone working at both hotels is one person, not two.
    const vi = (await work(hr, ['people'], k.vi.id)).data.people?.staff ?? 0
    const ikeja = (await work(hr, ['people'], k.ikeja.id)).data.people?.staff ?? 0
    const both = await t.db.execute<{ n: number }>(sql`select count(distinct e.id)::int as n
      from employees e join employee_hotels h on h.employee_id = e.id
      where e.organization_id = ${k.orgId}::uuid and e.status = 'active' and e.archived_at is null
        and h.property_id in (${k.vi.id}::uuid, ${k.ikeja.id}::uuid)`)
    expect(people.data.people?.staff).toBe(both.rows[0]?.n)
    expect(people.data.people?.staff).toBeLessThanOrEqual(vi + ikeja)
    const limited = (await work(ikejaGm, ['desk'], null)).data
    expect(limited.hotels.map((h) => h.id)).toEqual([k.ikeja.id])
    // A hotel outside the member's access reads as not found.
    expect((await work(ikejaGm, ['desk'])).status).toBe(404)
    // A waiter's checks and a cashier's shift are one hotel's: none for All hotels.
    expect((await work(k.owner, ['myTables', 'cashier', 'hotel'], null)).data.myTables).toBeNull()
    expect((await work(k.owner, ['hotel'], null)).data.hotel).toBeNull()
  })

  it("never reads another group's hotel", async () => {
    const other = await t.signUp('Other Owner')
    await t.createOrganization(other.cookie, 'Another Group')
    const outsider = { ...other, memberId: '' }
    expect([403, 404]).toContain((await work(outsider, ['desk', 'pos'])).status)
    expect((await work(k.owner, ['desk'], newId())).status).toBe(404)
    // Their All hotels holds only their own (none here, so nothing to add up).
    const own = await work(outsider, ['desk'], null)
    expect(own.status).toBe(200)
    expect(own.data.hotels.map((h) => h.id)).not.toContain(k.vi.id)
  })

  it('names who voided only for people who read leakage or approve voids, never a waiter', async () => {
    const access = await loadAccess(
      t.db,
      k.orgId,
      { id: fnb.userId, name: 'Femi Adeyemi' },
      { allFeatures: true },
    )
    if (!access) throw new Error('no access')
    await t.db.transaction((tx) =>
      seedPos(tx, { organizationId: k.orgId, vi: k.vi.id, femi: access }),
    )
    const menu = (await rpc<PosMenu>(t, waiter.cookie, 'pos/menu', { propertyId: k.vi.id })).data
    const outlet = menu.outlets.find((o) => o.name === 'Calabash restaurant')
    const item = menu.items.find((row) => row.name === 'Chapman')
    if (!outlet || !item) throw new Error('no Calabash or Chapman')
    const command = () => ({
      propertyId: k.vi.id,
      idempotencyKey: newId(),
      occurredAt: new Date().toISOString(),
    })
    const checkId = newId()
    const opened = await rpc<PosCheck>(t, waiter.cookie, 'pos/check/open', {
      ...command(),
      id: checkId,
      outletId: outlet.id,
      tableId: outlet.tables[0]?.id,
      covers: 2,
    })
    expect(opened.status).toBe(200)
    const lineId = newId()
    await rpc(t, waiter.cookie, 'pos/check/addLines', {
      ...command(),
      checkId,
      lines: [{ id: lineId, itemId: item.id, seat: null, quantity: 1 }],
    })
    // A void on the line, as the voids report reads it.
    await t.db.execute(sql`update pos_check_lines set voided_at = now(), status = 'voided', void_reason = 'Wrong item',
      voided_by_member_id = ${waiter.memberId}::uuid where id = ${lineId}::uuid`)

    const manager = (await work(fnb, ['pos'])).data.pos
    expect(manager?.voids).toBe(1)
    expect(manager?.voidsBy).toEqual([{ name: 'Emeka Nwosu', voids: 1, comps: 0 }])
    const own = await work(waiter, ['pos'])
    expect(own.status).toBe(200)
    expect(own.data.pos).toMatchObject({ voids: 0, comps: 0, voidsBy: [] })
    expect(JSON.stringify(own.data.pos)).not.toContain('Emeka')
  })

  it('reads every part for the owner, who may open every list', async () => {
    const parts: HomePart[] = [
      'desk',
      'hotel',
      'pos',
      'stores',
      'finance',
      'people',
      'bookings',
      'setup',
    ]
    const res = await work(k.owner, parts)
    expect(res.status).toBe(200)
    for (const part of parts) expect(res.data[part]).not.toBeNull()
    expect(res.data.finance?.audits).toHaveLength(1)
    expect(res.data.hotel?.nightAudit).not.toBeNull()
  })

  it('leaves out a module switched off for the group', async () => {
    await switchFeature(t.db, k.orgId, { feature: 'inventory', to: 'off', reason: 'Test' })
    try {
      expect((await work(k.owner, ['stores'])).data.stores).toBeNull()
    } finally {
      await switchFeature(t.db, k.orgId, { feature: 'inventory', to: 'on', reason: 'Test' })
    }
    expect((await work(k.owner, ['stores'])).data.stores).not.toBeNull()
  })
})
