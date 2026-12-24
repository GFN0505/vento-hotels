// Privacy gaps left from brick 5 (docs/specs/stage-6-test-fixes.md, "Privacy gaps"), against the
// test database:
// - a phone is found only by its whole number or its last 7+ digits, in guest search while booking,
//   the reservations list and the guest list, and answers carry it masked;
// - booking a picked guest with a different phone or email changes them only for `guest.edit`
//   (front desk), audited masked; a booking-only role (the revenue manager) keeps the ones on file,
//   and can't change them on the profile either;
// - another group's guest is never found.
import type { GuestMatch, Page, ReservationRow } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { revealCounts } from '../db/schema/governance.ts'
import { guests } from '../db/schema/reservations.ts'
import { switchFeature } from '../features/switches.ts'
import type { Person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { book, DAY, type KoraBooking, koraBooking } from './testing.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('guest privacy', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: KoraBooking
  let guestId: string
  let reservationId: string

  const stay = (arrival: string, departure: string) => ({
    roomTypeId: k.types.dlk.id,
    ratePlanId: k.bar.id,
    arrival,
    departure,
  })
  const found = async (who: Person, q: string) => {
    const matches = await t.rpc<GuestMatch[]>(who.cookie, 'guests/search', { q })
    expect(matches.status).toBe(200)
    return matches.data.some((m) => m.id === guestId)
  }
  const stored = async () => {
    const [row] = await t.db
      .select({ phone: guests.phone, email: guests.email })
      .from(guests)
      .where(eq(guests.id, guestId))
    return row
  }

  beforeAll(async () => {
    k = await koraBooking(t)
    await switchFeature(t.db, k.orgId, {
      feature: 'guests_sales',
      to: 'on',
      reason: 'Privacy tests',
    })
    const made = await book(t, k.frontDesk.cookie, k.vi.id, [stay(DAY, '2026-11-26')], {
      guest: {
        kind: 'new',
        fields: {
          firstName: 'Zainab',
          lastName: 'Privacy',
          phone: '0803 456 4567',
          email: 'zainab.privacy@example.com',
          nationality: 'NG',
        },
      },
    })
    if (made.status !== 200) throw new Error(`booking failed: ${JSON.stringify(made.data)}`)
    reservationId = made.data.id
    const detail = await t.rpc<{ guest: { id: string } }>(k.frontDesk.cookie, 'reservations/get', {
      id: reservationId,
    })
    guestId = detail.data.guest.id
  })
  // Phone and email searches are counted (privacy/search-limit.ts): each test starts fresh.
  beforeEach(async () => {
    await t.db.delete(revealCounts).where(eq(revealCounts.organizationId, k.orgId))
  })

  describe('phone search', () => {
    it('finds the guest by the whole number in any usual form, or its last 7+ digits', async () => {
      for (const q of ['0803 456 4567', '+234 803 456 4567', '2348034564567', '4564567']) {
        expect(await found(k.frontDesk, q)).toBe(true)
      }
    })

    it('never finds them by part of the number, which would give it away digit by digit', async () => {
      for (const q of ['564567', '803456', '0803 456', '+234 803', '3456456']) {
        expect(await found(k.frontDesk, q)).toBe(false)
      }
    })

    it('answers with the phone masked only', async () => {
      const matches = await t.rpc<GuestMatch[]>(k.frontDesk.cookie, 'guests/search', {
        q: '4564567',
      })
      const match = matches.data.find((m) => m.id === guestId)
      expect(match?.maskedPhone).toBe('+234 803 ••• 4567')
      expect(JSON.stringify(matches.data)).not.toContain('8034564567')
    })

    it('applies the same rule to the reservations list and the guest list', async () => {
      const inList = async (q: string) =>
        (
          await t.rpc<Page<ReservationRow>>(k.frontDesk.cookie, 'reservations/list', {
            propertyId: k.vi.id,
            q,
            view: 'all',
          })
        ).data.items.some((row) => row.id === reservationId)
      const inGuests = async (q: string) =>
        (
          await t.rpc<Page<{ id: string }>>(k.frontDesk.cookie, 'guests/list', { q })
        ).data.items.some((row) => row.id === guestId)
      expect(await inList('456 4567')).toBe(true)
      expect(await inList('564567')).toBe(false)
      expect(await inGuests('0803 456 4567')).toBe(true)
      expect(await inGuests('803456')).toBe(false)
    })

    it("never finds another group's guest", async () => {
      expect(await found(k.other, '0803 456 4567')).toBe(false)
    })
  })

  describe('email search', () => {
    it('finds the guest only by the whole address, ignoring capitals', async () => {
      expect(await found(k.frontDesk, 'zainab.privacy@example.com')).toBe(true)
      expect(await found(k.frontDesk, 'Zainab.Privacy@Example.COM')).toBe(true)
    })

    it('never finds them by part of the address', async () => {
      for (const q of ['@example.com', 'zainab.privacy', 'privacy@example', 'ab.priv']) {
        expect(await found(k.frontDesk, q)).toBe(false)
      }
      // "s" is only in her email, not her name: the guest list doesn't find her by it.
      const one = await t.rpc<Page<{ id: string }>>(k.frontDesk.cookie, 'guests/list', { q: 's' })
      expect(one.data.items?.some((row) => row.id === guestId) ?? false).toBe(false)
    })

    it('applies the same rule to the reservations list and the guest list', async () => {
      const inList = async (q: string) =>
        (
          await t.rpc<Page<ReservationRow>>(k.frontDesk.cookie, 'reservations/list', {
            propertyId: k.vi.id,
            q,
            view: 'all',
          })
        ).data.items.some((row) => row.id === reservationId)
      const inGuests = async (q: string) =>
        (
          await t.rpc<Page<{ id: string }>>(k.frontDesk.cookie, 'guests/list', { q })
        ).data.items.some((row) => row.id === guestId)
      expect(await inList('zainab.privacy@example.com')).toBe(true)
      expect(await inList('@example.com')).toBe(false)
      expect(await inGuests('zainab.privacy@example.com')).toBe(true)
      expect(await inGuests('@example.com')).toBe(false)
    })
  })

  describe("a picked guest's contact", () => {
    it('keeps the phone and email on file when a booking-only role types others', async () => {
      // Sade (revenue manager) takes bookings but has no guest.edit.
      const made = await book(t, k.sade.cookie, k.vi.id, [stay('2026-11-27', '2026-11-28')], {
        guest: {
          kind: 'existing',
          id: guestId,
          corrections: { phone: '0809 000 1111', email: 'someone.else@example.com' },
        },
      })
      expect(made.status).toBe(200)
      // The sheet is told, so it can say the typed ones weren't used.
      expect((made.data as { contactKept?: string[] }).contactKept).toEqual(['phone', 'email'])
      expect(await stored()).toEqual({
        phone: '+2348034564567',
        email: 'zainab.privacy@example.com',
      })
      expect(await auditFor(t, k.orgId, 'guest.changed', guestId)).toHaveLength(0)
    })

    it("refuses a booking-only role changing them on the guest's profile", async () => {
      const refused = await t.rpc<{ message: string }>(k.sade.cookie, 'guests/update', {
        id: guestId,
        corrections: { phone: '0809 000 1111' },
      })
      expect(refused.status).toBe(403)
      expect(refused.data.message).toContain("change a guest's phone or email")
      expect(await auditFor(t, k.orgId, 'guest.updated', guestId)).toHaveLength(0)
    })

    it('changes them for the front desk, audited with before and after masked', async () => {
      const made = await book(t, k.frontDesk.cookie, k.vi.id, [stay('2026-11-29', '2026-11-30')], {
        guest: {
          kind: 'existing',
          id: guestId,
          corrections: { phone: '0809 222 3344', email: 'zainab.new@example.com' },
        },
      })
      expect(made.status).toBe(200)
      expect(await stored()).toEqual({ phone: '+2348092223344', email: 'zainab.new@example.com' })
      const [changed] = await auditFor(t, k.orgId, 'guest.changed', guestId)
      expect(changed?.actorMemberId).toBe(k.frontDesk.memberId)
      expect(changed?.before).toMatchObject({
        phone: '+234 803 ••• 4567',
        email: 'z•••@example.com',
      })
      expect(changed?.after).toMatchObject({ phone: '+234 809 ••• 3344' })
      const trail = JSON.stringify([changed?.before, changed?.after])
      for (const whole of ['8034564567', '8092223344', 'zainab.privacy@', 'zainab.new@']) {
        expect(trail).not.toContain(whole)
      }
    })

    it('lets the owner give the revenue manager guest.edit, from the matrix', async () => {
      const granted = await t.rpc(k.owner.cookie, 'permissions/set', {
        role: 'revenue_manager',
        permission: 'guest.edit',
        allowed: true,
        reason: 'Reservations team corrects contacts',
      })
      expect(granted.status).toBe(200)
      const made = await book(t, k.sade.cookie, k.vi.id, [stay('2026-12-01', '2026-12-02')], {
        guest: { kind: 'existing', id: guestId, corrections: { phone: '0809 555 6677' } },
      })
      expect(made.status).toBe(200)
      expect((await stored())?.phone).toBe('+2348095556677')
    })
  })
})
