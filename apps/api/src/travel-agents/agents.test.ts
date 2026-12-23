// Travel agents against the test database (spec: docs/specs/stage-4-travel-agents.md, "Tests"):
// create, edit and archive with unique names; linking plans and PLAN_NOT_LINKED; an agent-only plan
// kept off the site and channels; booking with an agent (source, commission snapshot, reference
// rules); agent and account both refused; an archived agent refused; the agent's bookings scoped
// for an Ikeja-only member; another group's agent not found; the audit events.
import {
  type AgentBookings,
  type AgentDetail,
  type AgentList,
  type Availability,
  addDays,
  newId,
  type RatePlanView,
  type ReservationDetail,
  type StayQuote,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { type KoraCorporate, koraCorporate, newAccount, withCredit } from '../corporate/testing.ts'
import { members } from '../db/schema/auth.ts'
import { reservations, stays } from '../db/schema/reservations.ts'
import { travelAgents } from '../db/schema/travel-agents.ts'
import { switchFeature } from '../features/switches.ts'
import { cancel, detailOf, modify, rpc } from '../reservations/change/testing.ts'
import { COLLINS, DAY } from '../reservations/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('travel agents', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraCorporate
  let agentNet: RatePlanView
  let ikejaDesk: Person
  let day = addDays(DAY, 40)
  // Each booking on its own dates, so rooms never run out.
  const fresh = () => {
    day = addDays(day, 3)
    return day
  }
  let serial = 0
  const agencyName = (stem = 'Skyline Travel') => `${stem} ${++serial}`

  const create = (who: Person, fields: Record<string, unknown>) =>
    rpc<AgentDetail>(t, who.cookie, 'travelAgents/create', fields)
  const newAgent = async (fields: Record<string, unknown> = {}) => {
    const made = await create(k.sales, { name: agencyName(), ...fields })
    if (made.status !== 200) throw new Error(`agent failed: ${JSON.stringify(made.data)}`)
    return made.data
  }
  const linkAgents = (ratePlanId: string, agentIds: string[], who = k.sales) =>
    rpc<{ agents: { id: string; name: string }[] }>(t, who.cookie, 'travelAgents/setPlanAgents', {
      ratePlanId,
      agentIds,
    })

  // Quote and book one stay as New reservation does, with the agent picked (or an account).
  async function book(
    who: Person,
    stay: { propertyId: string; roomTypeId: string; ratePlanId: string },
    holder: { travelAgentId?: string; corporateAccountId?: string; agentReference?: string },
  ) {
    const arrival = fresh()
    const ask = {
      propertyId: stay.propertyId,
      roomTypeId: stay.roomTypeId,
      ratePlanId: stay.ratePlanId,
      arrival,
      departure: addDays(arrival, 2),
      adults: 1,
      children: 0,
    }
    const { agentReference, ...picked } = holder
    const quoted = await rpc<StayQuote>(t, who.cookie, 'reservations/quote', { ...ask, ...picked })
    const { propertyId: _, ...stayFields } = ask
    const booked = await rpc<{ id: string; number: string }>(t, who.cookie, 'reservations/create', {
      idempotencyKey: newId(),
      propertyId: stay.propertyId,
      ...holder,
      guest: COLLINS,
      source: 'phone',
      stays: [{ ...stayFields, quoteHash: quoted.data.quoteHash ?? 'unquoted' }],
    })
    return { quoted, booked }
  }
  const viStay = () => ({
    propertyId: k.vi.id,
    roomTypeId: k.types.dlk.id,
    ratePlanId: agentNet.id,
  })

  beforeAll(async () => {
    k = await koraCorporate(t)
    for (const feature of ['guests_sales', 'booking_engine'] as const) {
      await switchFeature(t.db, k.orgId, { feature, to: 'on', reason: 'Tests' })
    }
    const made = await rpc<RatePlanView>(t, k.gm.cookie, 'ratePlans/create', {
      propertyId: k.vi.id,
      name: 'Agent net',
      code: 'AGNET',
      pricing: 'own',
      bookableBy: 'corporate_only',
      reason: 'Agency contract',
      cancellation: { kind: 'free_until', hours: 48, penalty: { kind: 'first_night' } },
      deposit: { kind: 'none' },
      roomTypes: [{ roomTypeId: k.types.dlk.id, weekday: '110000' }],
    })
    if (made.status !== 200) throw new Error(`plan failed: ${JSON.stringify(made.data)}`)
    agentNet = made.data
    ikejaDesk = await person(t, k.orgId, 'Ngozi Obi', 'front_desk')
    await limitTo(t, k.owner, ikejaDesk, [k.ikeja.id])
  })

  describe('the agent record', () => {
    it('creates an agent with its contact masked in the audit event', async () => {
      const made = await create(k.sales, {
        name: agencyName('Harmattan Holidays'),
        contactName: 'Ifeoma Eze',
        phone: '0803 456 4567',
        email: 'desk@harmattan.example',
        iataNumber: '8612 345',
        commissionPercent: '12.5',
        notes: 'Hajj and conference travel',
      })
      expect(made.status, JSON.stringify(made.data)).toBe(200)
      expect(made.data).toMatchObject({
        maskedPhone: '+234 803 ••• 4567',
        iataNumber: '8612345',
        commissionPercent: '12.50',
        archived: false,
        can: { edit: true, book: false },
      })
      const [event] = await auditFor(t, k.orgId, 'travel_agent.created', made.data.id)
      expect(event?.after).toMatchObject({
        phone: '+234 803 ••• 4567',
        email: 'd•••@harmattan.example',
      })
    })

    it('masks the phone in the list and detail, and Show returns it, uncached and audited', async () => {
      const agent = await newAgent({ phone: '0809 555 0143' })
      const listed = await rpc<AgentList>(t, k.frontDesk.cookie, 'travelAgents/list', {
        q: agent.name,
      })
      expect(listed.data.items.map((r) => r.maskedPhone)).toEqual(['+234 809 ••• 0143'])
      const detail = await rpc<AgentDetail>(t, k.frontDesk.cookie, 'travelAgents/get', {
        agentId: agent.id,
      })
      for (const body of [JSON.stringify(listed.data), JSON.stringify(detail.data)]) {
        expect(body).not.toContain('8095550143')
      }
      const response = await t.call('/rpc/travelAgents/contact', {
        cookie: k.frontDesk.cookie,
        body: { json: { agentId: agent.id } },
      })
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(((await response.json()) as { json: { phone: string } }).json.phone).toBe(
        '+2348095550143',
      )
      const [event] = await auditFor(t, k.orgId, 'travel_agent.contact_viewed', agent.id)
      expect(event?.actorMemberId).toBe(k.frontDesk.memberId)
      expect(event?.after).toMatchObject({ phone: '+234 809 ••• 0143' })
      // Someone who can't read agents is refused; another group's agent is "not found".
      expect(
        (await rpc(t, k.waiter.cookie, 'travelAgents/contact', { agentId: agent.id })).status,
      ).toBe(403)
      const [theirs] = await t.db
        .insert(travelAgents)
        .values({
          organizationId: k.otherOrgId,
          name: 'Their Contact Ltd',
          phone: '+2348095550199',
        })
        .returning({ id: travelAgents.id })
      const foreign = await rpc(t, k.owner.cookie, 'travelAgents/contact', { agentId: theirs?.id })
      expect(foreign.status).toBe(404)
      expect(await auditFor(t, k.orgId, 'travel_agent.contact_viewed', agent.id)).toHaveLength(1)
      // An edit without a phone keeps it (the sheet never holds the number on file).
      const edited = await rpc<AgentDetail>(t, k.sales.cookie, 'travelAgents/update', {
        agentId: agent.id,
        version: detail.data.version,
        notes: 'Kept phone',
      })
      expect(edited.data.maskedPhone).toBe('+234 809 ••• 0143')
    })

    it('refuses a duplicate name among active agents, whatever the capitals', async () => {
      const first = await newAgent()
      const twice = await create(k.sales, { name: first.name.toUpperCase() })
      expect(twice.status).toBe(409)
      expect(twice.data.data?.code).toBe('AGENT_NAME_TAKEN')
      await rpc(t, k.sales.cookie, 'travelAgents/archive', { agentId: first.id })
      expect((await create(k.sales, { name: first.name })).status).toBe(200)
    })

    it('refuses a commission over 30% and an IATA number of the wrong length', async () => {
      expect((await create(k.sales, { name: agencyName(), commissionPercent: '31' })).status).toBe(
        400,
      )
      expect((await create(k.sales, { name: agencyName(), iataNumber: '12345' })).status).toBe(400)
    })

    it('edits with the changed field names audited and a stale version refused', async () => {
      const agent = await newAgent({ commissionPercent: '10' })
      const edited = await rpc<AgentDetail>(t, k.sales.cookie, 'travelAgents/update', {
        agentId: agent.id,
        version: agent.version,
        commissionPercent: '8',
        phone: '08034560000',
      })
      expect(edited.status, JSON.stringify(edited.data)).toBe(200)
      expect(edited.data.commissionPercent).toBe('8.00')
      const [event] = await auditFor(t, k.orgId, 'travel_agent.updated', agent.id)
      expect(event?.after).toMatchObject({
        fields: ['phone', 'commissionPercent'],
        phone: '+234 803 ••• 0000',
      })
      const stale = await rpc(t, k.sales.cookie, 'travelAgents/update', {
        agentId: agent.id,
        version: agent.version,
        notes: 'Again',
      })
      expect(stale.data.data?.code).toBe('AGENT_CHANGED')
    })

    it('lets readers read and only corporate managers change agents', async () => {
      const agent = await newAgent()
      expect(
        (await rpc(t, k.frontDesk.cookie, 'travelAgents/get', { agentId: agent.id })).status,
      ).toBe(200)
      expect((await create(k.frontDesk, { name: agencyName() })).status).toBe(403)
      expect((await rpc(t, k.waiter.cookie, 'travelAgents/list', {})).status).toBe(403)
      const archived = await rpc<AgentDetail>(t, k.sales.cookie, 'travelAgents/archive', {
        agentId: agent.id,
      })
      expect(archived.data.archived).toBe(true)
      const [event] = await auditFor(t, k.orgId, 'travel_agent.archived', agent.id)
      expect(event?.after).toMatchObject({ archived: true, name: agent.name })
      const listed = await rpc<AgentList>(t, k.frontDesk.cookie, 'travelAgents/list', {
        segment: 'archived',
        q: agent.name,
      })
      expect(listed.data.items.map((row) => row.id)).toEqual([agent.id])
    })

    it("answers not found for another group's agent everywhere", async () => {
      const [theirs] = await t.db
        .insert(travelAgents)
        .values({ organizationId: k.otherOrgId, name: 'Their Travel Ltd' })
        .returning({ id: travelAgents.id })
      const id = theirs?.id ?? ''
      expect((await rpc(t, k.owner.cookie, 'travelAgents/get', { agentId: id })).status).toBe(404)
      expect((await rpc(t, k.owner.cookie, 'travelAgents/bookings', { agentId: id })).status).toBe(
        404,
      )
      expect((await linkAgents(agentNet.id, [id])).data.data?.code).toBe('AGENT_NOT_FOUND')
      const { booked } = await book(k.frontDesk, viStay(), { travelAgentId: id })
      expect(booked.data.data?.code).toBe('AGENT_NOT_FOUND')
      const search = await rpc<{ items: { id: string }[] }>(
        t,
        k.owner.cookie,
        'travelAgents/search',
        {
          q: 'Their',
        },
      )
      expect(search.data.items).toEqual([])
    })

    it('answers FEATURE_OFF when guests & sales is off', async () => {
      const [member] = await t.db
        .select({ organizationId: members.organizationId })
        .from(members)
        .where(eq(members.id, k.other.memberId))
      await switchFeature(t.db, member?.organizationId ?? '', {
        feature: 'guests_sales',
        to: 'off',
        reason: 'Tests',
      })
      const off = await rpc(t, k.other.cookie, 'travelAgents/list', {})
      expect(off.data.data?.code).toBe('FEATURE_OFF')
    })
  })

  describe('linked plans', () => {
    it('links a plan to agents with before and after audited, and only plans for linked bookers', async () => {
      const a = await newAgent()
      const b = await newAgent()
      expect((await linkAgents(agentNet.id, [a.id])).status).toBe(200)
      const both = await linkAgents(agentNet.id, [a.id, b.id])
      expect(both.data.agents.map((x) => x.id).sort()).toEqual([a.id, b.id].sort())
      const events = await auditFor(t, k.orgId, 'rate_plan.agents_linked', agentNet.id)
      const last = events.find((e) => (e.after as { agents: unknown[] }).agents.length === 2)
      expect(last?.before).toEqual({ agents: [{ id: a.id, name: a.name }] })
      const plan = await rpc<RatePlanView>(t, k.gm.cookie, 'ratePlans/get', { id: agentNet.id })
      expect(plan.data.linkedAgents.map((x) => x.id)).toContain(b.id)
      const detail = await rpc<AgentDetail>(t, k.frontDesk.cookie, 'travelAgents/get', {
        agentId: b.id,
      })
      expect(detail.data.linkedPlans.map((p) => p.planName)).toEqual(['Agent net'])
      const bar = await linkAgents(k.bar.id, [a.id])
      expect(bar.data.data?.code).toBe('PLAN_NOT_CORPORATE')
      expect((await linkAgents(agentNet.id, [a.id], k.frontDesk)).status).toBe(403)
      await linkAgents(agentNet.id, [])
    })

    it("offers the agent's plans first and refuses them for another agent or none", async () => {
      const skyline = await newAgent()
      const other = await newAgent()
      await linkAgents(agentNet.id, [skyline.id])
      const arrival = fresh()
      const plansFor = async (travelAgentId?: string) => {
        const result = await rpc<Availability>(t, k.frontDesk.cookie, 'reservations/availability', {
          propertyId: k.vi.id,
          arrival,
          departure: addDays(arrival, 2),
          adults: 1,
          children: 0,
          ...(travelAgentId ? { travelAgentId } : {}),
        })
        const dlk = result.data.roomTypes.find((type) => type.id === k.types.dlk.id)
        return dlk?.plans.map((plan) => [plan.code, plan.negotiated]) ?? []
      }
      expect((await plansFor(skyline.id))[0]).toEqual(['AGNET', true])
      expect((await plansFor(other.id)).map(([code]) => code)).not.toContain('AGNET')
      const theirs = await book(k.frontDesk, viStay(), { travelAgentId: other.id })
      expect(theirs.quoted.data.data?.code).toBe('PLAN_NOT_LINKED')
      expect(theirs.booked.data.data?.code).toBe('PLAN_NOT_LINKED')
      const none = await book(k.frontDesk, viStay(), {})
      expect(none.booked.data.data?.code).toBe('PLAN_CORPORATE_ONLY')
      await linkAgents(agentNet.id, [])
    })

    it('keeps a plan linked only to an agent off the booking site and channels', async () => {
      const agent = await newAgent()
      await linkAgents(agentNet.id, [agent.id])
      const site = await rpc(t, k.gm.cookie, 'bookingSite/setPlan', {
        propertyId: k.vi.id,
        ratePlanId: agentNet.id,
        on: true,
      })
      expect(site.status).toBe(400)
      const connected = await rpc(t, k.sade.cookie, 'channels/connect', {
        propertyId: k.vi.id,
        provider: 'demo',
      })
      expect(connected.status, JSON.stringify(connected.data)).toBe(200)
      const mapped = await rpc(t, k.sade.cookie, 'channels/saveMapping', {
        propertyId: k.vi.id,
        rows: [
          {
            channelId: 'booking_com',
            roomTypeId: k.types.dlk.id,
            ratePlanId: agentNet.id,
            on: true,
          },
        ],
      })
      expect(mapped.status).toBe(400)
      expect(mapped.data.message).toContain("isn't sent to channels")
      await linkAgents(agentNet.id, [])
    })
  })

  describe('booking with an agent', () => {
    let skyline: AgentDetail
    beforeAll(async () => {
      skyline = await newAgent({ commissionPercent: '10' })
      await linkAgents(agentNet.id, [skyline.id])
    })

    it('books as Travel agent with the reference and a commission snapshot, audited', async () => {
      const { booked } = await book(k.frontDesk, viStay(), {
        travelAgentId: skyline.id,
        agentReference: 'SKY-55821',
      })
      expect(booked.status, JSON.stringify(booked.data)).toBe(200)
      const after = await rpc<AgentDetail>(t, k.sales.cookie, 'travelAgents/update', {
        agentId: skyline.id,
        version: (
          await rpc<AgentDetail>(t, k.sales.cookie, 'travelAgents/get', { agentId: skyline.id })
        ).data.version,
        commissionPercent: '15',
      })
      expect(after.status).toBe(200)
      const detail: ReservationDetail = await detailOf(t, k.frontDesk.cookie, booked.data.id)
      expect(detail.source).toBe('travel_agent')
      expect(detail.travelAgent).toEqual({
        id: skyline.id,
        name: skyline.name,
        reference: 'SKY-55821',
        commissionPercent: '10.00',
      })
      const [event] = await auditFor(t, k.orgId, 'reservation.created', booked.data.id)
      expect(event?.after).toMatchObject({
        source: 'travel_agent',
        travelAgent: { id: skyline.id, reference: 'SKY-55821', commissionPercent: '10.00' },
      })
    })

    // Stage 5 brick 3 (plan ⚑ 7): an agency that pays through a corporate account.
    it('bills a booking for an agent linked to a corporate account to that account', async () => {
      const harmattan = await newAgent()
      await linkAgents(agentNet.id, [skyline.id, harmattan.id])
      const account = await withCredit(t, k, await newAccount(t, k.sales, { tin: '20918836-0001' }))
      const linked = await rpc<AgentDetail>(t, k.sales.cookie, 'travelAgents/update', {
        agentId: harmattan.id,
        version: harmattan.version,
        billsToAccountId: account.id,
      })
      expect(linked.status, JSON.stringify(linked.data)).toBe(200)
      expect(linked.data.billsTo).toMatchObject({ id: account.id, name: account.name })
      const [event] = await auditFor(t, k.orgId, 'travel_agent.updated', harmattan.id)
      expect(event?.after).toMatchObject({ billsTo: { before: null, after: account.name } })
      const { booked } = await book(k.frontDesk, viStay(), { travelAgentId: harmattan.id })
      expect(booked.status, JSON.stringify(booked.data)).toBe(200)
      const [reservation] = await t.db
        .select()
        .from(reservations)
        .where(eq(reservations.id, booked.data.id))
      expect(reservation?.corporateAccountId).toBeNull()
      const [stay] = await t.db
        .select({ billToAccountId: stays.billToAccountId })
        .from(stays)
        .where(eq(stays.reservationId, booked.data.id))
      expect(stay?.billToAccountId).toBe(account.id)
      // An account that isn't the group's can't be named.
      const refused = await rpc(t, k.sales.cookie, 'travelAgents/update', {
        agentId: harmattan.id,
        version: linked.data.version,
        billsToAccountId: '0190a0a0-0000-7000-8000-00000000dead',
      })
      expect((refused.data as { data?: { code?: string } }).data?.code).toBe(
        'BILLS_TO_ACCOUNT_ARCHIVED',
      )
    })

    it('refuses to archive an account an agent bills to, naming the agent', async () => {
      const agent = await newAgent()
      const account = await newAccount(t, k.sales)
      const linked = await rpc<AgentDetail>(t, k.sales.cookie, 'travelAgents/update', {
        agentId: agent.id,
        version: agent.version,
        billsToAccountId: account.id,
      })
      expect(linked.status, JSON.stringify(linked.data)).toBe(200)
      const archive = () =>
        rpc(t, k.sales.cookie, 'corporate/archive', {
          accountId: account.id,
          reason: 'Agency closed its account',
        })
      const refused = await archive()
      expect((refused.data as { data?: { code?: string } }).data?.code).toBe('ACCOUNT_BILLS_AGENTS')
      expect((refused.data as { message?: string }).message).toBe(
        `${agent.name} bills to ${account.name}. Unlink it on the travel agent first, then archive.`,
      )
      const unlinked = await rpc(t, k.sales.cookie, 'travelAgents/update', {
        agentId: agent.id,
        version: linked.data.version,
        billsToAccountId: null,
      })
      expect(unlinked.status, JSON.stringify(unlinked.data)).toBe(200)
      expect((await archive()).status).toBe(200)
    })

    it('carries the agent and reference on reservation.modified', async () => {
      const { booked } = await book(k.frontDesk, viStay(), {
        travelAgentId: skyline.id,
        agentReference: 'SKY-77001',
      })
      const detail = await detailOf(t, k.frontDesk.cookie, booked.data.id)
      const stay = detail.stays[0]
      if (!stay) throw new Error('no stay')
      const changed = await modify(t, k.frontDesk.cookie, {
        reservationId: detail.id,
        stayId: stay.id,
        version: stay.version,
        arrival: stay.arrival,
        departure: addDays(stay.departure, 1),
        roomTypeId: stay.roomTypeId,
        adults: 2,
        children: 0,
      })
      expect(changed.status, JSON.stringify(changed.data)).toBe(200)
      const [event] = await auditFor(t, k.orgId, 'reservation.modified', detail.id)
      expect(event?.after).toMatchObject({
        travelAgent: { id: skyline.id, name: skyline.name, reference: 'SKY-77001' },
      })
    })

    it('refuses the same reference twice for one agent and hotel, naming the booking', async () => {
      const first = await book(k.frontDesk, viStay(), {
        travelAgentId: skyline.id,
        agentReference: 'SKY-90001',
      })
      const again = await book(k.frontDesk, viStay(), {
        travelAgentId: skyline.id,
        agentReference: 'sky-90001',
      })
      expect(again.booked.status).toBe(409)
      expect(again.booked.data.data?.code).toBe('AGENT_REFERENCE_TAKEN')
      expect(again.booked.data.message).toContain(first.booked.data.number)
      await cancel(t, k.frontDesk.cookie, first.booked.data.id)
      const freed = await book(k.frontDesk, viStay(), {
        travelAgentId: skyline.id,
        agentReference: 'SKY-90001',
      })
      expect(freed.booked.status, JSON.stringify(freed.booked.data)).toBe(200)
    })

    it('names the booking that won when two desks send one reference at once, never a cancelled one', async () => {
      const old = await book(k.frontDesk, viStay(), {
        travelAgentId: skyline.id,
        agentReference: 'SKY-93001',
      })
      await cancel(t, k.frontDesk.cookie, old.booked.data.id)
      const racers = await Promise.all(
        Array.from({ length: 4 }, () =>
          book(k.frontDesk, viStay(), { travelAgentId: skyline.id, agentReference: 'SKY-93001' }),
        ),
      )
      const won = racers.filter((r) => r.booked.status === 200)
      expect(won).toHaveLength(1)
      const winner = won[0]?.booked.data.number ?? ''
      for (const lost of racers.filter((r) => r.booked.status !== 200)) {
        expect(lost.booked.data.data?.code).toBe('AGENT_REFERENCE_TAKEN')
        expect(lost.booked.data.message).toContain(winner)
        expect(lost.booked.data.message).not.toContain(old.booked.data.number)
      }
    })

    it('refuses an agent and an account on one booking, and a reference without an agent', async () => {
      const account = await newAccount(t, k.sales)
      const both = await book(k.frontDesk, viStay(), {
        travelAgentId: skyline.id,
        corporateAccountId: account.id,
      })
      expect(both.booked.status).toBe(400)
      expect(JSON.stringify(both.booked.data)).toContain(
        'Pick a travel agent or a corporate account, not both',
      )
      const loose = await book(
        k.frontDesk,
        { ...viStay(), ratePlanId: k.bar.id },
        { agentReference: 'X1' },
      )
      expect(loose.booked.status).toBe(400)
    })

    it('refuses an agent archived meanwhile, and a late resend of the same booking', async () => {
      const soon = await newAgent()
      await linkAgents(agentNet.id, [skyline.id, soon.id])
      const arrival = fresh()
      const ask = { ...viStay(), arrival, departure: addDays(arrival, 2), adults: 1, children: 0 }
      const quoted = await rpc<StayQuote>(t, k.frontDesk.cookie, 'reservations/quote', {
        ...ask,
        travelAgentId: soon.id,
      })
      await rpc(t, k.sales.cookie, 'travelAgents/archive', { agentId: soon.id })
      const { propertyId: _, ...stayFields } = ask
      const request = {
        idempotencyKey: newId(),
        propertyId: k.vi.id,
        travelAgentId: soon.id,
        guest: COLLINS,
        source: 'phone',
        stays: [{ ...stayFields, quoteHash: quoted.data.quoteHash }],
      }
      for (let attempt = 0; attempt < 2; attempt++) {
        const sent = await rpc(t, k.frontDesk.cookie, 'reservations/create', request)
        expect(sent.status).toBe(409)
        expect(sent.data.data?.code).toBe('AGENT_ARCHIVED')
        expect(sent.data.message).toBe(
          `${soon.name} was archived. Pick another agent or book without one.`,
        )
      }
    })

    it("lists the agent's bookings and totals at the member's hotels only", async () => {
      const agent = await newAgent()
      await linkAgents(agentNet.id, [skyline.id, agent.id])
      const vi1 = await book(k.frontDesk, viStay(), { travelAgentId: agent.id })
      await book(k.frontDesk, viStay(), { travelAgentId: agent.id })
      const ikeja = await book(
        k.owner,
        { propertyId: k.ikeja.id, roomTypeId: k.ikType.id, ratePlanId: k.ikBar.id },
        { travelAgentId: agent.id },
      )
      expect(ikeja.booked.status, JSON.stringify(ikeja.booked.data)).toBe(200)
      const all = await rpc<AgentBookings>(t, k.owner.cookie, 'travelAgents/bookings', {
        agentId: agent.id,
      })
      expect(all.data.totals).toEqual({ bookings: 3, roomNights: 6 })
      expect(all.data.items[0]?.id).toBe(ikeja.booked.data.id)
      const mine = await rpc<AgentBookings>(t, ikejaDesk.cookie, 'travelAgents/bookings', {
        agentId: agent.id,
      })
      expect(mine.data.items.map((row) => row.id)).toEqual([ikeja.booked.data.id])
      expect(mine.data.totals).toEqual({ bookings: 1, roomNights: 2 })
      const viOnly = await rpc(t, ikejaDesk.cookie, 'travelAgents/bookings', {
        agentId: agent.id,
        propertyId: k.vi.id,
      })
      expect(viOnly.status).toBe(404)
      await cancel(t, k.frontDesk.cookie, vi1.booked.data.id)
      const live = await rpc<AgentBookings>(t, k.owner.cookie, 'travelAgents/bookings', {
        agentId: agent.id,
        propertyId: k.vi.id,
        status: 'confirmed',
      })
      expect(live.data.totals).toEqual({ bookings: 1, roomNights: 2 })
      const listed = await rpc<AgentList>(t, ikejaDesk.cookie, 'travelAgents/list', {
        q: agent.name,
      })
      expect(listed.data.items[0]?.bookings).toBe(1)
      const [row] = await t.db
        .select({ agent: reservations.travelAgentId })
        .from(reservations)
        .where(eq(reservations.id, vi1.booked.data.id))
      expect(row?.agent).toBe(agent.id)
    })
  })
})
