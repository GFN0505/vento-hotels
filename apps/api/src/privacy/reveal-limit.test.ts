// The Show limit in Postgres (privacy gaps): 120 reveals per member per clock hour, counted across
// every Show, refused at the limit with TOO_MANY_REQUESTS, kept through a fresh API (a restart or a
// second instance), per member and per group, and fresh again the next hour.
import { newId } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { revealCounts } from '../db/schema/governance.ts'
import { type Kora, koraGroup } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { hourOf, REVEALS_PER_HOUR, TOO_MANY_REVEALS, takeReveal } from './reveal-limit.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('the Show limit', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 4 })
  afterAll(() => t.close())
  let k: Kora

  // Uses up a member's reveals for this hour and the next, so the test can't straddle the hour.
  async function useUp(memberId: string) {
    const now = new Date()
    for (const at of [now, new Date(now.getTime() + 3600 * 1000)]) {
      await t.db
        .insert(revealCounts)
        .values({ organizationId: k.orgId, memberId, windowStart: hourOf(at), used: 120 })
        .onConflictDoUpdate({
          target: [revealCounts.organizationId, revealCounts.memberId, revealCounts.windowStart],
          set: { used: 120 },
        })
    }
  }
  const guestContact = (app: typeof t, cookie: string) =>
    app.rpc<{ message: string }>(cookie, 'reservations/guestContact', { id: newId() })

  beforeAll(async () => {
    k = await koraGroup(t)
  })

  it(`allows ${REVEALS_PER_HOUR} reveals an hour and refuses the next`, async () => {
    const member = { organizationId: k.orgId, memberId: newId() }
    const at = new Date('2026-11-25T09:15:00Z')
    for (let i = 0; i < REVEALS_PER_HOUR; i++) await takeReveal(t.db, member, at)
    await expect(takeReveal(t.db, member, at)).rejects.toMatchObject({
      code: 'TOO_MANY_REQUESTS',
      message: TOO_MANY_REVEALS,
    })
    // The next clock hour starts again; another member was never held back.
    await expect(
      takeReveal(t.db, member, new Date('2026-11-25T10:00:00Z')),
    ).resolves.toBeUndefined()
    await expect(
      takeReveal(t.db, { organizationId: k.orgId, memberId: newId() }, at),
    ).resolves.toBeUndefined()
  })

  it('counts two reveals at the same moment one after the other', async () => {
    const member = { organizationId: k.orgId, memberId: newId() }
    const at = new Date('2026-11-25T11:30:00Z')
    await Promise.all(Array.from({ length: 10 }, () => takeReveal(t.db, member, at)))
    const [row] = await t.db
      .select({ used: revealCounts.used })
      .from(revealCounts)
      .where(
        and(eq(revealCounts.memberId, member.memberId), eq(revealCounts.organizationId, k.orgId)),
      )
    expect(row?.used).toBe(10)
  })

  it('refuses Show over HTTP at the limit, and still after a fresh API starts', async () => {
    // Under the limit the call goes through to the reveal (here refused for other reasons).
    expect((await guestContact(t, k.gm.cookie)).status).not.toBe(429)
    await useUp(k.gm.memberId)
    const refused = await guestContact(t, k.gm.cookie)
    expect(refused.status).toBe(429)
    expect(refused.data.message).toBe(TOO_MANY_REVEALS)
    // A restart or a second instance: nothing kept in memory.
    const fresh = createTestApp(url ?? '', { max: 2 })
    try {
      expect((await guestContact(fresh, k.gm.cookie)).status).toBe(429)
      // The owner of the same group still has their own allowance.
      expect((await guestContact(fresh, k.owner.cookie)).status).not.toBe(429)
    } finally {
      await fresh.close()
    }
  })

  it('applies one allowance to every kind of Show', async () => {
    await useUp(k.hotelAdmin.memberId)
    for (const [path, input] of [
      ['guests/contact', { id: newId() }],
      ['travelAgents/contact', { agentId: newId() }],
      ['employees/reveal', { employeeId: newId(), which: 'phone' }],
      ['suppliers/reveal', { supplierId: newId(), which: 'phone' }],
      ['corporate/contact', { accountId: newId() }],
    ] as const) {
      expect((await t.rpc(k.hotelAdmin.cookie, path, input)).status).toBe(429)
    }
  })
})
