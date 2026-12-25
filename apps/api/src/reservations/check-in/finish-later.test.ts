// Paper-first check-in (Finish details later, Finish registration, Print blank cards) against the
// test database through the real HTTP flow. Kora Victoria Island on Bed & breakfast; the guest is
// Sarah Collins (British, phone on the booking) unless a test books someone else.
import type {
  ChartRoom,
  CheckedIn,
  FrontDeskList,
  NightAuditState,
  StayRegistrations,
} from '@vento/shared'
import { addDays, newId } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor, type KoraApprovals, koraApprovals } from '../../approvals/testing.ts'
import { guestRegistrations } from '../../db/schema/front-desk.ts'
import { auditEvents } from '../../db/schema/governance.ts'
import { stays } from '../../db/schema/reservations.ts'
import { pagesIn } from '../../documents/pdf-testing.ts'
import { setHotel } from '../../finance/testing.ts'
import { exceptionsOf } from '../../owner-report/exceptions.ts'
import { roomsOf } from '../../tape-chart/testing.ts'
import type { Access } from '../../tenancy/access.ts'
import { limitTo, type Person, person } from '../../tenancy/testing.ts'
import { createTestApp } from '../../test/harness.ts'
import { bookStay, detailOf, rpc } from '../change/testing.ts'
import { DAY, quote } from '../testing.ts'
import { allowPayLater, british, checkIn, upload } from './testing.ts'

const url = process.env.TEST_DATABASE_URL

// What the desk types from the paper card at a busy moment: the name and nationality only.
const quick = { lead: true, firstName: 'Sarah', lastName: 'Collins', nationality: 'GB' }

describe.skipIf(!url)('finish details later', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraApprovals
  let dlk: ChartRoom[]
  let ikejaDesk: Person
  let businessDate = addDays(DAY, 40)

  const freshDay = async () => {
    businessDate = addDays(businessDate, 5)
    await setHotel(t, k.vi.id, { businessDate })
    return businessDate
  }
  const arrival = (guest?: Record<string, unknown>) =>
    bookStay(
      t,
      k.frontDesk.cookie,
      k.vi.id,
      {
        roomTypeId: k.types.dlk.id,
        ratePlanId: k.bb.id,
        arrival: businessDate,
        departure: addDays(businessDate, 2),
      },
      guest ? { guest } : {},
    )
  const room = (i: number) => {
    const found = dlk[i]
    if (!found) throw new Error(`no room ${i}`)
    return found
  }
  const stayRow = async (id: string) => (await t.db.select().from(stays).where(eq(stays.id, id)))[0]
  const quickCheckIn = (
    stay: { id: string; version: number },
    i: number,
    extra: Record<string, unknown> = {},
  ) =>
    checkIn(t, k.frontDesk.cookie, stay, room(i).id, {
      businessDate,
      registrations: [quick],
      idDocument: { kind: 'none' },
      finishLater: true,
      ...extra,
    })

  beforeAll(async () => {
    k = await koraApprovals(t)
    // The cover's own rules have their own tests: here the desk gives Pay later itself.
    await allowPayLater(t, k.orgId)
    dlk = await roomsOf(t, k.owner.cookie, k.vi.id, k.types.dlk.id)
    ikejaDesk = await person(t, k.orgId, 'Musa Bello', 'front_desk')
    await limitTo(t, k.owner, ikejaDesk, [k.ikeja.id])
  })

  it('still needs the stay covered: Finish details later never skips the payment rule', async () => {
    await freshDay()
    const b = await arrival()
    const refused = await quickCheckIn(b.stay, 0, { payLater: undefined })
    expect(refused.data.data?.code).toBe('NOT_COVERED')
    expect((await stayRow(b.stay.id))?.status).toBe('confirmed')
    // Without Finish details later, the same card is refused: no ID photo, no address.
    const full = await quickCheckIn(b.stay, 0, { finishLater: false })
    expect(full.data.data?.code).toBe('ID_DOCUMENT_REQUIRED')
    const photo = await upload(t, k.frontDesk.cookie, k.vi.id)
    const noAddress = await quickCheckIn(b.stay, 0, {
      finishLater: false,
      idDocument: { kind: 'uploaded', documentId: photo.data.id },
    })
    expect(noAddress.data.data?.code).toBe('REGISTRATION_INCOMPLETE')
  })

  it('needs the guest phone on the profile', async () => {
    await freshDay()
    const b = await arrival({
      kind: 'new',
      fields: { firstName: 'Ama', lastName: 'Mensah', email: 'ama@example.com', nationality: 'GH' },
    })
    const refused = await quickCheckIn(b.stay, 1, {
      registrations: [{ ...quick, firstName: 'Ama', lastName: 'Mensah', nationality: 'GH' }],
    })
    expect(refused.data.data).toMatchObject({
      code: 'REGISTRATION_INCOMPLETE',
      fields: ['contact'],
    })
    expect(refused.data.message).toContain('phone')
  })

  describe('a quick check-in, finished later', () => {
    let b: Awaited<ReturnType<typeof arrival>>
    let cardNumber: string | null

    beforeAll(async () => {
      await freshDay()
      b = await arrival()
    })

    it('checks in with the name and phone only, the stay covered, and flags the registration', async () => {
      const done = await quickCheckIn(b.stay, 2)
      expect(done.status).toBe(200)
      const row = await stayRow(b.stay.id)
      expect(row?.status).toBe('checked_in')
      expect(row?.registrationUnfinishedAt).not.toBeNull()
      const [registration] = await t.db
        .select()
        .from(guestRegistrations)
        .where(eq(guestRegistrations.stayId, b.stay.id))
      cardNumber = registration?.cardNumber ?? null
      expect(cardNumber).toMatch(/^RC-VI-/)
      expect(registration?.idNumberCipher).toBeNull()

      const [deferred] = await auditFor(t, k.orgId, 'stay.registration_deferred', b.id)
      expect(deferred?.actorName).toBe('Chiamaka Eze')
      expect(deferred?.after).toMatchObject({
        exception: 'registration_unfinished',
        stayId: b.stay.id,
        room: { number: room(2).number },
      })
      expect((deferred?.after as { missing?: string[] } | null)?.missing).toEqual(
        expect.arrayContaining(['address', 'id_number', 'id_document']),
      )
      const [checkedIn] = await auditFor(t, k.orgId, 'stay.checked_in', b.id)
      expect(checkedIn?.after).toMatchObject({ finishLater: true })
      // The cover still went through its own Pay later, recorded as always.
      expect((await auditFor(t, k.orgId, 'stay.pay_later_used', b.id)).length).toBe(1)
    })

    it('shows "Registration not finished" on the reservation and the Front desk', async () => {
      const detail = await detailOf(t, k.frontDesk.cookie, b.id)
      expect(detail.stays[0]?.checkIn?.registrationUnfinished).toBe(true)
      const list = await rpc<FrontDeskList>(t, k.frontDesk.cookie, 'frontDesk/list', {
        propertyId: k.vi.id,
        tab: 'in_house',
        pill: 'unfinished',
      })
      expect(list.data.counts.unfinished).toBe(1)
      expect(list.data.items.map((r) => r.stayId)).toEqual([b.stay.id])
      expect(list.data.items[0]?.registrationUnfinished).toBe(true)
      const registrations = await rpc<StayRegistrations>(
        t,
        k.frontDesk.cookie,
        'registrations/get',
        { stayId: b.stay.id },
      )
      expect(registrations.data.unfinished).toMatchObject({ byName: 'Chiamaka Eze' })
      expect(registrations.data.unfinished?.missing).toContain('id_document')
      expect(registrations.data.can.finish).toBe(true)
    })

    it('lists it at night audit without blocking, and on the owner report', async () => {
      const state = await rpc<NightAuditState>(t, k.gm.cookie, 'nightAudit/state', {
        propertyId: k.vi.id,
      })
      const note = state.data.checks.find((c) => c.kind === 'unfinished_registrations')
      expect(note).toMatchObject({ tone: 'note' })
      expect(note?.detail).toContain(`${room(2).number} · Sarah Collins`)
      const groups = await exceptionsOf(
        t.db,
        { organizationId: k.orgId } as Access,
        { id: k.vi.id, timeZone: 'Africa/Lagos', live: false },
        businessDate,
      )
      // A test hotel isn't live, so the event says so; the owner report reads live hotels only.
      expect(groups.find((g) => g.type === 'registration_unfinished')).toBeUndefined()
    })

    it('is refused to another group and to a desk limited to another hotel', async () => {
      for (const who of [k.other, ikejaDesk]) {
        const get = await rpc(t, who.cookie, 'registrations/get', { stayId: b.stay.id })
        expect(get.status).toBeGreaterThanOrEqual(400)
        const finish = await rpc(t, who.cookie, 'registrations/finish', {
          stayId: b.stay.id,
          registrations: [british()],
          idDocument: { kind: 'none' },
        })
        expect(finish.status).toBeGreaterThanOrEqual(400)
      }
      expect((await stayRow(b.stay.id))?.registrationUnfinishedAt).not.toBeNull()
    })

    it('finishes with every required field and the ID photo, keeping the card number', async () => {
      const incomplete = await rpc(t, k.frontDesk.cookie, 'registrations/finish', {
        stayId: b.stay.id,
        registrations: [british({ addressLine: undefined })],
        idDocument: { kind: 'none' },
      })
      expect(incomplete.data.data?.code).toBe('ID_DOCUMENT_REQUIRED')
      const photo = await upload(t, k.frontDesk.cookie, k.vi.id)
      const noAddress = await rpc(t, k.frontDesk.cookie, 'registrations/finish', {
        stayId: b.stay.id,
        registrations: [british({ addressLine: undefined })],
        idDocument: { kind: 'uploaded', documentId: photo.data.id },
      })
      expect(noAddress.data.data?.code).toBe('REGISTRATION_INCOMPLETE')
      expect((await stayRow(b.stay.id))?.registrationUnfinishedAt).not.toBeNull()

      const finished = await rpc<StayRegistrations>(t, k.frontDesk.cookie, 'registrations/finish', {
        stayId: b.stay.id,
        registrations: [british()],
        idDocument: { kind: 'uploaded', documentId: photo.data.id },
      })
      expect(finished.status).toBe(200)
      expect(finished.data.unfinished).toBeNull()
      expect(finished.data.can.finish).toBe(false)
      expect(finished.data.registrations).toHaveLength(1)
      expect(finished.data.registrations[0]).toMatchObject({
        cardNumber,
        idNumberMasked: 'A0•••••67',
        addressCity: 'London',
        idDocument: { id: photo.data.id },
      })
      expect((await stayRow(b.stay.id))?.registrationUnfinishedAt).toBeNull()

      const [event] = await auditFor(t, k.orgId, 'guest.registration_finished', b.id)
      expect(event?.actorName).toBe('Chiamaka Eze')
      expect(event?.after).toMatchObject({
        stayId: b.stay.id,
        cardNumber,
        idDocumentId: photo.data.id,
      })
      expect(JSON.stringify(event)).not.toContain('A01234567')
      const captured = await t.db
        .select({ id: auditEvents.id })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, k.orgId),
            eq(auditEvents.action, 'guest.id_document_captured'),
            eq(auditEvents.entityId, b.id),
          ),
        )
      expect(captured.length).toBe(1)

      const again = await rpc(t, k.frontDesk.cookie, 'registrations/finish', {
        stayId: b.stay.id,
        registrations: [british()],
        idDocument: { kind: 'none' },
      })
      expect(again.data.data?.code).toBe('REGISTRATION_ALREADY_FINISHED')
      const list = await rpc<FrontDeskList>(t, k.frontDesk.cookie, 'frontDesk/list', {
        propertyId: k.vi.id,
        tab: 'in_house',
      })
      expect(list.data.counts.unfinished).toBe(0)
      const state = await rpc<NightAuditState>(t, k.gm.cookie, 'nightAudit/state', {
        propertyId: k.vi.id,
      })
      expect(state.data.checks.some((c) => c.kind === 'unfinished_registrations')).toBe(false)
    })
  })

  it('a full registration with Finish details later ticked is never flagged', async () => {
    await freshDay()
    const b = await arrival()
    const photo = await upload(t, k.frontDesk.cookie, k.vi.id)
    const done = await checkIn(t, k.frontDesk.cookie, b.stay, room(3).id, {
      businessDate,
      registrations: [british()],
      idDocument: { kind: 'uploaded', documentId: photo.data.id },
      finishLater: true,
    })
    expect(done.status).toBe(200)
    expect((await stayRow(b.stay.id))?.registrationUnfinishedAt).toBeNull()
    expect((await auditFor(t, k.orgId, 'stay.registration_deferred', b.id)).length).toBe(0)
  })

  it('a walk-in finishes later too, its cover still required', async () => {
    await freshDay()
    const departure = addDays(businessDate, 1)
    const quoted = await quote(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: businessDate,
      departure,
    })
    const input = {
      booking: {
        idempotencyKey: newId(),
        propertyId: k.vi.id,
        guest: {
          kind: 'new',
          fields: {
            firstName: 'Emeka',
            lastName: 'Okoro',
            phone: '+2348034127790',
            nationality: 'NG',
          },
        },
        source: 'direct',
        stays: [
          {
            roomTypeId: k.types.dlk.id,
            ratePlanId: k.bar.id,
            arrival: businessDate,
            departure,
            adults: 1,
            children: 0,
            quoteHash: quoted.data.quoteHash,
            roomId: room(5).id,
          },
        ],
      },
      registrations: [{ lead: true, firstName: 'Emeka', lastName: 'Okoro', nationality: 'NG' }],
      idDocument: { kind: 'none' },
      printCard: false,
      durationSeconds: 25,
      finishLater: true,
    }
    const unpaid = await rpc(t, k.frontDesk.cookie, 'walkIn/checkIn', input)
    expect(unpaid.data.data?.code).toBe('NOT_COVERED')
    const done = await rpc<CheckedIn>(t, k.frontDesk.cookie, 'walkIn/checkIn', {
      ...input,
      payLater: { reason: 'Company will pay' },
    })
    expect(done.status).toBe(200)
    expect((await stayRow(done.data.stayId))?.registrationUnfinishedAt).not.toBeNull()
    const [deferred] = await auditFor(
      t,
      k.orgId,
      'stay.registration_deferred',
      done.data.reservationId,
    )
    expect(deferred?.after).toMatchObject({ walkIn: true })
  })

  it('lists a live hotel quick check-in on the owner report, then says when it was finished', async () => {
    await freshDay()
    await setHotel(t, k.vi.id, { liveSince: addDays(businessDate, -30) })
    const b = await arrival()
    expect((await quickCheckIn(b.stay, 4)).status).toBe(200)
    const read = () =>
      exceptionsOf(
        t.db,
        { organizationId: k.orgId } as Access,
        { id: k.vi.id, timeZone: 'Africa/Lagos', live: false },
        businessDate,
      )
    const before = (await read()).find((g) => g.type === 'registration_unfinished')
    expect(before?.items[0]).toMatchObject({ reason: 'Not finished yet', by: 'Chiamaka Eze' })
    expect(before?.items[0]?.title).toContain('Sarah Collins')
    const photo = await upload(t, k.frontDesk.cookie, k.vi.id)
    const finished = await rpc(t, k.gm.cookie, 'registrations/finish', {
      stayId: b.stay.id,
      registrations: [british()],
      idDocument: { kind: 'uploaded', documentId: photo.data.id },
    })
    expect(finished.status).toBe(200)
    const after = (await read()).find((g) => g.type === 'registration_unfinished')
    expect(after?.items[0]?.reason).toMatch(/^Finished .* by Tunde/)
    await setHotel(t, k.vi.id, { liveSince: null })
  })

  it('an undone quick check-in clears the flag and leaves no line on the owner report', async () => {
    await freshDay()
    await setHotel(t, k.vi.id, { liveSince: addDays(businessDate, -30) })
    const b = await arrival()
    const done = await quickCheckIn(b.stay, 5)
    expect(done.status).toBe(200)
    const undone = await rpc(t, k.frontDesk.cookie, 'checkIn/undo', {
      idempotencyKey: newId(),
      stayId: b.stay.id,
      version: (done.data as { version: number }).version,
    })
    expect(undone.status).toBe(200)
    const registrations = await rpc<StayRegistrations>(t, k.frontDesk.cookie, 'registrations/get', {
      stayId: b.stay.id,
    })
    expect(registrations.data.unfinished).toBeNull()
    const groups = await exceptionsOf(
      t.db,
      { organizationId: k.orgId } as Access,
      { id: k.vi.id, timeZone: 'Africa/Lagos', live: false },
      businessDate,
    )
    expect(groups.find((g) => g.type === 'registration_unfinished')).toBeUndefined()
    await setHotel(t, k.vi.id, { liveSince: null })
  })

  describe('blank cards', () => {
    it('prints 1 to 50 cards as one PDF, audited, for the desk of that hotel only', async () => {
      const printed = await rpc<{ url: string }>(t, k.frontDesk.cookie, 'documents/blankCards', {
        propertyId: k.vi.id,
        copies: 3,
      })
      expect(printed.status).toBe(200)
      expect(printed.data.url).toContain('/api/files/blank-registration-cards?t=')
      const res = await t.call(printed.data.url, {})
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('application/pdf')
      expect(res.headers.get('cache-control')).toBe('no-store')
      expect(pagesIn(Buffer.from(await res.arrayBuffer()))).toBe(3)
      const [event] = await t.db
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, k.orgId),
            eq(auditEvents.action, 'registration_card.blank_printed'),
          ),
        )
      expect(event).toMatchObject({ actorName: 'Chiamaka Eze', propertyId: k.vi.id })
      expect(event?.after).toEqual({ copies: 3 })

      for (const copies of [0, 51]) {
        const refused = await rpc(t, k.frontDesk.cookie, 'documents/blankCards', {
          propertyId: k.vi.id,
          copies,
        })
        expect(refused.status).toBe(400)
      }
      for (const who of [k.other, ikejaDesk, k.cashier]) {
        const refused = await rpc(t, who.cookie, 'documents/blankCards', {
          propertyId: k.vi.id,
          copies: 1,
        })
        expect(refused.status).toBeGreaterThanOrEqual(400)
      }
      const tampered = await t.call(`${printed.data.url.slice(0, -2)}xx`, {})
      expect(tampered.status).toBe(404)
    })
  })
})
