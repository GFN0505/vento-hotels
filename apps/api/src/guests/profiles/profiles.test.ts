// Guest profiles against the test database (spec: docs/specs/stage-4-guest-profiles.md, "Tests"):
// the list, search and possible duplicates; a profile's stays scoped to an Ikeja-only member; edits,
// VIP, preferences and notes; blacklist with a reason, its warnings and the per-hotel block on
// book, walk-in and check-in; merge moving every linked row, archiving the other and audited, with
// its refusals (self, archived, another group, two at once); the switch off; another group.
// Incoming site and OTA matching are in booking-site.test.ts and channels/ingest/ingest.test.ts.
import type {
  CheckInPrepare,
  DuplicatePair,
  GuestListRow,
  GuestMatch,
  GuestProfile,
  GuestStayRow,
  MergeSide,
  Page,
} from '@vento/shared'
import { addDays, newId } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../../approvals/testing.ts'
import { members } from '../../db/schema/auth.ts'
import { guestIdDocuments, guestRegistrations } from '../../db/schema/front-desk.ts'
import { guestMessages } from '../../db/schema/guest-messages.ts'
import { guestBlacklistEvents, guestNotes } from '../../db/schema/guest-profiles.ts'
import { conversations } from '../../db/schema/inbox.ts'
import { guests, reservations, stays } from '../../db/schema/reservations.ts'
import { switchFeature } from '../../features/switches.ts'
import { setHotel } from '../../finance/testing.ts'
import { bookStay, detailOf, rpc } from '../../reservations/change/testing.ts'
import { allowPayLater, checkIn, nigerian } from '../../reservations/check-in/testing.ts'
import { DAY, type KoraBooking, koraBooking, quote } from '../../reservations/testing.ts'
import { roomsOf } from '../../tape-chart/testing.ts'
import { limitTo, type Person, person } from '../../tenancy/testing.ts'
import { createTestApp } from '../../test/harness.ts'
import { matchIncomingGuest } from './match.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('guest profiles', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraBooking
  let ikejaGm: Person
  let seq = 0
  let businessDate = DAY

  const call = <T>(cookie: string, path: string, input: unknown) =>
    rpc<T>(t, cookie, `guests/${path}`, input)
  const phone = () => `+2348091${String(Date.now() + seq++).slice(-6)}`
  // A booking at Victoria Island for a new guest; returns the guest's id with the booking.
  const booked = async (
    fields: Record<string, unknown>,
    nights = 2,
    from = addDays(DAY, 30 + seq++ * 3),
  ) => {
    const made = await bookStay(
      t,
      k.frontDesk.cookie,
      k.vi.id,
      {
        roomTypeId: k.types.stq.id,
        ratePlanId: k.bar.id,
        arrival: from,
        departure: addDays(from, nights),
      },
      { guest: { kind: 'new', fields: { nationality: 'NG', ...fields } } },
    )
    return { ...made, guestId: made.detail.guest.id }
  }
  // A booking that happened (D47 counts only those): checked out, as a past stay is.
  const stayed = (made: { id: string }) =>
    t.db.update(reservations).set({ status: 'checked_out' }).where(eq(reservations.id, made.id))
  const freshDay = async () => {
    businessDate = addDays(businessDate, 4)
    await setHotel(t, k.vi.id, { businessDate })
    return businessDate
  }

  beforeAll(async () => {
    k = await koraBooking(t)
    for (const org of [k.orgId, await orgOf(k.other.memberId)]) {
      await switchFeature(t.db, org, { feature: 'guests_sales', to: 'on', reason: 'Tests' })
    }
    ikejaGm = await person(t, k.orgId, 'Musa Ikeja', 'general_manager')
    await limitTo(t, k.owner, ikejaGm, [k.ikeja.id])
    await allowPayLater(t, k.orgId)
  })

  async function orgOf(memberId: string): Promise<string> {
    const [row] = await t.db
      .select({ organizationId: members.organizationId })
      .from(members)
      .where(eq(members.id, memberId))
    return row?.organizationId ?? ''
  }

  describe('list and search', () => {
    it('lists profiles group-wide, masked, with the last stay and stays count', async () => {
      const kwame = await booked({
        title: 'Mr',
        firstName: 'Kwame',
        lastName: 'Mensah',
        phone: phone(),
      })
      // D47: a booking still to come is neither the last stay nor counted.
      const before = await call<Page<GuestListRow>>(k.frontDesk.cookie, 'list', { q: 'mensah' })
      expect(before.data.items.find((r) => r.id === kwame.guestId)).toMatchObject({
        stays: 0,
        lastStay: null,
      })
      await stayed(kwame)
      const page = await call<Page<GuestListRow>>(k.frontDesk.cookie, 'list', { q: 'mensah' })
      expect(page.status).toBe(200)
      const row = page.data.items.find((r) => r.id === kwame.guestId)
      expect(row).toMatchObject({
        firstName: 'Kwame',
        stays: 1,
        blacklisted: false,
        lastStay: { hotelName: 'Kora Victoria Island', arrival: kwame.stay.arrival },
      })
      expect(row?.maskedPhone).toContain('•••')
      expect(JSON.stringify(page.data)).not.toMatch(/\+2348091\d{6}/)
    })

    it('finds possible duplicates: the same phone, and the same name with nothing that differs', async () => {
      const shared = phone()
      const a = await booked({ firstName: 'Ama', lastName: 'Owusu', phone: shared })
      const b = await booked({
        firstName: 'Ama',
        lastName: 'Owusu',
        phone: shared,
        email: `ama.${seq}@example.com`,
      })
      const c = await booked({
        firstName: 'Ifeoma',
        lastName: 'Nwankwo',
        email: `if.${seq}@x.example`,
      })
      const d = await booked({ firstName: 'Ifeoma', lastName: 'Nwankwo', phone: phone() })
      const pairs = await call<{ items: DuplicatePair[] }>(k.frontDesk.cookie, 'duplicates', {})
      const pairOf = (x: string, y: string) =>
        pairs.data.items.find((p) => [p.a.id, p.b.id].sort().join() === [x, y].sort().join())
      expect(pairOf(a.guestId, b.guestId)?.reasons).toEqual(['phone', 'name'])
      expect(pairOf(c.guestId, d.guestId)?.reasons).toEqual(['name'])
    })

    it('filters VIP and Blacklisted', async () => {
      const g = await booked({ firstName: 'Bayo', lastName: 'Vipson', phone: phone() })
      await call(k.frontDesk.cookie, 'setVip', { id: g.guestId, vip: true })
      const vip = await call<Page<GuestListRow>>(k.frontDesk.cookie, 'list', { filter: 'vip' })
      expect(vip.data.items.map((r) => r.id)).toContain(g.guestId)
      const none = await call<Page<GuestListRow>>(k.frontDesk.cookie, 'list', {
        filter: 'blacklisted',
        q: 'vipson',
      })
      expect(none.data.total).toBe(0)
    })
  })

  describe('profile', () => {
    it('shows an Ikeja-only member the profile and notes but only Ikeja stays and totals', async () => {
      const g = await booked({ firstName: 'Chidi', lastName: 'Okeke', phone: phone() })
      await stayed(g)
      await call(k.frontDesk.cookie, 'addNote', { id: g.guestId, body: 'Likes a quiet room' })
      await call(k.frontDesk.cookie, 'setPreferences', {
        id: g.guestId,
        preferences: ['High floor'],
      })
      const owner = await call<GuestProfile>(k.owner.cookie, 'get', { id: g.guestId })
      expect(owner.data).toMatchObject({ stays: 1, preferences: ['High floor'] })
      const ikeja = await call<GuestProfile>(ikejaGm.cookie, 'get', { id: g.guestId })
      expect(ikeja.status).toBe(200)
      expect(ikeja.data).toMatchObject({ stays: 0, spent: '0.00', preferences: ['High floor'] })
      expect(ikeja.data.notes.map((n) => n.body)).toEqual(['Likes a quiet room'])
      const list = await call<Page<GuestStayRow>>(ikejaGm.cookie, 'stays', { id: g.guestId })
      expect(list.data.total).toBe(0)
      const all = await call<Page<GuestStayRow>>(k.owner.cookie, 'stays', { id: g.guestId })
      expect(all.data.items[0]).toMatchObject({ number: g.number, status: 'checked_out' })
    })

    it('corrects details as an audited change with masked values, keeping a contact', async () => {
      const g = await booked({ firstName: 'Tolu', lastName: 'Ade', phone: phone() })
      const changed = await call<GuestProfile>(k.frontDesk.cookie, 'update', {
        id: g.guestId,
        corrections: { lastName: 'Adeyemi', email: 'tolu.ade@example.com' },
      })
      expect(changed.data.lastName).toBe('Adeyemi')
      const [event] = await auditFor(t, k.orgId, 'guest.updated', g.guestId)
      expect(event?.after).toMatchObject({
        fields: ['lastName', 'email'],
        email: 't•••@example.com',
      })
      const contact = await call<{ email: string }>(k.frontDesk.cookie, 'contact', {
        id: g.guestId,
      })
      expect(contact.data.email).toBe('tolu.ade@example.com')
      // Show is audited: who looked at which guest, never the values.
      const [viewed] = await auditFor(t, k.orgId, 'guest.contact_viewed', g.guestId)
      expect(viewed).toBeDefined()
      expect(JSON.stringify(viewed)).not.toContain('tolu.ade@example.com')
      const viewer = await call(k.finance.cookie, 'contact', { id: g.guestId })
      expect(viewer.status).toBe(403)
    })

    it('audits VIP, preferences and notes; only the author archives a note', async () => {
      const g = await booked({ firstName: 'Zainab', lastName: 'Bello', phone: phone() })
      await call(k.frontDesk.cookie, 'setVip', { id: g.guestId, vip: true })
      expect((await auditFor(t, k.orgId, 'guest.vip_changed', g.guestId))[0]?.after).toEqual({
        vip: true,
      })
      const tooMany = Array.from({ length: 21 }, (_, i) => `Pref ${i}`)
      expect(
        (await call(k.frontDesk.cookie, 'setPreferences', { id: g.guestId, preferences: tooMany }))
          .status,
      ).toBe(400)
      await call(k.frontDesk.cookie, 'setPreferences', {
        id: g.guestId,
        preferences: ['Still water'],
      })
      expect(await auditFor(t, k.orgId, 'guest.preferences_changed', g.guestId)).toHaveLength(1)
      const noted = await call<GuestProfile>(k.frontDesk.cookie, 'addNote', {
        id: g.guestId,
        body: 'Allergic to nuts',
      })
      const noteId = noted.data.notes[0]?.id ?? ''
      expect(noted.data.notes[0]).toMatchObject({ byName: 'Chiamaka Eze', mine: true })
      expect((await call(k.gm.cookie, 'archiveNote', { noteId })).status).toBe(403)
      const archived = await call<GuestProfile>(k.frontDesk.cookie, 'archiveNote', { noteId })
      expect(archived.data.notes).toHaveLength(0)
      expect(await auditFor(t, k.orgId, 'guest.note_archived', g.guestId)).toHaveLength(1)
      expect((await call(k.finance.cookie, 'setVip', { id: g.guestId, vip: false })).status).toBe(
        403,
      )
    })
  })

  describe('blacklist', () => {
    it('is set and lifted with a reason by a GM, audited and kept in the history', async () => {
      const g = await booked({ firstName: 'Samuel', lastName: 'Ogbu', phone: phone() })
      const reason = 'Damaged room 214, unpaid ₦180,000, 2 Nov'
      expect((await call(k.frontDesk.cookie, 'blacklist', { id: g.guestId, reason })).status).toBe(
        403,
      )
      expect((await call(k.gm.cookie, 'blacklist', { id: g.guestId, reason: 'Bad' })).status).toBe(
        400,
      )
      const set = await call<GuestProfile>(k.gm.cookie, 'blacklist', { id: g.guestId, reason })
      expect(set.data.blacklist?.reason).toBe(reason)
      const [event] = await auditFor(t, k.orgId, 'guest.blacklisted', g.guestId)
      expect(event).toMatchObject({ reason, actorName: 'Tunde Bello' })
      // A safety warning: an Ikeja-only member sees the reason too.
      const ikeja = await call<GuestProfile>(ikejaGm.cookie, 'get', { id: g.guestId })
      expect(ikeja.data.blacklist?.reason).toBe(reason)
      const lifted = await call<GuestProfile>(k.gm.cookie, 'liftBlacklist', {
        id: g.guestId,
        reason: 'Paid in full on 9 Dec',
      })
      expect(lifted.data.blacklist).toBeNull()
      expect(lifted.data.blacklistHistory.map((e) => e.action)).toEqual(['lifted', 'blacklisted'])
      expect(await auditFor(t, k.orgId, 'guest.blacklist_lifted', g.guestId)).toHaveLength(1)
      await expect(
        t.db.update(guestBlacklistEvents).set({ reason: 'Changed later' }),
      ).rejects.toMatchObject({ cause: { code: '23001' } })
    })

    it('warns in guest search, the reservation and check-in, and the GM turns on the block', async () => {
      const day = await freshDay()
      const g = await booked({ firstName: 'Peter', lastName: 'Blocked', phone: phone() }, 2, day)
      const reason = 'Left without paying ₦215,000.00'
      await call(k.gm.cookie, 'blacklist', { id: g.guestId, reason })
      const found = await rpc<GuestMatch[]>(t, k.frontDesk.cookie, 'guests/search', {
        q: 'blocked',
      })
      expect(found.data.find((m) => m.id === g.guestId)?.blacklistReason).toBe(reason)
      const detail = await detailOf(t, k.frontDesk.cookie, g.id)
      expect(detail.guest.blacklistReason).toBe(reason)

      expect(
        (await call(k.frontDesk.cookie, 'setBlacklistBlock', { propertyId: k.vi.id, on: true }))
          .status,
      ).toBe(403)
      const on = await call<{ on: boolean }>(k.gm.cookie, 'setBlacklistBlock', {
        propertyId: k.vi.id,
        on: true,
      })
      expect(on.data.on).toBe(true)
      expect(await auditFor(t, k.orgId, 'property.blacklist_block_changed', k.vi.id)).toHaveLength(
        1,
      )
      try {
        const prepared = await rpc<CheckInPrepare>(t, k.frontDesk.cookie, 'checkIn/prepare', {
          stayId: g.stay.id,
        })
        expect(prepared.data.guest).toMatchObject({ blacklistReason: reason, blocked: true })
        const [room] = await roomsOf(t, k.owner.cookie, k.vi.id, k.types.stq.id)
        const refused = await checkIn(t, k.frontDesk.cookie, g.stay, room?.id ?? '', {
          businessDate: day,
          registrations: [nigerian({ firstName: 'Peter', lastName: 'Blocked' })],
        })
        expect(refused.status).toBe(403)
        expect(refused.data.message).toBe(
          "Blacklisted guests can't be booked at Kora Victoria Island. Ask the GM to lift it.",
        )
        const again = await bookStay(
          t,
          k.frontDesk.cookie,
          k.vi.id,
          {
            roomTypeId: k.types.stq.id,
            ratePlanId: k.bar.id,
            arrival: addDays(day, 40),
            departure: addDays(day, 41),
          },
          { guest: { kind: 'existing', id: g.guestId } },
        ).catch((error: Error) => error.message)
        expect(again).toContain('GUEST_BLACKLISTED')
        const walkIn = await walkInFor(g.guestId, day)
        expect(walkIn.data.data?.code).toBe('GUEST_BLACKLISTED')
        // Ikeja doesn't block: the warning only.
        const ikeja = await call<{ on: boolean }>(ikejaGm.cookie, 'blacklistBlock', {
          propertyId: k.ikeja.id,
        })
        expect(ikeja.data.on).toBe(false)
      } finally {
        await call(k.gm.cookie, 'setBlacklistBlock', { propertyId: k.vi.id, on: false })
      }
    })
  })

  async function walkInFor(guestId: string, day: string) {
    const stq = await roomsOf(t, k.owner.cookie, k.vi.id, k.types.stq.id)
    const stay = {
      roomTypeId: k.types.stq.id,
      ratePlanId: k.bar.id,
      arrival: day,
      departure: addDays(day, 1),
      adults: 1,
    }
    const quoted = await quote(t, k.frontDesk.cookie, k.vi.id, stay)
    return rpc(t, k.frontDesk.cookie, 'walkIn/checkIn', {
      booking: {
        idempotencyKey: newId(),
        propertyId: k.vi.id,
        guest: { kind: 'existing', id: guestId },
        source: 'direct',
        stays: [{ ...stay, children: 0, quoteHash: quoted.data.quoteHash, roomId: stq[3]?.id }],
      },
      registrations: [nigerian({ firstName: 'Peter', lastName: 'Blocked' })],
      idDocument: { kind: 'skip', reason: 'Camera not working' },
      printCard: false,
      durationSeconds: 30,
      payLater: { reason: 'Company will pay' },
    })
  }

  describe('merge', () => {
    it('moves every linked row to the kept profile, archives the other and audits it', async () => {
      const shared = phone()
      const kept = await booked({ firstName: 'Ama', lastName: 'Owusu', phone: shared })
      const other = await booked({
        title: 'Mrs',
        firstName: 'Ama',
        lastName: 'Owusu-Boateng',
        phone: shared,
        email: `ama.ob.${seq}@example.com`,
      })
      await call(k.frontDesk.cookie, 'setPreferences', {
        id: kept.guestId,
        preferences: ['High floor'],
      })
      await call(k.frontDesk.cookie, 'setPreferences', {
        id: other.guestId,
        preferences: ['high floor', 'Extra pillows'],
      })
      await Promise.all([stayed(kept), stayed(other)])
      await call(k.frontDesk.cookie, 'addNote', { id: other.guestId, body: 'Prefers WhatsApp' })
      await call(k.gm.cookie, 'blacklist', { id: kept.guestId, reason: 'Smoked in room 301' })
      await call(k.gm.cookie, 'blacklist', { id: other.guestId, reason: 'Unpaid minibar 12 Oct' })
      await call(k.frontDesk.cookie, 'setVip', { id: other.guestId, vip: true })
      const [chat] = await t.db
        .insert(conversations)
        .values({
          organizationId: k.orgId,
          propertyId: k.vi.id,
          guestPhone: `+2348077${String(seq++).padStart(6, '0')}`,
          guestId: other.guestId,
          lastMessageAt: new Date(),
        })
        .returning({ id: conversations.id })
      await t.db.insert(guestMessages).values({
        organizationId: k.orgId,
        propertyId: k.vi.id,
        reservationId: other.id,
        guestId: other.guestId,
        kind: 'pre_arrival',
        channel: 'sms',
        status: 'skipped',
      })
      const [document] = await t.db
        .insert(guestIdDocuments)
        .values({
          organizationId: k.orgId,
          propertyId: k.vi.id,
          guestId: other.guestId,
          storageKey: `test/${newId()}`,
          contentType: 'image/png',
          byteSize: 10,
          sha256: 'x',
          status: 'attached',
          source: 'upload',
          byMemberId: k.frontDesk.memberId,
          byName: 'Chiamaka Eze',
          attachedAt: new Date(),
        })
        .returning({ id: guestIdDocuments.id })

      const compared = await call<{ a: MergeSide; b: MergeSide }>(k.gm.cookie, 'compare', {
        a: kept.guestId,
        b: other.guestId,
      })
      expect(compared.data.b).toMatchObject({ blacklistReason: 'Unpaid minibar 12 Oct', notes: 1 })
      const merged = await call<{ id: string }>(k.gm.cookie, 'merge', {
        keptId: kept.guestId,
        otherId: other.guestId,
        fields: { names: 'other', email: 'other' },
      })
      expect(merged.status).toBe(200)

      const [row] = await t.db.select().from(guests).where(eq(guests.id, kept.guestId))
      expect(row).toMatchObject({
        lastName: 'Owusu-Boateng',
        title: null,
        vip: true,
        blacklisted: true,
        blacklistReason: 'Smoked in room 301',
        preferences: ['High floor', 'Extra pillows'],
      })
      const [gone] = await t.db.select().from(guests).where(eq(guests.id, other.guestId))
      expect(gone?.mergedIntoId).toBe(kept.guestId)
      expect(gone?.archivedAt).not.toBeNull()
      const linked = async (table: typeof reservations | typeof stays | typeof guestNotes) =>
        (await t.db.select({ id: table.id }).from(table).where(eq(table.guestId, other.guestId)))
          .length
      expect(await linked(reservations)).toBe(0)
      expect(await linked(stays)).toBe(0)
      expect(await linked(guestNotes)).toBe(0)
      const [movedChat] = await t.db
        .select({ guestId: conversations.guestId })
        .from(conversations)
        .where(eq(conversations.id, chat?.id ?? ''))
      expect(movedChat?.guestId).toBe(kept.guestId)
      const [movedDoc] = await t.db
        .select({ guestId: guestIdDocuments.guestId })
        .from(guestIdDocuments)
        .where(eq(guestIdDocuments.id, document?.id ?? ''))
      expect(movedDoc?.guestId).toBe(kept.guestId)
      // The booking's own confirmation is queued too (on by default), so count them all.
      const messages = await t.db
        .select({ guestId: guestMessages.guestId, kind: guestMessages.kind })
        .from(guestMessages)
        .where(eq(guestMessages.reservationId, other.id))
      expect(messages.map((m) => m.kind)).toContain('pre_arrival')
      expect(messages.every((m) => m.guestId === kept.guestId)).toBe(true)

      const [event] = await auditFor(t, k.orgId, 'guest.merged', kept.guestId)
      expect(event?.after).toMatchObject({
        keptId: kept.guestId,
        otherId: other.guestId,
        fields: ['lastName', 'email'],
        email: expect.stringContaining('•••'),
        moved: {
          reservations: 1,
          stays: 1,
          conversations: 1,
          guestMessages: messages.length,
          notes: 1,
          idDocuments: 1,
        },
      })
      // The other's link opens the kept profile, with both reasons in its history.
      const opened = await call<GuestProfile>(k.frontDesk.cookie, 'get', { id: other.guestId })
      expect(opened.data).toMatchObject({ id: kept.guestId, mergedFromId: other.guestId, stays: 2 })
      expect(opened.data.blacklistHistory.map((e) => e.reason).sort()).toEqual([
        'Smoked in room 301',
        'Unpaid minibar 12 Oct',
      ])
    })

    it('refuses itself, an archived profile, another group and the front desk', async () => {
      const a = await booked({ firstName: 'Musa', lastName: 'Bello', phone: phone() })
      const b = await booked({ firstName: 'Musa', lastName: 'Bello', phone: phone() })
      const merge = (cookie: string, keptId: string, otherId: string) =>
        call(cookie, 'merge', { keptId, otherId, fields: {} })
      expect((await merge(k.gm.cookie, a.guestId, a.guestId)).status).toBe(400)
      expect((await merge(k.frontDesk.cookie, a.guestId, b.guestId)).status).toBe(403)
      const foreign = await merge(k.other.cookie, a.guestId, b.guestId)
      expect(foreign.status).toBe(404)
      expect((await call(k.other.cookie, 'get', { id: a.guestId })).status).toBe(404)
      expect((await call(k.other.cookie, 'addNote', { id: a.guestId, body: 'x' })).status).toBe(404)
      const theirs = await call<Page<GuestListRow>>(k.other.cookie, 'list', { q: 'bello' })
      expect(theirs.data.items.map((r) => r.id)).not.toContain(a.guestId)
      await t.db.update(guests).set({ archivedAt: new Date() }).where(eq(guests.id, b.guestId))
      expect((await merge(k.gm.cookie, a.guestId, b.guestId)).status).toBe(409)
      expect(await auditFor(t, k.orgId, 'guest.merged', a.guestId)).toHaveLength(0)
    })

    it('lets only one of two people merging the same pair at once succeed: the other gets Already merged', async () => {
      const a = await booked({ firstName: 'Ngozi', lastName: 'Eze', phone: phone() })
      const b = await booked({ firstName: 'Ngozi', lastName: 'Eze', phone: phone() })
      const results = await Promise.all([
        call(k.gm.cookie, 'merge', { keptId: a.guestId, otherId: b.guestId, fields: {} }),
        call(k.owner.cookie, 'merge', { keptId: b.guestId, otherId: a.guestId, fields: {} }),
      ])
      const statuses = results.map((r) => r.status).sort()
      expect(statuses).toEqual([200, 409])
      const lost = results.find((r) => r.status === 409)
      expect(lost?.data.message).toBe('Already merged. Open the kept profile.')
      const merged = await t.db
        .select({ id: guests.id })
        .from(guests)
        .where(and(eq(guests.organizationId, k.orgId), eq(guests.firstName, 'Ngozi')))
      expect(merged.length).toBeGreaterThanOrEqual(2)
    })
  })

  describe('matching incoming bookings', () => {
    const match = (incoming: Parameters<typeof matchIncomingGuest>[2]) =>
      matchIncomingGuest(t.db, k.orgId, incoming)

    it('joins on the phone alone, ignoring case, accents and spaces in both names', async () => {
      const own = phone()
      const g = await booked({ firstName: 'Ngózi', lastName: 'Da Silva', phone: own })
      expect(await match({ firstName: 'NGOZI', lastName: 'dasilva', phone: own })).toBe(g.guestId)
    })

    it('joins on the email alone, whatever its case', async () => {
      const email = `kemi.${seq++}@guest.example`
      const g = await booked({ firstName: 'Kemi', lastName: 'Lawal', email })
      expect(
        await match({ firstName: 'Kemi', lastName: 'Lawal', email: email.toUpperCase() }),
      ).toBe(g.guestId)
    })

    it('makes a new profile when the phone and the email name two profiles, shown as duplicates', async () => {
      const own = phone()
      const email = `bisi.${seq++}@guest.example`
      const byPhone = await booked({ firstName: 'Bisi', lastName: 'Ojo', phone: own })
      const byEmail = await booked({ firstName: 'Bisi', lastName: 'Ojo', email })
      expect(await match({ firstName: 'Bisi', lastName: 'Ojo', phone: own, email })).toBeNull()
      const fresh = await booked({ firstName: 'Bisi', lastName: 'Ojo', phone: own, email })
      expect(fresh.guestId).not.toBe(byPhone.guestId)
      expect(fresh.guestId).not.toBe(byEmail.guestId)
      const pairs = await call<{ items: DuplicatePair[] }>(k.frontDesk.cookie, 'duplicates', {})
      const ids = pairs.data.items.map((p) => [p.a.id, p.b.id].sort().join())
      expect(ids).toContain([fresh.guestId, byPhone.guestId].sort().join())
    })

    it('makes a new profile for the same phone and surname with another first name', async () => {
      const own = phone()
      await booked({ firstName: 'Ada', lastName: 'Eze', phone: own })
      expect(await match({ firstName: 'Ngozi', lastName: 'Eze', phone: own })).toBeNull()
    })
  })

  it("merges ID data per kind: a kept registration keeps the other's, but its ID photo moves", async () => {
    const kept = await booked({ firstName: 'Femi', lastName: 'Ajayi', phone: phone() })
    const other = await booked({ firstName: 'Femi', lastName: 'Ajayi', phone: phone() })
    const registration = (of: typeof kept) => ({
      organizationId: k.orgId,
      propertyId: k.vi.id,
      stayId: of.stay.id,
      reservationId: of.id,
      guestId: of.guestId,
      lead: true,
      cardNumber: `RC-TEST-${newId()}`,
      firstName: 'Femi',
      lastName: 'Ajayi',
      nationality: 'NG',
      idType: 'nin' as const,
      idNumberCipher: 'test-cipher',
      idNumberMasked: '•••••••1234',
      ruleSetVersion: 'test',
      source: 'desk' as const,
      businessDate: DAY,
      byMemberId: k.frontDesk.memberId,
      byName: 'Chiamaka Eze',
    })
    await t.db.insert(guestRegistrations).values(registration(kept))
    const [left] = await t.db
      .insert(guestRegistrations)
      .values(registration(other))
      .returning({ id: guestRegistrations.id })
    const [photo] = await t.db
      .insert(guestIdDocuments)
      .values({
        organizationId: k.orgId,
        propertyId: k.vi.id,
        guestId: other.guestId,
        storageKey: `test/${newId()}`,
        contentType: 'image/png',
        byteSize: 10,
        sha256: 'x',
        status: 'attached',
        source: 'upload',
        byMemberId: k.frontDesk.memberId,
        byName: 'Chiamaka Eze',
        attachedAt: new Date(),
      })
      .returning({ id: guestIdDocuments.id })
    const merged = await call(k.gm.cookie, 'merge', {
      keptId: kept.guestId,
      otherId: other.guestId,
      fields: {},
    })
    expect(merged.status).toBe(200)
    const [doc] = await t.db
      .select({ guestId: guestIdDocuments.guestId })
      .from(guestIdDocuments)
      .where(eq(guestIdDocuments.id, photo?.id ?? ''))
    expect(doc?.guestId).toBe(kept.guestId)
    const [stayed] = await t.db
      .select({ guestId: guestRegistrations.guestId })
      .from(guestRegistrations)
      .where(eq(guestRegistrations.id, left?.id ?? ''))
    expect(stayed?.guestId).toBe(other.guestId)
    const [event] = await auditFor(t, k.orgId, 'guest.merged', kept.guestId)
    expect(event?.after).toMatchObject({ moved: { registrations: 0, idDocuments: 1 } })
  })

  it('answers FEATURE_OFF when guests & sales is off', async () => {
    const org = await orgOf(k.other.memberId)
    await switchFeature(t.db, org, { feature: 'guests_sales', to: 'off', reason: 'Tests' })
    const off = await call(k.other.cookie, 'list', {})
    expect(off.data.data?.code).toBe('FEATURE_OFF')
  })
})
