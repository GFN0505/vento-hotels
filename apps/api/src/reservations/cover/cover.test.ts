// Check-in needs the stay covered (spec: stage-1-stay-covered.md, "Tests"), against the test database
// through the real HTTP flow. Kora Victoria Island, business date 25 Nov 2026, live: Chiamaka (front
// desk, no `stay.pay_later`) checks guests in; Tunde (GM) and Kunle (finance) approve Pay later.
import type { AccountDetail, CheckInPrepare, ReservationDetail } from '@vento/shared'
import { addDays, newId } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor, PINS } from '../../approvals/testing.ts'
import {
  bookFor,
  companyName,
  type KoraCorporate,
  koraCorporate,
  link,
  newAccount,
  tinOf,
  withCredit,
} from '../../corporate/testing.ts'
import { approvals } from '../../db/schema/approvals.ts'
import { stays } from '../../db/schema/reservations.ts'
import { setHotel } from '../../finance/testing.ts'
import { charge, nextRrn, openShift, take } from '../../folios/testing.ts'
import { createTestApp, PASSWORD } from '../../test/harness.ts'
import { bookStay, detailOf, fieldsOf, modify, rpc } from '../change/testing.ts'
import { checkIn, upload } from '../check-in/testing.ts'
import { DAY } from '../testing.ts'

const url = process.env.TEST_DATABASE_URL
const KUNLE_PIN = '2671'

describe.skipIf(!url)('check-in needs the stay covered', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraCorporate
  let jrs: { id: string }[]
  let stq: { id: string }[]
  let next = 0
  let nextStq = 0
  const room = () => {
    const found = jrs[next++]
    if (!found) throw new Error('out of Junior Suites')
    return found.id
  }
  // An arrival tonight, 2 nights, nothing paid (Junior Suite; Standard Queen for the changes).
  const arrival = (nights = 2, type: 'jrs' | 'stq' | 'exk' = 'jrs') =>
    bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types[type].id,
      ratePlanId: k.bar.id,
      arrival: DAY,
      departure: addDays(DAY, nights),
    })
  const prepare = (stayId: string, who = k.frontDesk) =>
    rpc<CheckInPrepare>(t, who.cookie, 'checkIn/prepare', { stayId })
  // Chiamaka on FD-VI-01, nothing but what the test gives.
  const checkInAs = async (
    stay: { id: string; version: number },
    roomId: string,
    extra: Record<string, unknown> = {},
    who = k.frontDesk,
  ) => {
    const photo = await upload(t, who.cookie, k.vi.id)
    return checkIn(t, who.cookie, stay, roomId, {
      businessDate: DAY,
      payLater: undefined,
      idDocument: { kind: 'uploaded', documentId: photo.data.id },
      ...extra,
    })
  }
  const askHere = (target: Record<string, unknown>, approverMemberId: string, pin: string) =>
    rpc<{ id: string; value: string; status: string }>(
      t,
      `${k.frontDesk.cookie}; ${k.deviceCookie}`,
      'approvals/approveHere',
      {
        kind: 'pay_later',
        payLater: target,
        idempotencyKey: newId(),
        approverMemberId,
        pin,
      },
    )
  // Chiamaka signed in with her PIN on FD-VI-01 (a registered shared device).
  const pinSession = async () => {
    const response = await t.call('/api/auth/device/pin-sign-in', {
      cookie: k.deviceCookie,
      body: { memberId: k.frontDesk.memberId, pin: PINS.chiamaka },
    })
    const session =
      response.headers
        .getSetCookie()
        .find((c) => c.startsWith('better-auth.session_token'))
        ?.split(';')[0] ?? ''
    return { ...k.frontDesk, cookie: `${session}; ${k.deviceCookie}` }
  }
  const stayStatus = async (id: string) =>
    (await t.db.select({ status: stays.status }).from(stays).where(eq(stays.id, id)))[0]?.status

  beforeAll(async () => {
    k = await koraCorporate(t)
    jrs = (
      await import('../../tape-chart/testing.ts').then((m) =>
        m.roomsOf(t, k.owner.cookie, k.vi.id, k.types.jrs.id),
      )
    ).map((r) => ({ id: r.id }))
    stq = (
      await import('../../tape-chart/testing.ts').then((m) =>
        m.roomsOf(t, k.owner.cookie, k.vi.id, k.types.stq.id),
      )
    ).map((r) => ({ id: r.id }))
    await openShift(t, k, k.frontDesk)
    // Kunle (finance) approves Pay later too: he needs a PIN.
    const pin = await t.rpc<{ message?: string }>(k.finance.cookie, 'pins/set', {
      pin: KUNLE_PIN,
      password: PASSWORD,
    })
    if (pin.status !== 200) throw new Error(`pin failed: ${pin.data.message}`)
  })

  it('refuses a stay with nothing paid, with the amount, and saves nothing', async () => {
    const b = await arrival()
    const r = room()
    const prepared = await prepare(b.stay.id)
    const cover = prepared.data.cover
    expect(cover).toMatchObject({ covered: false, received: '0.00', company: null })
    expect(cover?.notCovered).toBe(cover?.total)
    expect(prepared.data.can).toMatchObject({ takePayment: true, payLater: false })
    const refused = await checkInAs(b.stay, r)
    expect(refused.status).toBe(409)
    expect(refused.data.data).toMatchObject({ code: 'NOT_COVERED', amount: cover?.notCovered })
    expect(refused.data.message).toMatch(/not covered yet\. Take a payment, or ask a GM or finance/)
    expect(await stayStatus(b.stay.id)).toBe('confirmed')
    // A reason alone isn't Pay later for the front desk.
    const reasonOnly = await checkInAs(b.stay, r, {
      payLater: { reason: 'Pays at check-out' },
    })
    expect(reasonOnly.data.data?.code).toBe('PAY_LATER_APPROVAL_REQUIRED')
  })

  it('checks in once a payment covers the stay, with the cover in the audit', async () => {
    const b = await arrival()
    const r = room()
    const total = (await prepare(b.stay.id)).data.cover?.total ?? ''
    const paid = await take(t, k.frontDesk, b.stay.id, [
      { method: 'pos_terminal', amount: total, posTerminalId: k.terminal.id, reference: nextRrn() },
    ])
    expect(paid.status).toBe(200)
    expect((await prepare(b.stay.id)).data.cover).toMatchObject({ covered: true, received: total })
    const done = await checkInAs(b.stay, r)
    expect(done.status).toBe(200)
    const [event] = await auditFor(t, k.orgId, 'stay.checked_in', b.id)
    expect(event?.after).toMatchObject({
      cover: { total, received: total, notCovered: '0.00', payLater: null },
    })
  })

  it('shows on Arrivals the cover the sheet works out (one batched read for the list)', async () => {
    const b = await arrival(2, 'exk')
    await take(t, k.frontDesk, b.stay.id, [{ method: 'cash', amount: '40000' }])
    const sheet = (await prepare(b.stay.id)).data.cover
    const list = await rpc<{ items: { stayId: string; cover: { notCovered: string } | null }[] }>(
      t,
      k.frontDesk.cookie,
      'frontDesk/list',
      { propertyId: k.vi.id, tab: 'arrivals' },
    )
    const row = list.data.items.find((r) => r.stayId === b.stay.id)
    expect(row?.cover).toEqual({ notCovered: sheet?.notCovered, companyName: null })
  })

  it("doesn't count a typed transfer until it is confirmed", async () => {
    const b = await arrival()
    const r = room()
    const total = (await prepare(b.stay.id)).data.cover?.total ?? ''
    const typed = await take(t, k.frontDesk, b.stay.id, [
      {
        method: 'bank_transfer',
        amount: total,
        reference: `INB${newId().slice(-10).replace(/-/g, '')}`,
      },
    ])
    const paymentId = typed.data.payments[0]?.id ?? ''
    const before = (await prepare(b.stay.id)).data.cover
    expect(before).toMatchObject({ covered: false, received: '0.00' })
    expect(before?.unconfirmed).toMatchObject([
      { paymentId, amount: total, byName: 'Chiamaka Eze' },
    ])
    expect((await checkInAs(b.stay, r)).data.data?.code).toBe('NOT_COVERED')
    // Ask to confirm: Tunde confirms it from his inbox.
    const asked = await rpc<{ id: string }>(t, k.frontDesk.cookie, 'approvals/request', {
      kind: 'transfer_confirmation',
      transfer: { paymentId },
      idempotencyKey: newId(),
      approverMemberId: k.gm.memberId,
    })
    const approved = await rpc(t, k.gm.cookie, 'approvals/approve', {
      id: asked.data.id,
      pin: PINS.tunde,
    })
    expect(approved.status).toBe(200)
    const after = (await prepare(b.stay.id)).data.cover
    expect(after, JSON.stringify(after)).toMatchObject({ covered: true, unconfirmed: [] })
    expect(after?.payments[0]).toMatchObject({ method: 'bank_transfer', how: 'confirmed' })
    expect((await checkInAs(b.stay, r)).status).toBe(200)
  })

  describe('Pay later', () => {
    it('is approved by a GM with his PIN, used once inside the check-in, and reported', async () => {
      const b = await arrival()
      const r = room()
      const notCovered = (await prepare(b.stay.id)).data.cover?.notCovered ?? ''
      const target = {
        when: 'check_in',
        stayId: b.stay.id,
        version: b.stay.version,
        reason: 'Pays at check-out',
      }
      const approved = await askHere(target, k.gm.memberId, PINS.tunde)
      expect(approved.status).toBe(200)
      expect(approved.data.status).toBe('approved')
      expect(Number(approved.data.value)).toBe(Number(notCovered))
      // Bound to the reason.
      const otherReason = await checkInAs(b.stay, r, {
        payLater: { reason: 'Company will pay', approvalId: approved.data.id },
      })
      expect(otherReason.data.data?.code).toBe('APPROVAL_NOT_MATCHING')
      const done = await checkInAs(b.stay, r, {
        payLater: { reason: 'Pays at check-out', approvalId: approved.data.id },
      })
      expect(done.status).toBe(200)
      const [used] = await t.db.select().from(approvals).where(eq(approvals.id, approved.data.id))
      expect(used?.usedAt).not.toBeNull()
      const [event] = await auditFor(t, k.orgId, 'stay.pay_later_used', b.id)
      expect(event?.after).toMatchObject({
        when: 'check_in',
        amount: notCovered,
        approverName: 'Tunde Bello',
        own: false,
        requesterName: 'Chiamaka Eze',
        exception: 'pay_later',
        liveProperty: true,
      })
      expect(event?.reason).toBe('Pays at check-out')
      const [checkedIn] = await auditFor(t, k.orgId, 'stay.checked_in', b.id)
      expect(checkedIn?.after).toMatchObject({
        cover: { notCovered, payLater: { amount: notCovered, approverName: 'Tunde Bello' } },
      })
      const list = await rpc<{ items: { stayId: string; inHouseCover: string | null }[] }>(
        t,
        k.frontDesk.cookie,
        'frontDesk/list',
        { propertyId: k.vi.id, tab: 'in_house' },
      )
      expect(list.data.items.find((r) => r.stayId === b.stay.id)?.inHouseCover).toBe('pay_later')
    })

    it('needs a GM or finance, never yourself', async () => {
      const b = await arrival()
      const r = room()
      const target = {
        when: 'check_in',
        stayId: b.stay.id,
        version: 1,
        reason: 'Pays at check-out',
      }
      const sade = await askHere(target, k.sade.memberId, PINS.sade)
      expect(sade.data.data?.code).toBe('APPROVER_NOT_ELIGIBLE')
      const self = await askHere(target, k.frontDesk.memberId, PINS.chiamaka)
      expect(self.data.data?.code).toBe('SELF_APPROVAL')
      // The list of approvers: GM, finance, group admin, owner.
      const approvers = await rpc<{
        approvers: { memberId: string; name: string; role: string }[]
      }>(t, `${k.frontDesk.cookie}; ${k.deviceCookie}`, 'approvals/approvers', {
        kind: 'pay_later',
        payLater: target,
      })
      expect(approvers.data.approvers.map((a) => a.name)).toEqual(
        expect.arrayContaining(['Tunde Bello', 'Kunle Ade']),
      )
      expect(approvers.data.approvers.map((a) => a.name)).not.toContain('Sade Bakare')
      // The requester is left out of the list (excluded), as well as refused.
      expect(approvers.data.approvers.map((a) => a.memberId)).not.toContain(k.frontDesk.memberId)
      expect(approvers.data.approvers[0]?.name).toBe('Tunde Bello')
      // A GM checks in on his own permission, with a reason: still an exception.
      const own = await checkInAs(
        b.stay,
        r,
        { payLater: { reason: 'Guest paying by transfer shortly' } },
        k.gm,
      )
      expect(own.status).toBe(200)
      const [event] = await auditFor(t, k.orgId, 'stay.pay_later_used', b.id)
      expect(event?.after).toMatchObject({ own: true, approverName: null, exception: 'pay_later' })
    })

    it('is used for less after a part payment, and asks again when more is now not covered', async () => {
      const b = await arrival()
      const r = room()
      const notCovered = (await prepare(b.stay.id)).data.cover?.notCovered ?? '0'
      const reason = 'Pays at check-out'
      const approved = await askHere(
        { when: 'check_in', stayId: b.stay.id, version: b.stay.version, reason },
        k.finance.memberId,
        KUNLE_PIN,
      )
      expect(approved.status, JSON.stringify(approved.data)).toBe(200)
      // A charge posted since: more than approved.
      await charge(t, k.frontDesk, b.stay.id, { unitGross: '5000' })
      const stale = await checkInAs(b.stay, r, {
        payLater: { reason, approvalId: approved.data.id },
      })
      expect(stale.data.data).toMatchObject({
        code: 'PAY_LATER_APPROVAL_STALE',
        approved: notCovered,
      })
      // A part payment brings it under the approval: used for the lower amount.
      await take(t, k.frontDesk, b.stay.id, [{ method: 'cash', amount: '50000' }])
      const done = await checkInAs(b.stay, r, {
        payLater: { reason, approvalId: approved.data.id },
      })
      expect(done.status).toBe(200)
      const [event] = await auditFor(t, k.orgId, 'stay.pay_later_used', b.id)
      expect(event?.after).toMatchObject({ approverName: 'Kunle Ade' })
      const used = event?.after as { amount: string } | undefined
      expect(Number(used?.amount)).toBeLessThan(Number(notCovered))
    })
  })

  it("keeps another group's stays and approvals out of reach", async () => {
    const b = await arrival()
    const seen = await rpc(t, k.other.cookie, 'checkIn/prepare', { stayId: b.stay.id })
    expect(seen.status).toBe(404)
    const asked = await rpc(t, k.other.cookie, 'approvals/approvers', {
      kind: 'pay_later',
      payLater: { when: 'check_in', stayId: b.stay.id, version: 1, reason: 'Pays at check-out' },
    })
    expect(asked.status).toBe(404)
  })

  it("refuses a body that only says it's offline; accepts a real outbox replay and reports it", async () => {
    const b = await arrival()
    const r = room()
    // A password session online, then a PIN session with a fresh time: held to the rule.
    const online = await checkInAs(b.stay, r, { source: 'offline' })
    expect(online.data.data?.code).toBe('NOT_COVERED')
    const pin = await pinSession()
    const fresh = await checkInAs(b.stay, r, { source: 'offline' }, pin)
    expect(fresh.data.data?.code).toBe('NOT_COVERED')
    // Made on FD-VI-01 ten minutes ago, sent now by the outbox.
    const done = await checkInAs(
      b.stay,
      r,
      { source: 'offline', occurredAt: new Date(Date.now() - 10 * 60_000).toISOString() },
      await pinSession(),
    )
    expect(done.status, JSON.stringify(done.data)).toBe(200)
    const [event] = await auditFor(t, k.orgId, 'stay.not_covered', b.id)
    expect(event?.after).toMatchObject({
      cause: 'offline_sync',
      exception: 'not_covered',
      liveProperty: true,
    })
    const list = await rpc<{ items: { stayId: string; inHouseCover: string | null }[] }>(
      t,
      k.frontDesk.cookie,
      'frontDesk/list',
      { propertyId: k.vi.id, tab: 'in_house' },
    )
    expect(list.data.items.find((r) => r.stayId === b.stay.id)?.inHouseCover).toBe('not_covered')
  })

  describe('a change to an in-house stay', () => {
    const inHouse = async () => {
      const b = await arrival(1, 'stq')
      const total = (await prepare(b.stay.id)).data.cover?.total ?? ''
      await take(t, k.frontDesk, b.stay.id, [{ method: 'cash', amount: total }])
      const done = await checkInAs(b.stay, (stq[nextStq++] as { id: string }).id)
      expect(done.status).toBe(200)
      const detail = await detailOf(t, k.frontDesk.cookie, b.id)
      return { ...b, detail, stay: detail.stays[0] as ReservationDetail['stays'][number] }
    }

    it('needs the extra night covered, or Pay later', async () => {
      const g = await inHouse()
      const fields = fieldsOf(
        { id: g.id, number: g.number, stay: g.stay, detail: g.detail },
        { departure: addDays(DAY, 2) },
      )
      const quoted = await rpc<{ cover: { notCovered: string } | null }>(
        t,
        k.frontDesk.cookie,
        'reservations/quoteChange',
        fields,
      )
      expect(quoted.data.cover?.notCovered).not.toBe('0.00')
      const refused = await modify(t, k.frontDesk.cookie, fields)
      expect(refused.data.data?.code).toBe('NOT_COVERED')
      const approved = await askHere(
        {
          when: 'change',
          change: { ...fields, idempotencyKey: newId() },
          reason: 'Pays at check-out',
        },
        k.gm.memberId,
        PINS.tunde,
      )
      expect(approved.status, JSON.stringify(approved.data)).toBe(200)
      expect(Number(approved.data.value)).toBe(Number(quoted.data.cover?.notCovered))
      const saved = await modify(t, k.frontDesk.cookie, fields, {
        payLater: { reason: 'Pays at check-out', approvalId: approved.data.id },
      })
      expect(saved.status).toBe(200)
      const events = await auditFor(t, k.orgId, 'stay.pay_later_used', g.id)
      expect(events.at(-1)?.after).toMatchObject({ when: 'change', approverName: 'Tunde Bello' })
    })

    it("night audit's Extend of a departure still in the room saves, and is reported", async () => {
      const g = await inHouse()
      // Past midnight: the guest due out today is still in the room.
      await setHotel(t, k.vi.id, { businessDate: addDays(DAY, 1) })
      try {
        const detail = await detailOf(t, k.frontDesk.cookie, g.id)
        const stay = detail.stays[0] as ReservationDetail['stays'][number]
        const fields = fieldsOf(
          { id: g.id, number: g.number, stay, detail },
          { departure: addDays(DAY, 2) },
        )
        // reservations.modify takes no audit source: a desk member can't ask for the fallback.
        const crafted = await modify(t, k.frontDesk.cookie, fields, { source: 'night_audit' })
        expect(crafted.status).toBe(400)
        const plain = await modify(t, k.frontDesk.cookie, fields)
        expect(plain.data.data?.code).toBe('NOT_COVERED')
        // The audit's own Extend (nightAudit.extend) saves it and reports it.
        const quoted = await rpc<{ changeHash: string }>(
          t,
          k.frontDesk.cookie,
          'reservations/quoteChange',
          fields,
        )
        const extended = await rpc(t, k.frontDesk.cookie, 'nightAudit/extend', {
          idempotencyKey: newId(),
          ...fields,
          changeHash: quoted.data.changeHash,
        })
        expect(extended.status, JSON.stringify(extended.data)).toBe(200)
        const [event] = await auditFor(t, k.orgId, 'stay.not_covered', g.id)
        expect(event?.after).toMatchObject({
          cause: 'night_audit_extend',
          exception: 'not_covered',
        })
      } finally {
        await setHotel(t, k.vi.id, { businessDate: DAY })
      }
    })
  })

  describe('company cover', () => {
    let acme: AccountDetail
    const companyArrival = async (accountId: string) => {
      const { booked } = await bookFor(
        t,
        k.frontDesk,
        k.vi.id,
        { roomTypeId: k.types.dlk.id, ratePlanId: k.acmePlan.id, arrival: DAY, nights: 2 },
        accountId,
      )
      expect(booked.status, JSON.stringify(booked.data)).toBe(200)
      const detail = await detailOf(t, k.frontDesk.cookie, booked.data.id)
      return { id: booked.data.id, stay: detail.stays[0] as ReservationDetail['stays'][number] }
    }

    beforeAll(async () => {
      acme = await withCredit(
        t,
        k,
        await newAccount(t, k.sales, { name: companyName('Acme Energy'), tin: tinOf() }),
      )
      await link(t, k.sales, acme.id, k.acmePlan.id)
    })

    it('covers the room nights of a stay billed to it', async () => {
      const g = await companyArrival(acme.id)
      const cover = (await prepare(g.stay.id)).data.cover
      expect(cover).toMatchObject({
        covered: true,
        company: { accountId: acme.id, name: acme.name, pays: 'room_nights' },
      })
      expect(cover?.company?.amount).toBe(cover?.total)
      const dlk = await import('../../tape-chart/testing.ts').then((m) =>
        m.roomsOf(t, k.owner.cookie, k.vi.id, k.types.dlk.id),
      )
      const done = await checkInAs(g.stay, (dlk[5] as { id: string }).id)
      expect(done.status).toBe(200)
    })

    it('lets only one of two check-ins spend the last credit', async () => {
      const small = await withCredit(
        t,
        k,
        await newAccount(t, k.sales, { name: companyName('Brava Oil'), tin: tinOf() }),
        '300000',
      )
      await link(t, k.sales, small.id, k.acmePlan.id)
      const one = await companyArrival(small.id)
      const two = await companyArrival(small.id)
      const before = (await prepare(two.stay.id)).data.cover
      expect(before?.covered).toBe(true)
      const dlk = await import('../../tape-chart/testing.ts').then((m) =>
        m.roomsOf(t, k.owner.cookie, k.vi.id, k.types.dlk.id),
      )
      const results = await Promise.all([
        checkInAs(one.stay, (dlk[3] as { id: string }).id),
        checkInAs(two.stay, (dlk[4] as { id: string }).id),
      ])
      const codes = results.map((r) => (r.status === 200 ? 'ok' : r.data.data?.code)).sort()
      expect(codes).toEqual(['NOT_COVERED', 'ok'])
      // The one left reads the credit the other used.
      const left = results[0]?.status === 200 ? two : one
      const after = (await prepare(left.stay.id)).data.cover
      expect(after?.covered).toBe(false)
      expect(Number(after?.company?.creditLeft)).toBeLessThan(Number(after?.company?.routed))
    })
  })
})
