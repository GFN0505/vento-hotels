// A revoked device's queue (going-live step 10; room-attendant-shift.md "Device revoked mid-shift"):
// commands the desk queued while offline are replayed after a manager revoked the device. The
// server ends the PIN session at the next contact, so every command is refused and nothing is
// applied, even a replay of one that already went through. Kora Victoria Island, FD-VI-01.
import { newId } from '@vento/shared'
import { eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor, PINS } from '../approvals/testing.ts'
import { pinSession } from '../city-ledger/testing.ts'
import { sessions } from '../db/schema/auth.ts'
import { folioPostings } from '../db/schema/folios.ts'
import { charge, inHouse, type KoraFolios, koraFolios } from '../folios/testing.ts'
import { rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import type { Person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('a revoked device’s queued commands', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraFolios
  let desk: Person
  let stayId: string
  const sent = newId()
  const queued = [newId(), newId()]

  const post = (id: string, who: Person = desk) =>
    charge(t, who, stayId, { id, idempotencyKey: id, chargeCode: 'minibar', unitGross: '6500' })
  const postingsOf = (ids: string[]) =>
    t.db.select({ id: folioPostings.id }).from(folioPostings).where(inArray(folioPostings.id, ids))

  beforeAll(async () => {
    k = await koraFolios(t)
    const guest = await inHouse(t, k, DAY, 0, 2)
    stayId = guest.stay.id
    desk = await pinSession(t, k, k.frontDesk, PINS.chiamaka)
  }, 120_000)

  it('applies a command from the registered device while it is live', async () => {
    const live = await post(sent)
    expect(live.status).toBe(200)
    expect(await postingsOf([sent])).toHaveLength(1)
  })

  it('rejects every queued command after the device is revoked, and applies none of them', async () => {
    const revoked = await rpc(t, k.owner.cookie, 'devices/revoke', {
      id: k.device.id,
      reason: 'Tablet stolen from the bar',
    })
    expect(revoked.status).toBe(200)
    for (const id of queued) {
      const replayed = await post(id)
      expect(replayed.status).toBe(401)
      expect(replayed.data).toMatchObject({ code: 'UNAUTHORIZED', message: 'Sign in to continue' })
    }
    expect(await postingsOf(queued)).toEqual([])
    expect(await auditFor(t, k.orgId, 'posting.charged', queued[0])).toEqual([])
  })

  it('rejects a replay of a command that was already applied, never answering it as a duplicate', async () => {
    const replay = await post(sent)
    expect(replay.status).toBe(401)
    expect(await postingsOf([sent])).toHaveLength(1)
  })

  it('has ended the device’s sessions and keeps the revoke in the audit trail with its reason', async () => {
    expect(await t.db.select().from(sessions).where(eq(sessions.deviceId, k.device.id))).toEqual([])
    const [event] = await auditFor(t, k.orgId, 'device.revoked', k.device.id)
    expect(event).toMatchObject({
      actorName: 'Adaeze Okafor',
      reason: 'Tablet stolen from the bar',
      before: { name: 'FD-VI-01' },
    })
  })

  it('refuses a fresh PIN sign-in on the revoked device, so the queue can’t be replayed under a new session', async () => {
    const signIn = await t.call('/api/auth/device/pin-sign-in', {
      cookie: k.deviceCookie,
      body: { memberId: k.frontDesk.memberId, pin: PINS.chiamaka },
    })
    expect(await signIn.json()).toMatchObject({ code: 'DEVICE_REVOKED' })
    expect(await postingsOf(queued)).toEqual([])
  })
})
