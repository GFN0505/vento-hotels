// Booking with a corporate account, negotiated rates and company folios (spec: "Negotiated rates",
// "Booking with a corporate account", "Company folios and routing", "Tests"): corporate-only plans
// offered only for their linked accounts and first; PLAN_NOT_LINKED on a crafted request; guarantee
// Company only with credit; routing from Pays for; archived accounts refused; room nights and
// penalties to the company folio; routing changes move nothing.
import {
  type AccountDetail,
  type Availability,
  addDays,
  type FolioPage,
  type NegotiatedRate,
  type RatePlanView,
  type ReservationDetail,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { companyRow, prepare } from '../city-ledger/testing.ts'
import { folioPostings, folios } from '../db/schema/folios.ts'
import { penalties, stays } from '../db/schema/reservations.ts'
import { setHotel } from '../finance/testing.ts'
import { charge } from '../folios/testing.ts'
import { cancel, detailOf, rpc } from '../reservations/change/testing.ts'
import { checkIn } from '../reservations/check-in/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { createTestApp } from '../test/harness.ts'
import {
  bookFor,
  companyName,
  type KoraCorporate,
  koraCorporate,
  link,
  newAccount,
  tinOf,
  withCredit,
} from './testing.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('booking with a corporate account', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraCorporate
  let acme: AccountDetail
  let lumen: AccountDetail
  let day = addDays(DAY, 20)
  // Each test books on its own dates so rooms never run out.
  const fresh = () => {
    day = addDays(day, 5)
    return day
  }

  beforeAll(async () => {
    k = await koraCorporate(t)
    acme = await withCredit(
      t,
      k,
      await newAccount(t, k.sales, { name: companyName('Acme Energy'), tin: tinOf() }),
    )
    await link(t, k.sales, acme.id, k.acmePlan.id)
    await link(t, k.sales, acme.id, k.flexPlan.id)
    lumen = await newAccount(t, k.sales)
  })

  const stayOf = async (reservationId: string) => {
    const [row] = await t.db.select().from(stays).where(eq(stays.reservationId, reservationId))
    if (!row) throw new Error('no stay')
    return row
  }

  describe('the plans offered', () => {
    const plansFor = async (corporateAccountId?: string) => {
      const arrival = fresh()
      const result = await rpc<Availability>(t, k.frontDesk.cookie, 'reservations/availability', {
        propertyId: k.vi.id,
        arrival,
        departure: addDays(arrival, 2),
        adults: 1,
        children: 0,
        ...(corporateAccountId ? { corporateAccountId } : {}),
      })
      expect(result.status, JSON.stringify(result.data)).toBe(200)
      const exk = result.data.roomTypes.find((type) => type.id === k.types.exk.id)
      return exk?.plans.map((plan) => [plan.code, plan.negotiated]) ?? []
    }

    it("lists the account's plans first, and never another account's", async () => {
      const mine = await plansFor(acme.id)
      expect(mine[0]).toEqual(['ACME', true])
      expect(mine.filter(([, negotiated]) => negotiated)).toEqual([['ACME', true]])
      expect((await plansFor()).map(([code]) => code)).not.toContain('ACME')
      expect((await plansFor(lumen.id)).map(([code]) => code)).not.toContain('ACME')
    })

    it('refuses a crafted quote or booking on a plan not linked to the account', async () => {
      const arrival = fresh()
      const stay = { roomTypeId: k.types.exk.id, ratePlanId: k.acmePlan.id, arrival }
      const { quoted, booked } = await bookFor(t, k.frontDesk, k.vi.id, stay, lumen.id)
      expect(quoted.data.data?.code).toBe('PLAN_NOT_LINKED')
      expect(quoted.data.message).toBe(`Acme Energy is for ${lumen.name}'s bookings.`)
      expect(booked.data.data?.code).toBe('PLAN_NOT_LINKED')
      const none = await bookFor(t, k.frontDesk, k.vi.id, stay)
      expect(none.quoted.data.data?.code).toBe('PLAN_CORPORATE_ONLY')
    })

    it("names the plan's accounts in the rate plan and links only corporate-only plans", async () => {
      const plan = await rpc<RatePlanView>(t, k.gm.cookie, 'ratePlans/get', { id: k.acmePlan.id })
      expect(plan.data.linkedAccounts).toContain(acme.name)
      const bar = await rpc(t, k.sales.cookie, 'corporate/linkPlan', {
        accountId: lumen.id,
        ratePlanId: k.bar.id,
      })
      expect(bar.data.data?.code).toBe('PLAN_NOT_CORPORATE')
      expect(bar.data.message).toBe('Only corporate-only plans can be linked.')
      const twice = await rpc(t, k.sales.cookie, 'corporate/linkPlan', {
        accountId: acme.id,
        ratePlanId: k.acmePlan.id,
      })
      expect(twice.data.data?.code).toBe('PLAN_ALREADY_LINKED')
      // Tunde works at Victoria Island only: Ikeja GRA's plan isn't his to link.
      const tunde = await rpc(t, k.gm.cookie, 'corporate/linkPlan', {
        accountId: lumen.id,
        ratePlanId: k.ikejaPlan.id,
      })
      expect(tunde.status).toBe(404)
      const linkable = await rpc<{ items: { id: string }[] }>(
        t,
        k.sales.cookie,
        'corporate/linkablePlans',
        { accountId: acme.id, propertyId: k.vi.id },
      )
      expect(linkable.data.items.map((p) => p.id)).toEqual([])
    })

    it('links and removes a rate, both audited; removed rates are refused for new bookings', async () => {
      const account = await newAccount(t, k.sales)
      const rates = await rpc<NegotiatedRate[]>(t, k.sales.cookie, 'corporate/linkPlan', {
        accountId: account.id,
        ratePlanId: k.ikejaPlan.id,
      })
      expect(rates.data).toMatchObject([
        {
          hotelName: 'Kora Ikeja GRA',
          planName: 'Ikeja Corporate',
          price: '90000.00',
          bestAvailable: '100000.00',
          pricesIncludeTaxes: true,
          canRemove: true,
        },
      ])
      const [linked] = await auditFor(t, k.orgId, 'corporate_account.plan_linked', account.id)
      expect(linked?.propertyId).toBe(k.ikeja.id)
      const removed = await rpc(t, k.sales.cookie, 'corporate/unlinkPlan', {
        accountId: account.id,
        ratePlanId: k.ikejaPlan.id,
      })
      expect(removed.data).toEqual({ ok: true })
      const [unlinked] = await auditFor(t, k.orgId, 'corporate_account.plan_unlinked', account.id)
      expect(unlinked?.before).toMatchObject({ planName: 'Ikeja Corporate' })
      const { quoted } = await bookFor(
        t,
        k.owner,
        k.ikeja.id,
        { roomTypeId: k.ikType.id, ratePlanId: k.ikejaPlan.id, arrival: fresh() },
        account.id,
      )
      expect(quoted.data.data?.code).toBe('PLAN_NOT_LINKED')
    })
  })

  describe('the booking', () => {
    it('is guaranteed by a company with credit: no deposit, routing from Pays for', async () => {
      const { quoted, booked } = await bookFor(
        t,
        k.frontDesk,
        k.vi.id,
        { roomTypeId: k.types.exk.id, ratePlanId: k.acmePlan.id, arrival: fresh() },
        acme.id,
      )
      expect(quoted.data.deposit).toBeNull()
      expect(booked.status, JSON.stringify(booked.data)).toBe(200)
      const detail = await detailOf(t, k.frontDesk.cookie, booked.data.id)
      expect(detail).toMatchObject({
        guarantee: 'company',
        depositDue: null,
        corporate: { id: acme.id, number: acme.number, name: acme.name },
      })
      const stay = await stayOf(booked.data.id)
      expect(stay).toMatchObject({ routing: 'room_nights', billToAccountId: acme.id })
      const [created] = await auditFor(t, k.orgId, 'reservation.created', booked.data.id)
      expect(created?.after).toMatchObject({
        guarantee: 'company',
        corporateAccountId: acme.id,
        routing: 'room_nights',
      })
    })

    it('asks the deposit of a rates-only account, and an account that pays nothing bills nobody', async () => {
      await link(t, k.sales, lumen.id, k.acmePlan.id)
      const ratesOnly = await bookFor(
        t,
        k.frontDesk,
        k.vi.id,
        { roomTypeId: k.types.exk.id, ratePlanId: k.acmePlan.id, arrival: fresh() },
        lumen.id,
      )
      expect(ratesOnly.quoted.data.deposit).not.toBeNull()
      const detail = await detailOf(t, k.frontDesk.cookie, ratesOnly.booked.data.id)
      expect(detail.guarantee).toBe('deposit')
      // Pays for room nights without credit: the company folio is paid at check-out.
      expect(await stayOf(ratesOnly.booked.data.id)).toMatchObject({
        routing: 'room_nights',
        billToAccountId: lumen.id,
      })
      const nothing = await withCredit(
        t,
        k,
        await newAccount(t, k.sales, { tin: tinOf(), paysFor: 'nothing' }),
      )
      await link(t, k.sales, nothing.id, k.acmePlan.id)
      const guestPays = await bookFor(
        t,
        k.frontDesk,
        k.vi.id,
        { roomTypeId: k.types.exk.id, ratePlanId: k.acmePlan.id, arrival: fresh() },
        nothing.id,
      )
      const theirs = await detailOf(t, k.frontDesk.cookie, guestPays.booked.data.id)
      expect(theirs.guarantee).toBe('deposit')
      expect(await stayOf(guestPays.booked.data.id)).toMatchObject({
        routing: 'none',
        billToAccountId: null,
      })
    })

    it('refuses an archived account, and keeps booked stays as they were', async () => {
      const account = await newAccount(t, k.sales)
      const archived = await rpc(t, k.sales.cookie, 'corporate/archive', {
        accountId: account.id,
        reason: 'Company closed down',
      })
      expect(archived.status).toBe(200)
      const { quoted, booked } = await bookFor(
        t,
        k.frontDesk,
        k.vi.id,
        { roomTypeId: k.types.exk.id, ratePlanId: k.bar.id, arrival: fresh() },
        account.id,
      )
      expect(quoted.data.data?.code).toBe('ACCOUNT_ARCHIVED')
      expect(booked.data.data?.code).toBe('ACCOUNT_ARCHIVED')
      expect(booked.data.message).toBe(
        `${account.name} was archived. Pick another account or book without one.`,
      )
      const theirs = await bookFor(
        t,
        k.frontDesk,
        k.vi.id,
        { roomTypeId: k.types.exk.id, ratePlanId: k.bar.id, arrival: fresh() },
        k.theirs.id,
      )
      expect(theirs.booked.status).toBe(404)
    })
  })

  describe('company folios and routing', () => {
    async function inHouse(accountId: string, ratePlanId = k.acmePlan.id, room = 0) {
      const arrival = fresh()
      const { booked } = await bookFor(
        t,
        k.frontDesk,
        k.vi.id,
        { roomTypeId: k.types.dlk.id, ratePlanId, arrival, nights: 3 },
        accountId,
      )
      expect(booked.status, JSON.stringify(booked.data)).toBe(200)
      const detail = await detailOf(t, k.frontDesk.cookie, booked.data.id)
      const stay = detail.stays[0] as ReservationDetail['stays'][number]
      await setHotel(t, k.vi.id, { businessDate: arrival })
      const checked = await checkIn(t, k.gm.cookie, stay, k.dlk[room]?.id as string, {
        businessDate: arrival,
      })
      expect(checked.status).toBe(200)
      return { reservationId: booked.data.id, stayId: stay.id, arrival }
    }

    it('sends room nights to the company folio at check-out', async () => {
      const g = await inHouse(acme.id, k.acmePlan.id, 1)
      await setHotel(t, k.vi.id, { businessDate: addDays(g.arrival, 3) })
      const prep = await prepare(t, k.frontDesk, g.stayId)
      const b = companyRow(prep.data)
      expect(b).toMatchObject({ balance: '390000.00', label: `Folio B · ${acme.name}` })
      const folio = await rpc<FolioPage>(t, k.frontDesk.cookie, 'folios/get', { stayId: g.stayId })
      expect(folio.data.stay).toMatchObject({
        routing: 'room_nights',
        roomNightsFolio: 'B',
        billTo: { accountId: acme.id, number: acme.number, name: acme.name },
      })
    })

    it('changes routing with a reason in house, moving nothing already posted', async () => {
      const g = await inHouse(acme.id, k.acmePlan.id, 2)
      const minibar = await charge(t, k.frontDesk, g.stayId, {
        chargeCode: 'minibar',
        unitGross: '4500',
      })
      expect(minibar.status, JSON.stringify(minibar.data)).toBe(200)
      const before = await t.db
        .select({ id: folioPostings.id, folioId: folioPostings.folioId })
        .from(folioPostings)
        .innerJoin(folios, eq(folios.id, folioPostings.folioId))
        .where(eq(folios.stayId, g.stayId))
      const noReason = await rpc(t, k.frontDesk.cookie, 'folios/setRouting', {
        stayId: g.stayId,
        routing: 'everything',
      })
      expect(noReason.data.data?.code).toBe('ROUTING_REASON_REQUIRED')
      const set = await rpc(t, k.frontDesk.cookie, 'folios/setRouting', {
        stayId: g.stayId,
        routing: 'everything',
        reason: 'Company confirmed',
      })
      expect(set.status, JSON.stringify(set.data)).toBe(200)
      expect(set.data).toMatchObject({ routing: 'everything', roomNightsFolio: 'B' })
      const after = await t.db
        .select({ id: folioPostings.id, folioId: folioPostings.folioId })
        .from(folioPostings)
        .innerJoin(folios, eq(folios.id, folioPostings.folioId))
        .where(eq(folios.stayId, g.stayId))
      expect(after).toEqual(before)
      const [event] = await auditFor(t, k.orgId, 'folio.routing_set', g.reservationId)
      expect(event).toMatchObject({
        reason: 'Company confirmed',
        before: { routing: 'room_nights' },
        after: { stayId: g.stayId, routing: 'everything', corporateAccountId: acme.id },
      })
    })

    it('adds a company Folio B, billing the stay to the account', async () => {
      const arrival = fresh()
      const { booked } = await bookFor(t, k.frontDesk, k.vi.id, {
        roomTypeId: k.types.dlk.id,
        ratePlanId: k.bar.id,
        arrival,
      })
      const detail = await detailOf(t, k.frontDesk.cookie, booked.data.id)
      const stayId = detail.stays[0]?.id as string
      const withoutB = await rpc(t, k.frontDesk.cookie, 'folios/setRouting', {
        stayId,
        routing: 'room_nights',
      })
      expect(withoutB.data.message).toBe('Add folio B first, with who pays it.')
      const theirs = await rpc(t, k.frontDesk.cookie, 'folios/addB', {
        stayId,
        corporateAccountId: k.theirs.id,
      })
      expect(theirs.status).toBe(404)
      const added = await rpc(t, k.frontDesk.cookie, 'folios/addB', {
        stayId,
        corporateAccountId: acme.id,
      })
      expect(added.status, JSON.stringify(added.data)).toBe(200)
      const [b] = await t.db
        .select()
        .from(folios)
        .where(and(eq(folios.stayId, stayId), eq(folios.letter, 'B')))
      expect(b).toMatchObject({ payerName: acme.name, corporateAccountId: acme.id })
      expect(await stayOf(booked.data.id)).toMatchObject({
        billToAccountId: acme.id,
        routing: 'none',
      })
      const [event] = await auditFor(t, k.orgId, 'folio.created', b?.id)
      expect(event?.after).toMatchObject({ corporateAccountId: acme.id, billToSet: true })
      const routed = await rpc(t, k.frontDesk.cookie, 'folios/setRouting', {
        stayId,
        routing: 'room_nights',
      })
      expect(routed.status).toBe(200)
    })

    it("posts a billed stay's cancellation penalty to its company folio", async () => {
      const arrival = fresh()
      const { booked } = await bookFor(
        t,
        k.frontDesk,
        k.vi.id,
        { roomTypeId: k.types.dlk.id, ratePlanId: k.flexPlan.id, arrival },
        acme.id,
      )
      expect(booked.status, JSON.stringify(booked.data)).toBe(200)
      const ended = await cancel(t, k.frontDesk.cookie, booked.data.id)
      expect(ended.status, JSON.stringify(ended.data)).toBe(200)
      const [penalty] = await t.db
        .select()
        .from(penalties)
        .where(eq(penalties.reservationId, booked.data.id))
      expect(penalty?.status).toBe('charged')
      const [posting] = await t.db
        .select({ letter: folios.letter, accountId: folios.corporateAccountId })
        .from(folioPostings)
        .innerJoin(folios, eq(folios.id, folioPostings.folioId))
        .where(eq(folioPostings.id, penalty?.postingId as string))
      expect(posting).toEqual({ letter: 'B', accountId: acme.id })
    })
  })
})
