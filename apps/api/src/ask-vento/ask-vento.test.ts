// Ask Vento (docs/specs/stage-6-ask-vento.md) against the test database, with the scripted model:
// Kora Victoria Island and Ikeja GRA live, with past figures for yesterday and a discount by Tunde
// this month. The sample questions answer from the real tools with links built by Vento, anything
// else gets the "can't answer" reply; a GM limited to Victoria Island never reads Ikeja; another
// group finds nothing; the daily limit is configuration; each question is stored and audited
// without its words; a refusal or the 45 seconds give the plain message. Follow-ups continue only the
// asker's own conversations from today, up to 10 questions, with the earlier words as history.
import {
  ASK_VENTO_CANT_ANSWER,
  ASK_VENTO_NO_HELP,
  ASK_VENTO_OLD_CONVERSATION,
  ASK_VENTO_UNAVAILABLE,
  type AskVentoAsked,
  type AskVentoConversation,
  type AskVentoRecent,
  newId,
} from '@vento/shared'
import { and, count, eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { addAccount } from '../city-ledger/testing.ts'
import { pastFigures } from '../db/schema/analytics.ts'
import { askVentoQuestions } from '../db/schema/ask-vento.ts'
import { cityLedgerInvoices } from '../db/schema/city-ledger.ts'
import { groupSettings } from '../db/schema/exceptions.ts'
import { auditEvents } from '../db/schema/governance.ts'
import { properties } from '../db/schema/tenancy.ts'
import { switchFeature } from '../features/switches.ts'
import { type KoraFinance, koraFinance, setHotel } from '../finance/testing.ts'
import { loadAccess } from '../tenancy/access.ts'
import { createTestApp } from '../test/harness.ts'
import { askVento } from './ask.ts'
import { companyBalances } from './money.ts'
import { ventoLines } from './prompt.ts'

const url = process.env.TEST_DATABASE_URL
const TONIGHT = '2026-12-10'
const YESTERDAY = '2026-12-09'

describe.skipIf(!url)('Ask Vento', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  afterEach(() => {
    t.askVento.script = null
  })
  let k: KoraFinance
  type Answer = AskVentoAsked & { message?: string; data?: { code?: string } }
  const ask = (
    cookie: string,
    question: string,
    propertyId: string | null = null,
    conversationId?: string,
  ) =>
    t.rpc<Answer>(cookie, 'askVento/ask', {
      question,
      propertyId,
      ...(conversationId ? { conversationId } : {}),
    })
  type Read = AskVentoConversation & { message?: string }
  const read = (cookie: string, conversationId: string) =>
    t.rpc<Read>(cookie, 'askVento/conversation', { conversationId })
  // A finished question written straight in, for conversations of a given size or day.
  const stored = async (conversationId: string, at: Date, id = newId()) => {
    await t.db.insert(askVentoQuestions).values({
      id,
      conversationId,
      organizationId: k.orgId,
      memberId: k.owner.memberId,
      propertyId: null,
      question: 'How did we do yesterday?',
      answer: 'Fine.',
      model: 'mock',
      outcome: 'answered',
      createdAt: at,
    })
  }

  beforeAll(async () => {
    k = await koraFinance(t)
    for (const orgId of [k.orgId, k.otherOrgId]) {
      for (const feature of ['analytics', 'ask_vento']) {
        await switchFeature(t.db, orgId, { feature, to: 'on', reason: 'Tests' })
      }
    }
    for (const hotel of [k.vi, k.ikeja, k.ph, k.otherHotel]) {
      await setHotel(t, hotel.id, { businessDate: TONIGHT, liveSince: '2026-11-01' })
    }
    const day = (propertyId: string, occupied: number, revenue: string) => ({
      organizationId: k.orgId,
      propertyId,
      businessDate: YESTERDAY,
      roomsAvailable: 20,
      roomsOccupied: occupied,
      roomRevenue: revenue,
      foodDrinkRevenue: '50000.00',
      otherRevenue: '0.00',
    })
    await t.db
      .insert(pastFigures)
      .values([day(k.vi.id, 15, '1500000.00'), day(k.ikeja.id, 5, '400000.00')])
    await t.db.insert(auditEvents).values({
      organizationId: k.orgId,
      actorName: 'Tunde Bello',
      action: 'stay.discounted',
      entityType: 'stay',
      reason: 'Friend of the manager, room 204',
      propertyId: k.vi.id,
      businessDate: '2026-12-05',
      after: {
        reservationNumber: 'VI-0001',
        guestName: 'Ngozi Adeyemi',
        percent: '10',
        belowPlan: '15000.00',
        discountReason: 'repeat_guest',
        exception: 'discount',
        liveProperty: true,
      },
    })
  })

  it('answers yesterday from the figures of every hotel, with a link Vento built', async () => {
    const res = await ask(k.owner.cookie, 'How did we do yesterday?')
    expect(res.status).toBe(200)
    expect(res.data.outcome).toBe('answered')
    // 20 of 40 rooms, ₦1,900,000.00 room revenue: the same sums as Analytics.
    expect(res.data.answer).toContain('occupancy 50.0%')
    expect(res.data.answer).toContain('20 rooms sold')
    expect(res.data.answer).toContain('₦1,900,000.00')
    expect(res.data.links).toEqual([
      { label: 'Open Analytics, All hotels', to: '/analytics', search: {}, propertyId: null },
    ])
    const model = t.askVento.requests.at(-1)
    expect(model?.context).toContain('Kora Victoria Island')
    expect(model?.context).not.toContain(k.orgId)
  })

  it('lists discounts this month by person, with no guest name given to the model', async () => {
    let seen = ''
    t.askVento.script = async (_request, tools) => {
      const { output } = await tools('discounts_and_voids', {
        hotel: null,
        period: 'this_month',
        from: null,
        to: null,
        kinds: ['discount'],
      })
      seen = JSON.stringify(output)
      return {
        kind: 'text',
        suggestions: [],
        text: 'Tunde Bello: ₦15,000.00.',
        usage: { inputTokens: 1, outputTokens: 1 },
        model: 'mock',
      }
    }
    const res = await ask(k.owner.cookie, 'Discounts this month by person', k.vi.id)
    expect(res.data.outcome).toBe('answered')
    expect(seen).toContain('"name":"Tunde Bello","count":1,"amount":"₦15,000.00"')
    expect(seen).not.toContain('Ngozi')
    // Staff-typed reasons stay at Vento; the model sees the kind only.
    expect(seen).not.toContain('Friend of the manager')
    expect(seen).not.toContain('"reason"')
    expect(res.data.links[0]).toMatchObject({ to: '/leakage', propertyId: k.vi.id })
  })

  it("gives the can't-answer reply, with no links, to anything the tools don't cover", async () => {
    const res = await ask(k.owner.cookie, 'What will the weather be tomorrow?')
    expect(res.data).toMatchObject({
      outcome: 'cant_answer',
      answer: ASK_VENTO_CANT_ANSWER,
      links: [],
    })
  })

  it('stores each question for the asker and audits it without the words', async () => {
    const res = await ask(k.owner.cookie, 'Who owes us money?')
    const [row] = await t.db
      .select()
      .from(askVentoQuestions)
      .where(eq(askVentoQuestions.id, res.data.id))
    expect(row).toMatchObject({
      memberId: k.owner.memberId,
      tools: ['companies_and_agents'],
      model: 'mock',
    })
    const [event] = await t.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.action, 'ask_vento.asked'), eq(auditEvents.entityId, res.data.id)))
    expect(event?.after).toEqual({
      tools: ['companies_and_agents'],
      outcome: 'answered',
      model: 'mock',
      followUp: false,
    })
    expect(JSON.stringify(event)).not.toContain('owes us')
    const mine = await t.rpc<AskVentoRecent>(k.owner.cookie, 'askVento/recent', {})
    expect(mine.data.items[0]).toMatchObject({ conversationId: res.data.id, questions: 1 })
    const theirs = await t.rpc<AskVentoRecent>(k.gm.cookie, 'askVento/recent', {})
    expect(theirs.data.items.map((i) => i.conversationId)).not.toContain(res.data.id)
  })

  it('gives a suggestion apart from the figures, stores it and shows it again', async () => {
    const res = await ask(k.owner.cookie, 'How can I fill January?')
    expect(res.data.outcome).toBe('answered')
    expect(res.data.answer).toContain('room nights booked')
    expect(res.data.suggestions).toHaveLength(1)
    // The suggestion names the figure it rests on, as the tool gave it.
    expect(res.data.suggestions[0]).toMatch(/^With \d+ of \d+ room nights booked/)
    const [row] = await t.db
      .select({ suggestions: askVentoQuestions.suggestions })
      .from(askVentoQuestions)
      .where(eq(askVentoQuestions.id, res.data.id))
    expect(row?.suggestions).toEqual(res.data.suggestions)
    const again = await read(k.owner.cookie, res.data.conversationId)
    expect(again.data.questions.at(-1)?.suggestions).toEqual(res.data.suggestions)
    // Questions without advice, and those stored before suggestions, have none.
    const plain = await ask(k.owner.cookie, 'How did we do yesterday?')
    expect(plain.data.suggestions).toEqual([])
  })

  it('keeps a GM limited to Victoria Island out of Ikeja GRA', async () => {
    expect((await ask(k.gm.cookie, 'How did we do yesterday?', k.ikeja.id)).status).toBe(404)
    const all = await ask(k.gm.cookie, 'How did we do yesterday?')
    // Only Victoria Island's 15 of 20 rooms.
    expect(all.data.answer).toContain('occupancy 75.0%')
    let seen: unknown = null
    t.askVento.script = async (_request, tools) => {
      seen = (
        await tools('room_figures', {
          hotel: 'Ikeja GRA',
          period: 'yesterday',
          from: null,
          to: null,
        })
      ).output
      return {
        kind: 'text',
        suggestions: [],
        text: "You don't have access to that hotel.",
        usage: { inputTokens: 1, outputTokens: 1 },
        model: 'mock',
      }
    }
    await ask(k.gm.cookie, 'How did Ikeja do yesterday?')
    expect(seen).toEqual({ error: "You don't have access to that hotel." })
  })

  it("never finds another group's hotel or questions", async () => {
    expect((await ask(k.other.cookie, 'How did we do yesterday?', k.vi.id)).status).toBe(404)
    const theirs = await ask(k.other.cookie, 'How did we do yesterday?')
    expect(theirs.data.answer).toContain('No closed figures')
    const recent = await t.rpc<AskVentoRecent>(k.other.cookie, 'askVento/recent', {})
    expect(recent.data.items.every((i) => i.propertyId !== k.vi.id)).toBe(true)
    expect(recent.data.total).toBe(1)
  })

  it("stops at the group's daily limit, read from configuration", async () => {
    await t.db
      .insert(groupSettings)
      .values({ organizationId: k.otherOrgId, askVentoDailyQuestions: 2 })
      .onConflictDoUpdate({
        target: groupSettings.organizationId,
        set: { askVentoDailyQuestions: 2 },
      })
    const first = await ask(k.other.cookie, 'Who owes us money?')
    expect(first.status).toBe(200)
    const over = await ask(k.other.cookie, 'Who owes us money?')
    expect(over.status).toBe(429)
    expect(over.data.message).toBe("You've asked 2 questions today. Ask again tomorrow.")
    // A follow-up counts toward the same limit.
    const followUp = await ask(k.other.cookie, 'And last month?', null, first.data.conversationId)
    expect(followUp.status).toBe(429)
  })

  it('gives the plain message after a refusal, and after the time is up', async () => {
    t.askVento.script = async () => ({
      kind: 'refused',
      usage: { inputTokens: 1, outputTokens: 0 },
      model: 'mock',
    })
    const refused = await ask(k.owner.cookie, 'How did we do yesterday?')
    expect(refused.data).toMatchObject({
      outcome: 'refused',
      answer: ASK_VENTO_UNAVAILABLE,
      links: [],
    })
    t.askVento.script = (_request, _tools, { signal }) =>
      new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(new Error('aborted'))),
      )
    const access = await loadAccess(t.db, k.orgId, { id: k.owner.userId, name: 'Adaeze Okafor' })
    if (!access) throw new Error('no access')
    const late = await askVento({ db: t.db, model: t.askVento, timeoutMs: 50 }, access, {
      question: 'How did we do yesterday?',
      propertyId: null,
    })
    expect(late).toMatchObject({ outcome: 'timeout', answer: ASK_VENTO_UNAVAILABLE })
  })

  it('is off when the ask_vento switch is off', async () => {
    await switchFeature(t.db, k.orgId, { feature: 'ask_vento', to: 'off', reason: 'Tests' })
    try {
      expect((await ask(k.owner.cookie, 'How did we do yesterday?')).status).toBe(403)
    } finally {
      await switchFeature(t.db, k.orgId, { feature: 'ask_vento', to: 'on', reason: 'Tests' })
    }
  })
  it('adds up every company owing, past the first 100', async () => {
    const owner = await loadAccess(t.db, k.otherOrgId, { id: k.other.userId, name: 'Other Owner' })
    if (!owner) throw new Error('no access')
    const [entity] = await t.db
      .select({ entityId: properties.entityId })
      .from(properties)
      .where(eq(properties.id, k.otherHotel.id))
    if (!entity) throw new Error('no company')
    for (let i = 1; i <= 105; i++) {
      const account = await addAccount(t, k.otherOrgId, {
        name: `Company ${String(i).padStart(3, '0')} Ltd`,
      })
      await t.db.insert(cityLedgerInvoices).values({
        organizationId: k.otherOrgId,
        entityId: entity.entityId,
        propertyId: k.otherHotel.id,
        accountId: account.id,
        kind: 'opening',
        numberText: `OT/${i}`,
        legacyNumber: `OT/${i}`,
        issueDate: '2026-11-01',
        dueDate: '2026-12-01',
        termsDays: 30,
        amount: `${i * 1000}.00`,
        byMemberId: k.other.memberId,
        byName: 'Other Owner',
        businessDate: '2026-11-01',
      })
    }
    const { output } = await companyBalances(
      { db: t.db, access: owner, visible: [], inView: null, today: TONIGHT },
      { hotels: [], propertyId: null, name: 'all your hotels' },
    )
    // ₦1,000 + ₦2,000 + … + ₦105,000, and the largest is the 105th.
    expect(output).toMatchObject({ companiesOwing: 105, totalOwed: '₦5,565,000.00' })
    const top = (output as { companies: { company: string; owes: string }[] }).companies
    expect(top).toHaveLength(10)
    expect(top[0]).toEqual(
      expect.objectContaining({ company: 'Company 105 Ltd', owes: '₦105,000.00' }),
    )
  })

  it('lets exactly one of several asks at the same moment take the last place in the limit', async () => {
    const access = await loadAccess(t.db, k.orgId, { id: k.gm.userId, name: 'Tunde Bello' })
    if (!access) throw new Error('no access')
    const [asked] = await t.db
      .select({ n: count() })
      .from(askVentoQuestions)
      .where(eq(askVentoQuestions.memberId, k.gm.memberId))
    const limit = (asked?.n ?? 0) + 1
    await t.db
      .insert(groupSettings)
      .values({ organizationId: k.orgId, askVentoDailyQuestions: limit })
      .onConflictDoUpdate({
        target: groupSettings.organizationId,
        set: { askVentoDailyQuestions: limit },
      })
    // A slow model, so every ask has passed the check before any answer is stored.
    t.askVento.script = async () => {
      await new Promise((resolve) => setTimeout(resolve, 100))
      return {
        kind: 'text',
        suggestions: [],
        text: 'Done.',
        usage: { inputTokens: 1, outputTokens: 1 },
        model: 'mock',
      }
    }
    try {
      const results = await Promise.all(
        Array.from({ length: 4 }, () => ask(k.gm.cookie, 'How did we do yesterday?')),
      )
      expect(results.map((r) => r.status).sort()).toEqual([200, 429, 429, 429])
      const rows = await t.db
        .select({ outcome: askVentoQuestions.outcome })
        .from(askVentoQuestions)
        .where(eq(askVentoQuestions.memberId, k.gm.memberId))
      expect(rows).toHaveLength(limit)
      expect(rows.some((r) => r.outcome === 'pending')).toBe(false)
    } finally {
      await t.db
        .update(groupSettings)
        .set({ askVentoDailyQuestions: 40 })
        .where(eq(groupSettings.organizationId, k.orgId))
    }
  })
  describe('follow-ups', () => {
    it('continues a conversation with the earlier questions and answers as text only', async () => {
      const first = await ask(k.owner.cookie, 'How did we do yesterday?', k.vi.id)
      expect(first.data).toMatchObject({ conversationId: first.data.id, startedFresh: false })
      const next = await ask(k.owner.cookie, 'And last month?', k.ikeja.id, first.data.id)
      expect(next.status).toBe(200)
      expect(next.data).toMatchObject({
        conversationId: first.data.id,
        outcome: 'answered',
        // The hotel picked when the conversation started, whatever the switch says now.
        propertyId: k.vi.id,
        startedFresh: false,
      })
      expect(next.data.answer).toMatch(/November/)
      const request = t.askVento.requests.at(-1)
      expect(request?.question).toBe('And last month?')
      // Only the words: no tool names, no figures objects, no links.
      expect(request?.history).toEqual([
        { question: 'How did we do yesterday?', answer: first.data.answer },
      ])
      const [event] = await t.db
        .select()
        .from(auditEvents)
        .where(
          and(eq(auditEvents.action, 'ask_vento.asked'), eq(auditEvents.entityId, next.data.id)),
        )
      expect(event?.after).toMatchObject({ followUp: true, tools: ['room_figures'] })
      const whole = await read(k.owner.cookie, first.data.id)
      expect(whole.data).toMatchObject({ canContinue: true, propertyId: k.vi.id })
      expect(whole.data.questions.map((q) => q.question)).toEqual([
        'How did we do yesterday?',
        'And last month?',
      ])
      const recent = await t.rpc<AskVentoRecent>(k.owner.cookie, 'askVento/recent', {})
      expect(recent.data.items[0]).toMatchObject({
        conversationId: first.data.id,
        question: 'How did we do yesterday?',
        questions: 2,
        canContinue: true,
      })
    })

    it("refuses someone else's conversation, and another group's, as not found", async () => {
      const owners = await ask(k.owner.cookie, 'Who owes us money?')
      const byGm = await ask(k.gm.cookie, 'And last month?', null, owners.data.conversationId)
      expect(byGm.status).toBe(404)
      expect((await read(k.gm.cookie, owners.data.conversationId)).status).toBe(404)
      expect((await read(k.other.cookie, owners.data.conversationId)).status).toBe(404)
      // Checked before the limit is touched: nothing is stored for the GM or the other group.
      const stray = await t.db
        .select()
        .from(askVentoQuestions)
        .where(eq(askVentoQuestions.conversationId, owners.data.conversationId))
      expect(stray.map((r) => r.memberId)).toEqual([k.owner.memberId])
    })

    it('starts fresh after 10 questions in a conversation', async () => {
      const id = newId()
      const now = Date.now()
      await stored(id, new Date(now - 60_000), id)
      for (let i = 1; i < 10; i++) await stored(id, new Date(now - 60_000 + i * 1000))
      const next = await ask(k.owner.cookie, 'And last month?', null, id)
      expect(next.status).toBe(200)
      expect(next.data.startedFresh).toBe(true)
      expect(next.data.conversationId).toBe(next.data.id)
      expect(t.askVento.requests.at(-1)?.history).toEqual([])
      expect((await read(k.owner.cookie, id)).data.questions).toHaveLength(10)
    })

    it("continues only today's conversations", async () => {
      const id = newId()
      await stored(id, new Date(Date.now() - 2 * 24 * 3600_000), id)
      const next = await ask(k.owner.cookie, 'And last month?', null, id)
      expect(next.status).toBe(400)
      expect(next.data.message).toBe(ASK_VENTO_OLD_CONVERSATION)
      expect((await read(k.owner.cookie, id)).data).toMatchObject({ canContinue: false })
      const recent = await t.rpc<AskVentoRecent>(k.owner.cookie, 'askVento/recent', {
        pageSize: 20,
      })
      expect(recent.data.items.find((i) => i.conversationId === id)?.canContinue ?? false).toBe(
        false,
      )
    })
  })

  it('answers what is switched on from the context alone, and a how-to from help with its page', async () => {
    const off = await ask(k.owner.cookie, 'Do we have payroll?')
    expect(off.data.answer).toBe(
      "No, HR & payroll isn't switched on for your group. The Vento team can switch it on.",
    )
    // The model is told this group's switches and the owner's areas, nothing about anyone else.
    const access = await loadAccess(t.db, k.orgId, { id: k.owner.userId, name: 'Adaeze Okafor' })
    if (!access) throw new Error('no access')
    expect(t.askVento.requests.at(-1)?.context).toContain(ventoLines(access))
    await switchFeature(t.db, k.orgId, { feature: 'hr_payroll', to: 'on', reason: 'Tests' })
    try {
      const on = await ask(k.owner.cookie, 'Do we have payroll?')
      expect(on.data.answer).toBe('Yes, HR & payroll is switched on for your group.')
    } finally {
      await switchFeature(t.db, k.orgId, { feature: 'hr_payroll', to: 'reset', reason: 'Tests' })
    }
    const howTo = await ask(k.owner.cookie, 'How do I run the night audit?', k.vi.id)
    expect(howTo.data.answer).toMatch(/^Run the night audit\./)
    expect(howTo.data.links).toContainEqual({
      label: 'Night audit',
      to: '/night-audit',
      search: {},
      propertyId: k.vi.id,
    })
    const [event] = await t.db
      .select()
      .from(auditEvents)
      .where(
        and(eq(auditEvents.action, 'ask_vento.asked'), eq(auditEvents.entityId, howTo.data.id)),
      )
    expect(event?.after).toMatchObject({ tools: ['vento_help'], outcome: 'answered' })
  })

  it('shows no page buttons when the model finds no help article that fits', async () => {
    t.askVento.script = async (_request, tools) => {
      await tools('vento_help', { query: 'run night audit' })
      return {
        kind: 'text',
        suggestions: [],
        text: ASK_VENTO_NO_HELP,
        usage: { inputTokens: 1, outputTokens: 1 },
        model: 'mock',
      }
    }
    const res = await ask(k.owner.cookie, 'How do I bake bread for breakfast?')
    expect(res.data).toMatchObject({ answer: ASK_VENTO_NO_HELP, links: [], outcome: 'answered' })
  })
})
