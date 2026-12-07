// The GM's Home gains open room discrepancies and urgent work orders (spec:
// docs/specs/stage-2-housekeeping-homes.md), against the test database: counted as Leakage and the
// maintenance board count them, null for people who can't read them, and only at hotels within
// access, never another group's.
import type { HomeHotel, OpenDiscrepancies, WorkOrderBoard } from '@vento/shared'
import { newId } from '@vento/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { roomChecks, roomDiscrepancies } from '../db/schema/room-checks.ts'
import { switchFeature } from '../features/switches.ts'
import { type KoraFolios, koraFolios } from '../folios/testing.ts'
import { rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)("the GM's discrepancies and urgent work orders", () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraFolios
  let ikejaGm: Person
  const hotel = (who: Person, propertyId = k.vi.id) =>
    rpc<HomeHotel>(t, who.cookie, 'home/hotel', { propertyId })
  const room = (index: number) => {
    const found = k.dlk[index]
    if (!found) throw new Error(`no room ${index}`)
    return found
  }
  const report = (who: Person, patch: Record<string, unknown>) =>
    rpc(t, who.cookie, 'workOrders/report', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      area: 'room',
      roomId: room(0).id,
      category: 'ac',
      title: 'Not cooling',
      occurredAt: new Date().toISOString(),
      ...patch,
    })

  beforeAll(async () => {
    k = await koraFolios(t)
    await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'on', reason: 'Home tests' })
    const blessing = await person(t, k.orgId, 'Blessing Udo', 'room_attendant')
    await limitTo(t, k.owner, blessing, [k.vi.id])
    ikejaGm = await person(t, k.orgId, 'Bola Ojo', 'general_manager')
    await limitTo(t, k.owner, ikejaGm, [k.ikeja.id])
    // One urgent work order and one ordinary.
    const urgent = await report(blessing, { urgent: true })
    if (urgent.status !== 200) throw new Error(`report failed: ${JSON.stringify(urgent.data)}`)
    await report(blessing, { roomId: room(1).id, category: 'plumbing', title: 'Tap drips' })
    // Two open skippers in room 3 from two checks (10:00 and 16:00): Leakage lists both.
    for (const slot of ['10:00', '16:00']) {
      const [check] = await t.db
        .insert(roomChecks)
        .values({
          organizationId: k.orgId,
          propertyId: k.vi.id,
          floor: 1,
          checkDate: DAY,
          slot,
          checkedAt: new Date(),
          businessDate: DAY,
          byMemberId: blessing.memberId,
          byName: 'Blessing Udo',
          idempotencyKey: newId(),
          marks: [],
          roomCount: 1,
          differences: 1,
        })
        .returning({ id: roomChecks.id })
      if (!check) throw new Error('no check')
      await t.db.insert(roomDiscrepancies).values({
        organizationId: k.orgId,
        propertyId: k.vi.id,
        roomCheckId: check.id,
        roomId: room(3).id,
        kind: 'skipper',
        roomNumber: room(3).number,
        roomTypeName: 'Deluxe King',
        slot,
        checkedAt: new Date(),
        checkedByMemberId: blessing.memberId,
        checkedByName: 'Blessing Udo',
        businessDate: DAY,
      })
    }
  }, 180_000)

  it('counts them as Leakage and the maintenance board do, every discrepancy on one room too', async () => {
    const gm = await hotel(k.gm)
    expect(gm.status).toBe(200)
    expect(gm.data.discrepanciesOpen).toBe(2)
    expect(gm.data.urgentWorkOrders).toBe(1)
    const board = await rpc<WorkOrderBoard>(t, k.gm.cookie, 'workOrders/board', {
      propertyId: k.vi.id,
    })
    expect(board.data.counts.urgent).toBe(1)
    const leakage = await rpc<OpenDiscrepancies>(t, k.gm.cookie, 'roomChecks/discrepancies', {
      propertyId: k.vi.id,
    })
    expect(leakage.data.items).toHaveLength(2)
  })

  it("leaves out what a role can't read: front desk sees neither", async () => {
    const desk = (await hotel(k.frontDesk)).data
    expect(desk.discrepanciesOpen).toBeNull()
    expect(desk.urgentWorkOrders).toBeNull()
  })

  it("counts only the hotel's own, and refuses hotels outside access and other groups", async () => {
    const ikeja = await hotel(ikejaGm, k.ikeja.id)
    expect(ikeja.status).toBe(200)
    expect(ikeja.data.discrepanciesOpen).toBe(0)
    expect(ikeja.data.urgentWorkOrders).toBe(0)
    expect((await hotel(ikejaGm)).status).toBe(404)
    expect((await hotel(k.owner, newId())).status).toBe(404)
    expect([403, 404]).toContain((await hotel(k.other)).status)
  })

  it('leaves both out while the housekeeping module is off', async () => {
    await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'off', reason: 'Home tests' })
    const gm = (await hotel(k.gm)).data
    expect(gm.discrepanciesOpen).toBeNull()
    expect(gm.urgentWorkOrders).toBeNull()
    await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'on', reason: 'Home tests' })
  })
})
