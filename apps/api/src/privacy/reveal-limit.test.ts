// The privacy counters in Postgres (privacy gaps), against the test database:
// - Show: 120 per member per clock hour and 60 per 10 minutes, refused with TOO_MANY_REQUESTS,
//   kept through a fresh API (a restart or a second instance), one allowance for every Show,
//   counted only after the permission check, and `privacy.reveal_limited` at most once an hour;
// - phone and email search: 30 an hour and 10 per 10 minutes per member, 150 an hour per group,
//   counted only for a phone (7+ digits) or a whole email, `guest.phone_search_limited` at most
//   once an hour, no values in either event.
import { newId } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { revealCounts } from '../db/schema/governance.ts'
import { switchFeature } from '../features/switches.ts'
import { type Kora, koraGroup } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { HOUR, TEN_MINUTES, windowOf } from './counter.ts'
import { REVEALS_PER_10_MINUTES, TOO_MANY_REVEALS, takeReveal } from './reveal-limit.ts'
import { TOO_MANY_SEARCHES, takeContactSearch } from './search-limit.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('privacy limits', { timeout: 180_000 }, () => {
  const t = createTestApp(url ?? '', { max: 4 })
  afterAll(() => t.close())
  let k: Kora

  const someone = () => ({
    organizationId: k.orgId,
    memberId: newId(),
    userId: newId(),
    userName: 'Test Person',
  })
  // `minutes` after 09:00 on 25 Nov 2026, so tests choose their windows.
  const at = (minutes: number) => new Date(Date.UTC(2026, 10, 25, 9, minutes))
  // Sets a member's count of `kind` for the current hour and 10 minutes (and the next, so a test
  // can't straddle a boundary).
  async function setUsed(memberId: string, prefix: string, used: number) {
    const now = Date.now()
    for (const [suffix, seconds] of [
      ['hour', HOUR],
      ['10m', TEN_MINUTES],
    ] as const) {
      for (const when of [now, now + seconds * 1000]) {
        await t.db
          .insert(revealCounts)
          .values({
            organizationId: k.orgId,
            memberId,
            kind: `${prefix}_${suffix}`,
            windowStart: windowOf(new Date(when), seconds),
            used,
          })
          .onConflictDoUpdate({
            target: [
              revealCounts.organizationId,
              revealCounts.memberId,
              revealCounts.kind,
              revealCounts.windowStart,
            ],
            set: { used },
          })
      }
    }
  }

  beforeAll(async () => {
    k = await koraGroup(t)
    for (const feature of ['front_desk', 'guests_sales', 'hr_payroll', 'finance']) {
      await switchFeature(t.db, k.orgId, { feature, to: 'on', reason: 'Privacy limit tests' })
    }
  })
  beforeEach(async () => {
    await t.db.delete(revealCounts).where(eq(revealCounts.organizationId, k.orgId))
  })

  describe('Show', () => {
    it('allows 60 reveals in 10 minutes, 120 in the hour, and refuses the next', async () => {
      const member = someone()
      for (let i = 0; i < REVEALS_PER_10_MINUTES; i++) await takeReveal(t.db, member, at(5))
      await expect(takeReveal(t.db, member, at(6))).rejects.toMatchObject({
        code: 'TOO_MANY_REQUESTS',
        message: TOO_MANY_REVEALS,
      })
      // The next 10 minutes allow more, up to the hour's 120 (the refused one counted).
      for (let i = 0; i < 59; i++) await takeReveal(t.db, member, at(15))
      await expect(takeReveal(t.db, member, at(25))).rejects.toMatchObject({
        code: 'TOO_MANY_REQUESTS',
      })
      // A new clock hour starts again; another member was never held back.
      await expect(takeReveal(t.db, member, at(60))).resolves.toBeUndefined()
      await expect(takeReveal(t.db, someone(), at(25))).resolves.toBeUndefined()
    })

    it('counts reveals at the same moment one after the other', async () => {
      const member = someone()
      await Promise.all(Array.from({ length: 10 }, () => takeReveal(t.db, member, at(30))))
      const [row] = await t.db
        .select({ used: revealCounts.used })
        .from(revealCounts)
        .where(
          and(eq(revealCounts.memberId, member.memberId), eq(revealCounts.kind, 'reveal_hour')),
        )
      expect(row?.used).toBe(10)
    })

    it('refuses Show at the limit, still after a fresh API starts, and records it once', async () => {
      await setUsed(k.owner.memberId, 'reveal', 120)
      const show = (app: typeof t) =>
        app.rpc<{ message: string }>(k.owner.cookie, 'reservations/guestContact', { id: newId() })
      const refused = await show(t)
      expect(refused.status).toBe(429)
      expect(refused.data.message).toBe(TOO_MANY_REVEALS)
      const fresh = createTestApp(url ?? '', { max: 2 })
      try {
        expect((await show(fresh)).status).toBe(429)
      } finally {
        await fresh.close()
      }
      const events = await auditFor(t, k.orgId, 'privacy.reveal_limited', k.owner.memberId)
      expect(events).toHaveLength(1)
      expect(events[0]?.actorMemberId).toBe(k.owner.memberId)
      expect(events[0]?.after).toEqual({ window: 'hour' })
    })

    it('applies one allowance to every kind of Show', async () => {
      await setUsed(k.owner.memberId, 'reveal', 120)
      for (const [path, input] of [
        ['guests/contact', { id: newId() }],
        ['travelAgents/contact', { agentId: newId() }],
        ['employees/reveal', { employeeId: newId(), which: 'phone' }],
        ['suppliers/reveal', { supplierId: newId(), which: 'phone' }],
        ['corporate/contact', { accountId: newId() }],
      ] as const) {
        expect((await t.rpc(k.owner.cookie, path, input)).status, path).toBe(429)
      }
    })

    it('counts nothing for a Show refused for lack of permission', async () => {
      // The GM can't show a supplier's account number: refused before anything is counted.
      await switchFeature(t.db, k.orgId, { feature: 'finance', to: 'on', reason: 'Test' })
      const refused = await t.rpc(k.gm.cookie, 'suppliers/reveal', {
        supplierId: newId(),
        which: 'account',
      })
      expect(refused.status).toBe(403)
      const rows = await t.db
        .select()
        .from(revealCounts)
        .where(eq(revealCounts.memberId, k.gm.memberId))
      expect(rows).toEqual([])
    })
  })

  describe('phone and email search', () => {
    const search = (q: string) => t.rpc<{ message: string }>(k.owner.cookie, 'guests/search', { q })

    it('refuses the 11th phone search in 10 minutes, while 31 name searches go through', async () => {
      for (let i = 0; i < 31; i++) expect((await search('Okafor')).status).toBe(200)
      for (let i = 0; i < 10; i++)
        expect((await search(`080345${String(i).padStart(5, '0')}`)).status).toBe(200)
      const refused = await search('0803 456 4567')
      expect(refused.status).toBe(429)
      expect(refused.data.message).toBe(TOO_MANY_SEARCHES)
      // Names still work for the member who was refused.
      expect((await search('Okafor')).status).toBe(200)
    })

    it('refuses the 31st phone search in an hour across 10-minute windows', async () => {
      const member = someone()
      for (let i = 0; i < 30; i++) await takeContactSearch(t.db, member, '4564567', at(i * 2))
      await expect(takeContactSearch(t.db, member, '4564567', at(59))).rejects.toMatchObject({
        code: 'TOO_MANY_REQUESTS',
      })
    })

    it('counts a whole email address but not under 7 digits or part of an email', async () => {
      const member = someone()
      for (let i = 0; i < 40; i++) {
        for (const q of ['564567', '0803', 's', '@example.com', 'ada.obi']) {
          await takeContactSearch(t.db, member, q, at(1))
        }
      }
      for (let i = 0; i < 10; i++) await takeContactSearch(t.db, member, 'Ada@Example.com', at(1))
      await expect(takeContactSearch(t.db, member, 'ada@example.com', at(1))).rejects.toMatchObject(
        { code: 'TOO_MANY_REQUESTS' },
      )
    })

    it('holds the group cap of 150 an hour across two members', async () => {
      const first = someone()
      const second = someone()
      // The first member's share counts at most 30, so 5 members' worth are seeded at 30 each.
      for (let i = 0; i < 4; i++) {
        await t.db.insert(revealCounts).values({
          organizationId: k.orgId,
          memberId: newId(),
          kind: 'phone_search_hour',
          windowStart: windowOf(at(0), HOUR),
          used: 30,
        })
      }
      for (let i = 0; i < 29; i++) await takeContactSearch(t.db, first, '4564567', at(i * 2))
      // 4 × 30 + 29 = 149: the second member gets the 150th and is refused the 151st.
      await takeContactSearch(t.db, second, '4564567', at(58))
      await expect(takeContactSearch(t.db, second, '4564567', at(58))).rejects.toMatchObject({
        code: 'TOO_MANY_REQUESTS',
      })
      // One member hammering past their own limit doesn't use up the group's.
      const [{ used } = { used: 0 }] = await t.db
        .select({ used: revealCounts.used })
        .from(revealCounts)
        .where(
          and(
            eq(revealCounts.memberId, second.memberId),
            eq(revealCounts.kind, 'phone_search_hour'),
          ),
        )
      expect(used).toBe(2)
    })

    it('records guest.phone_search_limited once an hour, with no values', async () => {
      await setUsed(k.gm.memberId, 'phone_search', 30)
      for (let i = 0; i < 3; i++) {
        const refused = await t.rpc(k.gm.cookie, 'reservations/list', { q: '0803 456 4567' })
        expect(refused.status).toBe(429)
      }
      const events = await auditFor(t, k.orgId, 'guest.phone_search_limited', k.gm.memberId)
      expect(events).toHaveLength(1)
      expect(events[0]?.actorMemberId).toBe(k.gm.memberId)
      expect(JSON.stringify(events[0])).not.toContain('8034564567')
    })

    it('counts the guest list, the inbox and employees too', async () => {
      await setUsed(k.owner.memberId, 'phone_search', 30)
      for (const [path, input] of [
        ['guests/list', { q: '4564567' }],
        ['inbox/list', { search: '4564567' }],
        ['employees/list', { search: 'ada@example.com' }],
      ] as const) {
        expect((await t.rpc(k.owner.cookie, path, input)).status, path).toBe(429)
      }
    })
  })
})
