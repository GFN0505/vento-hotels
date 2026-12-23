// Fix brief D45 against the test database: the reservation page's guest phone and email are masked
// in reservations.get and groups; Show (reservations.guestContact) returns them for
// `reservation.manage` at the reservation's hotel, never cached, and writes guest.contact_viewed
// (masked values only); a reader without it is refused; another hotel and another group answer
// "not found", like an unknown id.
import { newId, type ReservationDetail } from '@vento/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { book, DAY, type KoraBooking, koraBooking } from './testing.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('guest contact on a reservation', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: KoraBooking
  let reservationId: string
  let ikejaDesk: Person

  const show = (who: Person, id: string) =>
    t.rpc<{ phone: string | null; email: string | null }>(who.cookie, 'reservations/guestContact', {
      id,
    })

  beforeAll(async () => {
    k = await koraBooking(t)
    ikejaDesk = await person(t, k.orgId, 'Musa Danjuma', 'front_desk')
    await limitTo(t, k.owner, ikejaDesk, [k.ikeja.id])
    const made = await book(
      t,
      k.frontDesk.cookie,
      k.vi.id,
      [{ roomTypeId: k.types.stq.id, ratePlanId: k.bar.id, arrival: DAY, departure: '2026-11-27' }],
      {
        guest: {
          kind: 'new',
          fields: {
            firstName: 'Ngozi',
            lastName: 'Okeke',
            phone: '0803 333 4455',
            email: 'ngozi.okeke@example.com',
            nationality: 'NG',
          },
        },
      },
    )
    if (made.status !== 200) throw new Error(`booking failed: ${JSON.stringify(made.data)}`)
    reservationId = made.data.id
  })

  it('masks the phone and email on the reservation page', async () => {
    const detail = await t.rpc<ReservationDetail>(k.frontDesk.cookie, 'reservations/get', {
      id: reservationId,
    })
    expect(detail.status).toBe(200)
    expect(detail.data.guest.maskedPhone).toBe('+234 803 ••• 4455')
    expect(detail.data.guest.maskedEmail).toBe('n•••@example.com')
    expect(detail.data.guest.canShowContact).toBe(true)
    const body = JSON.stringify(detail.data)
    expect(body).not.toContain('8033334455')
    expect(body).not.toContain('ngozi.okeke@')
  })

  it('shows them on a click, never cached, and audits the look', async () => {
    const response = await t.call('/rpc/reservations/guestContact', {
      cookie: k.frontDesk.cookie,
      body: { json: { id: reservationId } },
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body = (await response.json()) as { json: { phone: string; email: string } }
    expect(body.json).toEqual({ phone: '+2348033334455', email: 'ngozi.okeke@example.com' })
    const [event] = await auditFor(t, k.orgId, 'guest.contact_viewed', reservationId)
    expect(event?.actorMemberId).toBe(k.frontDesk.memberId)
    expect(event?.propertyId).toBe(k.vi.id)
    const after = JSON.stringify(event?.after)
    expect(after).toContain('+234 803 ••• 4455')
    expect(after).not.toContain('8033334455')
    expect(after).not.toContain('ngozi.okeke@')
    // The reservation's Activity names the look.
    const detail = await t.rpc<ReservationDetail>(k.frontDesk.cookie, 'reservations/get', {
      id: reservationId,
    })
    expect(detail.data.activity.some((a) => a.title === "Guest's phone and email shown")).toBe(true)
  })

  it('refuses someone without reservation.manage', async () => {
    const refused = await show(k.cashier, reservationId)
    expect(refused.status).toBe(403)
    expect(await auditFor(t, k.orgId, 'guest.contact_viewed', reservationId)).toHaveLength(1)
  })

  it('answers not found for another hotel, another group and an unknown id', async () => {
    const elsewhere = await show(ikejaDesk, reservationId)
    expect(elsewhere.status).toBe(404)
    const outsider = await show(k.other, reservationId)
    expect(outsider.status).toBe(404)
    const unknown = await show(k.frontDesk, newId())
    expect(unknown.status).toBe(404)
    expect(outsider.data.message).toBe(unknown.data.message)
    expect(await auditFor(t, k.orgId, 'guest.contact_viewed', reservationId)).toHaveLength(1)
  })
})
