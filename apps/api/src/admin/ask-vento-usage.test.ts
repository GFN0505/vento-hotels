// Ask Vento usage in the Vento admin (spec: stage-6-vento-admin.md, "Ask Vento usage"): the cost
// sums, the periods, and on the real test database the counts per group, the cap days, the busiest
// people, scoping to the group asked for, staff only, and never a question's text.
import { addDays, calendarDateIn, DEFAULT_TIME_ZONE, instantAt, newId } from '@vento/shared'
import type { GroupUsageDetail, UsageGroupRow } from '@vento/shared/admin'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { askVentoQuestions } from '../db/schema/ask-vento.ts'
import { groupSettings } from '../db/schema/exceptions.ts'
import { seedStaff } from '../seed/staff.ts'
import { koraGroup } from '../tenancy/testing.ts'
import { ADMIN_ORIGIN, createTestApp, PASSWORD } from '../test/harness.ts'
import { totalsOf, usageRange } from './ask-vento-usage.ts'

const row = (model: string, input: number, output: number) => ({
  model,
  questions: 2,
  answered: 1,
  cant_answer: 0,
  refused: 1,
  failed: 0,
  input_tokens: String(input),
  output_tokens: output,
})

describe('Ask Vento usage sums', () => {
  it('prices each model per million tokens and rounds once', () => {
    const totals = totalsOf(
      [row('claude-haiku-5-5', 1_000_000, 1_000_000), row('claude-sonnet-5-5', 1000, 100)],
      { usdNgnRate: '1500' },
    )
    // Haiku $0.10 + $0.50, Sonnet 1,000 × $2 + 100 × $10 per million = $0.003.
    expect(totals).toMatchObject({
      questions: 4,
      answered: 2,
      refused: 2,
      inputTokens: 1_001_000,
      outputTokens: 1_000_100,
      costUsd: '0.6030',
      costNgn: '904.50',
    })
  })

  it('shows no cost for a model with no price, and no naira with no rate', () => {
    expect(totalsOf([row('claude-unknown-1', 10, 10)], { usdNgnRate: '1500' })).toMatchObject({
      costUsd: null,
      costNgn: null,
    })
    expect(totalsOf([row('claude-haiku-5-5', 10, 10)], { usdNgnRate: null }).costNgn).toBeNull()
    expect(totalsOf([], { usdNgnRate: '1500' })).toMatchObject({
      costUsd: '0.0000',
      costNgn: '0.00',
    })
  })

  it('counts periods in Lagos days, today included', () => {
    // 23:30 UTC on 31 Dec is already 1 Jan in Lagos.
    const now = new Date('2026-12-31T23:30:00Z')
    expect(usageRange('today', now)).toMatchObject({ from: '2027-01-01', to: '2027-01-01' })
    expect(usageRange('7d', now)).toMatchObject({ from: '2026-12-26', to: '2027-01-01' })
    expect(usageRange('30d', now)).toMatchObject({ from: '2026-12-03' })
    expect(usageRange('month', new Date('2026-12-24T10:00:00Z'))).toMatchObject({
      from: '2026-12-01',
      to: '2026-12-24',
    })
  })
})

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('Ask Vento usage in the admin', () => {
  const t = createTestApp(url ?? '', { adminSkipTwoStep: true })
  afterAll(() => t.close())
  let kora: Awaited<ReturnType<typeof koraGroup>>
  let staff = ''
  const secret = `Secret question ${newId().slice(-6)}`

  beforeAll(async () => {
    kora = await koraGroup(t)
    const email = `usage.${newId().slice(-8)}@vento.test`
    await seedStaff(t.db, {
      email,
      password: PASSWORD,
      authSecret: 'test-only-secret-that-is-at-least-32-characters',
      twoStep: false,
    })
    const signIn = await t.call('/api/admin-auth/sign-in/email', {
      origin: ADMIN_ORIGIN,
      body: { email, password: PASSWORD },
    })
    staff = t.cookieFrom(signIn)

    // A limit of 2 a person a day, so Tunde's two today reach it.
    await t.db
      .insert(groupSettings)
      .values({ organizationId: kora.orgId, askVentoDailyQuestions: 2 })
      .onConflictDoUpdate({
        target: groupSettings.organizationId,
        set: { askVentoDailyQuestions: 2 },
      })
    const today = calendarDateIn(DEFAULT_TIME_ZONE)
    const earlyToday = instantAt(today, '00:10', DEFAULT_TIME_ZONE)
    const longAgo = instantAt(addDays(today, -40), '10:00', DEFAULT_TIME_ZONE)
    const question = (
      organizationId: string,
      memberId: string,
      outcome: 'answered' | 'refused' | 'timeout' | 'pending',
      at: Date,
    ) => {
      const id = newId()
      return {
        id,
        organizationId,
        memberId,
        conversationId: id,
        question: secret,
        answer: 'An answer with ₦1,234,567.00 in it',
        model: 'claude-haiku-5-5',
        inputTokens: 4000,
        outputTokens: 200,
        outcome,
        createdAt: at,
        updatedAt: at,
      }
    }
    await t.db.insert(askVentoQuestions).values([
      question(kora.orgId, kora.owner.memberId, 'answered', earlyToday),
      question(kora.orgId, kora.owner.memberId, 'answered', earlyToday),
      question(kora.orgId, kora.owner.memberId, 'answered', earlyToday),
      question(kora.orgId, kora.gm.memberId, 'refused', earlyToday),
      question(kora.orgId, kora.gm.memberId, 'timeout', earlyToday),
      // Still with the model: left out of the counts.
      question(kora.orgId, kora.owner.memberId, 'pending', earlyToday),
      // Before any period.
      question(kora.orgId, kora.owner.memberId, 'answered', longAgo),
      // Another group's.
      question(kora.otherOrgId, kora.outsider.memberId, 'answered', earlyToday),
    ])
  })

  it('lists each group with its counts, tokens and cost, and a total over every group', async () => {
    const list = await t.adminRpc<{
      items: UsageGroupRow[]
      total: number
      allGroups: { questions: number }
      range: { usdNgnRate: string | null }
    }>(staff, 'askVentoUsage/list', { period: 'today', pageSize: 100 })
    expect(list.status).toBe(200)
    const mine = list.data.items.find((item) => item.organizationId === kora.orgId)
    expect(mine).toMatchObject({
      questions: 5,
      answered: 3,
      refused: 1,
      failed: 1,
      cantAnswer: 0,
      inputTokens: 20_000,
      outputTokens: 1000,
      // 20,000 × $0.10 + 1,000 × $0.50 per million.
      costUsd: '0.0025',
      costNgn: '3.75',
    })
    const other = list.data.items.find((item) => item.organizationId === kora.otherOrgId)
    expect(other?.questions).toBe(1)
    expect(list.data.allGroups.questions).toBeGreaterThanOrEqual(6)
    expect(list.data.range.usdNgnRate).toBe('1500')
    expect(JSON.stringify(list.data)).not.toContain(secret)
  })

  it("shows one group's usage, the days its limit was reached and the busiest people", async () => {
    const detail = await t.adminRpc<GroupUsageDetail>(staff, 'askVentoUsage/group', {
      organizationId: kora.orgId,
      period: '30d',
    })
    expect(detail.status).toBe(200)
    expect(detail.data.totals.questions).toBe(5)
    expect(detail.data.dailyLimit).toBe(2)
    expect(detail.data.capHitDays).toBe(1)
    expect(detail.data.people.items.map((p) => [p.name, p.questions])).toEqual([
      ['Adaeze Okafor', 3],
      ['Tunde Bello', 2],
    ])
    expect(detail.data.people.total).toBe(2)
    // Paged on the server.
    const second = await t.adminRpc<GroupUsageDetail>(staff, 'askVentoUsage/group', {
      organizationId: kora.orgId,
      period: '30d',
      page: 2,
      pageSize: 1,
    })
    expect(second.data.people.items.map((p) => p.name)).toEqual(['Tunde Bello'])
    // Past the last page: no one, but still the right total.
    const past = await t.adminRpc<GroupUsageDetail>(staff, 'askVentoUsage/group', {
      organizationId: kora.orgId,
      period: '30d',
      page: 9,
      pageSize: 1,
    })
    expect(past.data.people).toMatchObject({ items: [], total: 2 })
    const text = JSON.stringify(detail.data)
    expect(text).not.toContain(secret)
    expect(text).not.toContain('1,234,567')
  })

  it('answers NOT_FOUND to hotel people and the signed-out, and for a group that does not exist', async () => {
    for (const cookie of [undefined, kora.owner.cookie]) {
      expect((await t.adminRpc(cookie, 'askVentoUsage/list', { period: '7d' })).status).toBe(404)
      const group = await t.adminRpc(cookie, 'askVentoUsage/group', {
        organizationId: kora.orgId,
        period: '7d',
      })
      expect(group.status).toBe(404)
    }
    const missing = await t.adminRpc(staff, 'askVentoUsage/group', {
      organizationId: newId(),
      period: '7d',
    })
    expect(missing.status).toBe(404)
  })
})
