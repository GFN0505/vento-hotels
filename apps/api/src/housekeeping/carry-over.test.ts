// Round 2 (D49): reading Inspections puts every clean, not inspected room without this shift's
// assignment on the list, once, with no credits, audited as room.inspection_queued.
import type { Inspections } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { assignments } from '../db/schema/housekeeping.ts'
import { rooms } from '../db/schema/rooms.ts'
import { switchFeature } from '../features/switches.ts'
import { type KoraFolios, koraFolios } from '../folios/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('carrying clean rooms onto Inspections', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraFolios
  let grace: Person
  const room = (index: number) => {
    const found = k.dlk[index]
    if (!found) throw new Error(`no room ${index}`)
    return found
  }
  // Clean, marked by the GM outside the board: no assignment this shift.
  const markedClean = (roomId: string) =>
    t.db
      .update(rooms)
      .set({
        housekeepingStatus: 'clean',
        housekeepingStatusAt: new Date(),
        housekeepingStatusByMemberId: k.gm.memberId,
        housekeepingStatusByName: 'Tunde Bello',
      })
      .where(eq(rooms.id, roomId))
  const read = (propertyId: string, who: Person = grace) =>
    t.rpc<Inspections>(who.cookie, 'housekeeping/inspections', { propertyId })
  const rowsFor = (roomId: string) =>
    t.db
      .select({ id: assignments.id, credits: assignments.credits, status: assignments.status })
      .from(assignments)
      .where(eq(assignments.roomId, roomId))

  beforeAll(async () => {
    k = await koraFolios(t)
    await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'on', reason: 'Carry' })
    grace = await person(t, k.orgId, 'Grace Akpan', 'housekeeping_supervisor')
    await limitTo(t, k.owner, grace, [k.vi.id])
  }, 180_000)

  it('carries a room once with no credits, even for two reads at once', async () => {
    const target = room(0)
    await markedClean(target.id)
    const both = await Promise.all([read(k.vi.id), read(k.vi.id)])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    expect(await rowsFor(target.id)).toEqual([
      expect.objectContaining({ credits: '0.0', status: 'done' }),
    ])
    const queued = await auditFor(t, k.orgId, 'room.inspection_queued', target.id)
    expect(queued).toHaveLength(1)
    expect(queued[0]?.after).toMatchObject({
      cleanedByMemberId: k.gm.memberId,
      queuedOn: 'inspections_read',
    })
    // Not a clean: cleaning counts by person and date stay real cleans.
    expect(await auditFor(t, k.orgId, 'room.cleaning_done', target.id)).toHaveLength(0)
  })

  it("doesn't carry a room again on later reads", async () => {
    const target = room(1)
    await markedClean(target.id)
    await read(k.vi.id)
    await read(k.vi.id)
    expect(await rowsFor(target.id)).toHaveLength(1)
    expect(await auditFor(t, k.orgId, 'room.inspection_queued', target.id)).toHaveLength(1)
  })

  it("leaves a hotel's rooms alone when another hotel's Inspections is read", async () => {
    const target = room(2)
    await markedClean(target.id)
    expect((await read(k.ikeja.id, k.owner)).status).toBe(200)
    expect(await rowsFor(target.id)).toHaveLength(0)
  })

  it('writes nothing with housekeeping switched off', async () => {
    const target = room(3)
    await markedClean(target.id)
    await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'off', reason: 'Carry' })
    try {
      expect((await read(k.vi.id)).status).not.toBe(200)
      expect(await rowsFor(target.id)).toHaveLength(0)
      expect(await auditFor(t, k.orgId, 'room.inspection_queued', target.id)).toHaveLength(0)
    } finally {
      await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'on', reason: 'Carry' })
    }
  })
})
