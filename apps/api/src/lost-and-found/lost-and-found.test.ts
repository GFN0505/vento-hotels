// Lost and found against the test database (spec: docs/specs/stage-2-lost-and-found.md): an item
// logged by an attendant, numbered per hotel and idempotent on its key, its photo checked and kept
// private, linked to the guest in the room or the last stay to leave it within 3 days, kept until
// its found date plus the group's retention days; the list by chip with ID documents first, the
// guest only for people who manage items; Guest contacted, Move, Returned and Dispose with their
// refusals (NOT_DUE, OWN, CLOSED, ID documents only destroyed) and audit events; an ID document's
// photo deleted from storage; the retention setting; other groups, other hotels and the switch.
import type { LoggedLostItem, LostItemDetail, LostItemsPage, RoomLostItem } from '@vento/shared'
import { addDays, newId } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { lostItems } from '../db/schema/lost-and-found.ts'
import { stays } from '../db/schema/reservations.ts'
import { switchFeature } from '../features/switches.ts'
import { setHotel } from '../finance/testing.ts'
import { inHouse, type KoraFolios, koraFolios } from '../folios/testing.ts'
import { rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

// A 1×1 PNG: a real image, but not the JPEG the phone sends.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
).toString('base64')
// A minimal JPEG (a 1×1 frame) carrying EXIF, which the API strips before storing it.
const segment = (marker: number, body: number[]) => [
  0xff,
  marker,
  (body.length + 2) >> 8,
  (body.length + 2) & 0xff,
  ...body,
]
const EXIF = [...'Exif'].map((c) => c.charCodeAt(0)).concat([0, 0, 9, 9, 9])
const JPEG = Buffer.from([
  0xff,
  0xd8,
  ...segment(0xe0, [1, 2, 3]),
  ...segment(0xe1, EXIF),
  ...segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]),
  ...segment(0xda, [5]),
  0x11,
  0x22,
  0xff,
  0xd9,
]).toString('base64')

// The same picture with other scan bytes: a second photo, to tell the two apart in storage.
const JPEG_2 = Buffer.from(
  Buffer.from(JPEG, 'base64').map((b, i, all) => (i === all.length - 3 ? 0x33 : b)),
).toString('base64')

describe.skipIf(!url)('lost and found', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraFolios
  let blessing: Person
  let grace: Person
  let ikejaAttendant: Person
  let day = DAY
  const fresh = async () => {
    day = addDays(day, 5)
    await setHotel(t, k.vi.id, { businessDate: day })
    return day
  }

  const log = (who: Person, patch: Record<string, unknown> = {}) =>
    rpc<LoggedLostItem>(t, who.cookie, 'lostItems/log', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      place: 'Lobby',
      description: 'Blue umbrella',
      storage: 'Housekeeping office, shelf B',
      occurredAt: new Date().toISOString(),
      ...patch,
    })
  const get = (who: Person, id: string) =>
    rpc<LostItemDetail>(t, who.cookie, 'lostItems/get', { id })
  const act = (who: Person, path: string, input: Record<string, unknown>) =>
    rpc<LostItemDetail>(t, who.cookie, `lostItems/${path}`, input)
  const list = async (who: Person, view: string, propertyId = k.vi.id) => {
    const read = await rpc<LostItemsPage>(t, who.cookie, 'lostItems/list', { propertyId, view })
    if (read.status !== 200) throw new Error(`list failed: ${read.data.message}`)
    return read.data
  }
  const rowOf = async (id: string) => {
    const [row] = await t.db.select().from(lostItems).where(eq(lostItems.id, id))
    if (!row) throw new Error('no row')
    return row
  }

  beforeAll(async () => {
    k = await koraFolios(t)
    const other = await rpc<{ organization: { id: string } }>(
      t,
      k.other.cookie,
      'organization/current',
      {},
    )
    for (const org of [k.orgId, other.data.organization.id]) {
      await switchFeature(t.db, org, { feature: 'housekeeping', to: 'on', reason: 'L&F tests' })
    }
    blessing = await person(t, k.orgId, 'Blessing Udo', 'room_attendant')
    grace = await person(t, k.orgId, 'Grace Akpan', 'housekeeping_supervisor')
    ikejaAttendant = await person(t, k.orgId, 'Peter Eko', 'room_attendant')
    for (const who of [blessing, grace]) await limitTo(t, k.owner, who, [k.vi.id])
    await limitTo(t, k.owner, ikejaAttendant, [k.ikeja.id])
  }, 120_000)

  it('logs an item numbered per hotel, once per key, linked to the guest in the room', async () => {
    const guest = await inHouse(t, k, await fresh(), 0)
    const key = newId()
    const first = await log(blessing, {
      idempotencyKey: key,
      place: undefined,
      roomId: guest.room.id,
      description: 'Silver wristwatch, bedside drawer',
      photo: { contentType: 'image/jpeg', data: JPEG },
    })
    expect(first.status).toBe(200)
    expect(first.data).toMatchObject({
      number: 'LF-0001',
      roomNumber: guest.room.number,
      place: null,
      description: 'Silver wristwatch, bedside drawer',
    })
    // The outbox sends it again: the same item, nothing new.
    const again = await log(blessing, {
      idempotencyKey: key,
      place: undefined,
      roomId: guest.room.id,
      description: 'Silver wristwatch, bedside drawer',
      photo: { contentType: 'image/jpeg', data: JPEG },
    })
    expect(again.data).toMatchObject({ id: first.data.id, number: 'LF-0001' })
    // The same key for another room is refused.
    const reused = await log(blessing, {
      idempotencyKey: key,
      place: undefined,
      roomId: k.dlk[1]?.id,
    })
    expect(reused.data.data?.code).toBe('IDEMPOTENCY_CONFLICT')
    expect((await log(blessing)).data.number).toBe('LF-0002')

    const row = await rowOf(first.data.id)
    expect(row).toMatchObject({
      status: 'stored',
      stayId: guest.stay.id,
      foundByName: 'Blessing Udo',
      foundBusinessDate: day,
      storage: 'Housekeeping office, shelf B',
      photoContentType: 'image/jpeg',
    })
    // Kept 90 days from the date it was found (today in Lagos: the phone's clock, not the business
    // date the tests moved on).
    expect(row.keptUntil).toBe(
      addDays(new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }), 90),
    )
    // The photo is private, under ids only, with its EXIF gone.
    expect(row.photoKey).toBe(`lost-items/${k.orgId}/${k.vi.id}/${key}.jpg`)
    const file = t.privateStorage.files.get(row.photoKey ?? '')
    expect(file).toBeDefined()
    expect(Buffer.from(file ?? []).includes(Buffer.from('Exif'))).toBe(false)
    const [event] = await auditFor(t, k.orgId, 'lost_item.logged', first.data.id)
    expect(event).toMatchObject({ actorName: 'Blessing Udo', propertyId: k.vi.id })
    expect(event?.after).toMatchObject({ number: 'LF-0001', photo: true, stayId: guest.stay.id })
    expect(await auditFor(t, k.orgId, 'lost_item.logged', first.data.id)).toHaveLength(1)

    // The room page's card: items found in this room on the business date.
    const room = await rpc<RoomLostItem[]>(t, blessing.cookie, 'lostItems/room', {
      propertyId: k.vi.id,
      roomId: guest.room.id,
    })
    expect(room.data.map((i) => i.number)).toEqual(['LF-0001'])
    // The form suggests the storage places used lately.
    const options = await rpc<{ places: string[]; rooms: unknown[] }>(
      t,
      blessing.cookie,
      'lostItems/options',
      { propertyId: k.vi.id },
    )
    expect(options.data.places).toContain('Housekeeping office, shelf B')
    expect(options.data.rooms.length).toBeGreaterThan(0)
  })

  it('links to the last stay to leave the room within 3 days, and keeps the phone time', async () => {
    const guest = await inHouse(t, k, await fresh(), 2)
    await t.db
      .update(stays)
      .set({
        status: 'checked_out',
        checkedOutAt: new Date(Date.now() - 24 * 3600_000),
        checkedOutByName: 'Chiamaka Eze',
        checkedOutBusinessDate: day,
      })
      .where(eq(stays.id, guest.stay.id))
    const at = new Date(Date.now() - 2 * 3600_000).toISOString()
    const found = await log(blessing, { place: undefined, roomId: guest.room.id, occurredAt: at })
    expect(await rowOf(found.data.id)).toMatchObject({
      stayId: guest.stay.id,
      foundAt: new Date(at),
    })
    // Left more than three days before: no stay.
    await t.db
      .update(stays)
      .set({ checkedOutAt: new Date(Date.now() - 4 * 24 * 3600_000) })
      .where(eq(stays.id, guest.stay.id))
    const later = await log(blessing, { place: undefined, roomId: guest.room.id })
    expect((await rowOf(later.data.id)).stayId).toBeNull()
    // A phone clock far ahead falls back to the server's time.
    const ahead = await log(blessing, {
      occurredAt: new Date(Date.now() + 3600_000).toISOString(),
    })
    expect((await rowOf(ahead.data.id)).foundAt.getTime()).toBeLessThanOrEqual(Date.now())
  })

  it('refuses a photo that is not a JPEG, a room not at the hotel, and no room or place', async () => {
    const png = await log(blessing, { photo: { contentType: 'image/jpeg', data: PNG } })
    expect(png.data.data?.code).toBe('LOST_ITEM_PHOTO_INVALID')
    const both = await log(blessing, { roomId: k.dlk[0]?.id })
    expect(both.status).toBe(400)
    const neither = await log(blessing, { place: undefined })
    expect(neither.status).toBe(400)
    const unknown = await log(k.owner, { place: undefined, roomId: newId() })
    expect(unknown.data.data?.code).toBe('LOST_ITEM_ROOM_NOT_FOUND')
  })

  it('shows the list by chip, ID documents first, and the guest only to people who manage', async () => {
    const guest = await inHouse(t, k, await fresh(), 3)
    const passport = await log(blessing, {
      place: undefined,
      roomId: guest.room.id,
      description: 'Passport, green',
      idDocuments: true,
    })
    const held = await list(blessing, 'held')
    expect(held.items[0]?.id).toBe(passport.data.id)
    expect(held.counts.held).toBe(held.total)
    expect(held.can).toEqual({ log: true, manage: false })
    const due = await list(grace, 'due')
    expect(due.items.map((i) => i.id)).toContain(passport.data.id)
    expect(due.counts.due).toBe(due.total)

    const seen = await get(blessing, passport.data.id)
    expect(seen.status).toBe(200)
    expect(seen.data.stay).toBeNull()
    expect(seen.data.can.manage).toBe(false)
    const managed = await get(k.frontDesk, passport.data.id)
    expect(managed.data.stay).toMatchObject({ reservationNumber: guest.number, inHouse: true })
    expect(managed.data.can).toMatchObject({ manage: true, dispose: ['destroyed'], own: false })
  })

  it('records Guest contacted and Move with their audit, and refuses attendants', async () => {
    const item = await log(blessing, { description: 'Gold earring' })
    const refused = await act(blessing, 'contacted', { id: item.data.id, note: 'Called the guest' })
    expect(refused.status).toBe(403)
    const contacted = await act(grace, 'contacted', { id: item.data.id, note: 'In safe, called' })
    expect(contacted.data).toMatchObject({ status: 'stored', contacted: true })
    const moved = await act(grace, 'move', { id: item.data.id, storage: 'Safe' })
    expect(moved.data.storage).toBe('Safe')
    const [event] = await auditFor(t, k.orgId, 'lost_item.moved', item.data.id)
    expect(event).toMatchObject({
      actorName: 'Grace Akpan',
      before: expect.objectContaining({ storage: 'Housekeeping office, shelf B' }),
      after: expect.objectContaining({ storage: 'Safe' }),
    })
    expect(moved.data.history.map((h) => h.text)).toEqual([
      'Logged',
      'Guest contacted: In safe, called',
      'Moved to Safe',
    ])
  })

  it('returns an item once; a second action is refused CLOSED', async () => {
    const item = await log(blessing, { description: 'Phone charger, black' })
    const returned = await act(k.frontDesk, 'return', {
      id: item.data.id,
      returnedTo: 'Ada Obi',
      note: 'Showed her booking and described it',
    })
    expect(returned.data).toMatchObject({
      status: 'returned',
      returnedTo: 'Ada Obi',
      closedOn: day,
    })
    const again = await act(grace, 'dispose', { id: item.data.id, how: 'disposed', note: 'Old' })
    expect(again.data.data?.code).toBe('LOST_ITEM_CLOSED')
    const move = await act(grace, 'move', { id: item.data.id, storage: 'Safe' })
    expect(move.data.data?.code).toBe('LOST_ITEM_CLOSED')
    expect(await auditFor(t, k.orgId, 'lost_item.returned', item.data.id)).toHaveLength(1)
    expect((await list(grace, 'closed')).items.map((i) => i.id)).toContain(item.data.id)
  })

  it('disposes only when due, never by whoever logged it, and ID documents only destroyed', async () => {
    const umbrella = await log(blessing, { description: 'Black umbrella' })
    const early = await act(grace, 'dispose', {
      id: umbrella.data.id,
      how: 'disposed',
      note: 'Old',
    })
    expect(early.data.data?.code).toBe('LOST_ITEM_NOT_DUE')
    // Past kept until on the hotel's business date: due to dispose.
    const row = await rowOf(umbrella.data.id)
    await setHotel(t, k.vi.id, { businessDate: addDays(row.keptUntil, 1) })
    expect((await list(grace, 'due')).items.map((i) => i.id)).toContain(umbrella.data.id)
    const graceOwn = await log(grace, { description: 'Torch' })
    await t.db
      .update(lostItems)
      .set({ keptUntil: addDays(row.keptUntil, -1) })
      .where(eq(lostItems.id, graceOwn.data.id))
    const own = await act(grace, 'dispose', { id: graceOwn.data.id, how: 'disposed', note: 'Old' })
    expect(own.data.data?.code).toBe('OWN_LOST_ITEM')
    const done = await act(grace, 'dispose', {
      id: umbrella.data.id,
      how: 'disposed',
      note: 'Given to charity',
    })
    expect(done.data).toMatchObject({ status: 'disposed', disposal: 'disposed' })
    await setHotel(t, k.vi.id, { businessDate: day })

    // ID documents: destroyed at any time, never just disposed, and their photo leaves storage.
    const passport = await log(blessing, {
      description: 'Passport',
      idDocuments: true,
      photo: { contentType: 'image/jpeg', data: JPEG },
    })
    const key = (await rowOf(passport.data.id)).photoKey ?? ''
    expect(t.privateStorage.files.has(key)).toBe(true)
    const thrown = await act(grace, 'dispose', {
      id: passport.data.id,
      how: 'disposed',
      note: 'Old',
    })
    expect(thrown.data.data?.code).toBe('LOST_ITEM_ID_DOCUMENTS')
    const destroyed = await act(grace, 'dispose', {
      id: passport.data.id,
      how: 'destroyed',
      note: 'Shredded with Tunde present',
    })
    expect(destroyed.data).toMatchObject({
      status: 'disposed',
      disposal: 'destroyed',
      hasPhoto: false,
    })
    expect(t.privateStorage.files.has(key)).toBe(false)
    expect(await rowOf(passport.data.id)).toMatchObject({ photoKey: null })
    expect((await rowOf(passport.data.id)).photoDeletedAt).not.toBeNull()
    const [event] = await auditFor(t, k.orgId, 'lost_item.disposed', passport.data.id)
    expect(event?.after).toMatchObject({ disposal: 'destroyed', photoDeleted: true })

    // Returned ID documents lose their photo too.
    const card = await log(blessing, {
      description: 'Driver’s licence',
      idDocuments: true,
      photo: { contentType: 'image/jpeg', data: JPEG },
    })
    const cardKey = (await rowOf(card.data.id)).photoKey ?? ''
    await act(k.frontDesk, 'return', { id: card.data.id, returnedTo: 'Owner', note: 'Matched ID' })
    expect(t.privateStorage.files.has(cardKey)).toBe(false)
  })

  it('shows the photo for 60 seconds to managers and the logger, not to other loggers', async () => {
    const item = await log(blessing, { photo: { contentType: 'image/jpeg', data: JPEG } })
    const mine = await rpc<{ expiresInSeconds: number }>(t, blessing.cookie, 'lostItems/photo', {
      id: item.data.id,
    })
    expect(mine.data.expiresInSeconds).toBe(60)
    expect((await rpc(t, grace.cookie, 'lostItems/photo', { id: item.data.id })).status).toBe(200)
    const maintenance = await person(t, k.orgId, 'Sani Bello', 'maintenance')
    await limitTo(t, k.owner, maintenance, [k.vi.id])
    expect((await rpc(t, maintenance.cookie, 'lostItems/photo', { id: item.data.id })).status).toBe(
      403,
    )
  })

  it('keeps other groups and hotels out', async () => {
    const item = await log(blessing)
    expect((await get(k.other, item.data.id)).status).toBe(404)
    expect((await get(ikejaAttendant, item.data.id)).status).toBe(404)
    expect((await act(k.other, 'move', { id: item.data.id, storage: 'Safe' })).status).toBe(404)
    expect((await rpc(t, k.other.cookie, 'lostItems/photo', { id: item.data.id })).status).toBe(404)
    // Logging at a hotel outside the person's access is refused; their own hotel's list is empty.
    expect((await log(ikejaAttendant)).status).toBe(404)
    expect((await list(ikejaAttendant, 'held', k.ikeja.id)).total).toBe(0)
    const listOther = await rpc(t, k.other.cookie, 'lostItems/list', { propertyId: k.vi.id })
    expect(listOther.status).toBe(404)
  })

  it('changes the retention for the group (owner or GM), and new items follow it', async () => {
    const refused = await rpc(t, grace.cookie, 'lostItems/setRetention', { days: 60 })
    expect(refused.status).toBe(403)
    const tooShort = await rpc(t, k.gm.cookie, 'lostItems/setRetention', { days: 10 })
    expect(tooShort.status).toBe(400)
    const set = await rpc<{ days: number }>(t, k.gm.cookie, 'lostItems/setRetention', { days: 60 })
    expect(set.data).toEqual({ days: 60, canChange: true })
    const [event] = await auditFor(t, k.orgId, 'group_settings.changed', k.orgId)
    expect(event).toMatchObject({
      before: { lostItemRetentionDays: 90 },
      after: expect.objectContaining({ lostItemRetentionDays: 60 }),
    })
    const read = await rpc<{ days: number; canChange: boolean }>(
      t,
      grace.cookie,
      'lostItems/retention',
      {},
    )
    expect(read.data).toEqual({ days: 60, canChange: false })
    const item = await log(blessing)
    const row = await rowOf(item.data.id)
    expect(row.keptUntil).toBe(
      addDays(new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }), 60),
    )
    await rpc(t, k.owner.cookie, 'lostItems/setRetention', { days: 90 })
  })

  it('refuses people without the permission, and everyone with housekeeping off', async () => {
    const hr = await person(t, k.orgId, 'Ngozi HR', 'hr')
    expect((await log(hr)).status).toBe(403)
    expect((await rpc(t, hr.cookie, 'lostItems/list', { propertyId: k.vi.id })).status).toBe(403)
    await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'off', reason: 'L&F off' })
    const off = await log(blessing)
    expect(off.data.data?.code).toBe('FEATURE_OFF')
    await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'on', reason: 'L&F on' })
  })

  it('links the stay that was in the room when it was found, after a turnover', async () => {
    const earlier = await inHouse(t, k, await fresh(), 4)
    const hour = 3600_000
    await t.db
      .update(stays)
      .set({
        status: 'checked_out',
        checkedInAt: new Date(Date.now() - 48 * hour),
        checkedOutAt: new Date(Date.now() - 5 * hour),
        checkedOutByName: 'Chiamaka Eze',
        checkedOutBusinessDate: day,
      })
      .where(eq(stays.id, earlier.stay.id))
    // The next guest in the same room since an hour ago.
    const later = await inHouse(t, k, await fresh(), 5)
    await t.db
      .update(stays)
      .set({ roomId: earlier.room.id, checkedInAt: new Date(Date.now() - hour) })
      .where(eq(stays.id, later.stay.id))
    const room = { place: undefined, roomId: earlier.room.id }
    // Found while the first guest was still in (logged on the phone, sent later).
    const during = await log(blessing, {
      ...room,
      occurredAt: new Date(Date.now() - 6 * hour).toISOString(),
    })
    expect((await rowOf(during.data.id)).stayId).toBe(earlier.stay.id)
    // Found between the two: the one who had just left.
    const between = await log(blessing, {
      ...room,
      occurredAt: new Date(Date.now() - 2 * hour).toISOString(),
    })
    expect((await rowOf(between.data.id)).stayId).toBe(earlier.stay.id)
    // Found now: the guest in the room now.
    const now = await log(blessing, room)
    expect((await rowOf(now.data.id)).stayId).toBe(later.stay.id)
  })

  it('shows an attendant no guest, notes or names, only what happened', async () => {
    const guest = await inHouse(t, k, await fresh(), 1)
    const item = await log(blessing, {
      place: undefined,
      roomId: guest.room.id,
      description: 'Reading glasses',
    })
    await act(grace, 'contacted', { id: item.data.id, note: 'Guest Ada Obi called on 0803' })
    await act(k.frontDesk, 'return', {
      id: item.data.id,
      returnedTo: 'Ada Obi',
      note: 'Showed her passport',
    })
    const seen = await get(blessing, item.data.id)
    expect(seen.data).toMatchObject({
      stay: null,
      contactNote: null,
      returnedTo: null,
      closeNote: null,
      closedByName: null,
    })
    expect(seen.data.history.map((h) => h.text)).toEqual(['Logged', 'Guest contacted', 'Returned'])
    expect(JSON.stringify(seen.data)).not.toMatch(/Ada Obi|0803|passport/)
    const managed = await get(grace, item.data.id)
    expect(managed.data.returnedTo).toBe('Ada Obi')
  })

  it('records every look at an ID document’s photo', async () => {
    const passport = await log(blessing, {
      description: 'ID card',
      idDocuments: true,
      photo: { contentType: 'image/jpeg', data: JPEG },
    })
    const seen = await rpc(t, grace.cookie, 'lostItems/photo', { id: passport.data.id })
    expect(seen.status).toBe(200)
    const [event] = await auditFor(t, k.orgId, 'lost_item.photo_viewed', passport.data.id)
    expect(event).toMatchObject({
      actorName: 'Grace Akpan',
      after: { number: passport.data.number },
    })
    // Another item's photo isn't an ID document: no event.
    const bag = await log(blessing, { photo: { contentType: 'image/jpeg', data: JPEG } })
    await rpc(t, grace.cookie, 'lostItems/photo', { id: bag.data.id })
    expect(await auditFor(t, k.orgId, 'lost_item.photo_viewed', bag.data.id)).toHaveLength(0)
  })

  it('refuses the same key for anything else, never overwrites the first photo, and replays after a move', async () => {
    const key = newId()
    const first = await log(blessing, {
      idempotencyKey: key,
      description: 'Silk scarf',
      photo: { contentType: 'image/jpeg', data: JPEG },
    })
    const stored = (await rowOf(first.data.id)).photoKey ?? ''
    const original = t.privateStorage.files.get(stored)
    // The same request with other photo bytes: the first item, and its photo untouched.
    const twin = await log(blessing, {
      idempotencyKey: key,
      description: 'Silk scarf',
      photo: { contentType: 'image/jpeg', data: JPEG_2 },
    })
    expect(twin.data.id).toBe(first.data.id)
    expect(t.privateStorage.files.get(stored)).toEqual(original)
    for (const patch of [
      { description: 'Wool scarf' },
      { storage: 'Safe' },
      { idDocuments: true },
      { place: 'Pool' },
    ]) {
      const other = await log(blessing, {
        idempotencyKey: key,
        description: 'Silk scarf',
        photo: { contentType: 'image/jpeg', data: JPEG },
        ...patch,
      })
      expect(other.data.data?.code).toBe('IDEMPOTENCY_CONFLICT')
    }
    const noPhoto = await log(blessing, { idempotencyKey: key, description: 'Silk scarf' })
    expect(noPhoto.data.data?.code).toBe('IDEMPOTENCY_CONFLICT')
    // Moved since: the outbox's resend still finds it.
    await act(grace, 'move', { id: first.data.id, storage: 'Safe' })
    const resent = await log(blessing, {
      idempotencyKey: key,
      description: 'Silk scarf',
      photo: { contentType: 'image/jpeg', data: JPEG },
    })
    expect(resent.data.id).toBe(first.data.id)
    // The key is already an item's at Victoria Island; at Ikeja it is refused, not a server error.
    const ikeja = await rpc<LoggedLostItem>(t, ikejaAttendant.cookie, 'lostItems/log', {
      idempotencyKey: key,
      propertyId: k.ikeja.id,
      place: 'Lobby',
      description: 'Silk scarf',
      storage: 'Housekeeping office',
      occurredAt: new Date().toISOString(),
    })
    expect(ikeja.status).toBe(409)
    expect(ikeja.data.data?.code).toBe('IDEMPOTENCY_CONFLICT')
  })

  it('returns or destroys an ID document even when deleting its photo fails, and logs it', async () => {
    const licence = await log(blessing, {
      description: 'Driver’s licence',
      idDocuments: true,
      photo: { contentType: 'image/jpeg', data: JPEG },
    })
    const key = (await rowOf(licence.data.id)).photoKey ?? ''
    const storage = t.privateStorage
    const remove = storage.delete.bind(storage)
    storage.delete = async () => {
      throw new Error('storage down')
    }
    try {
      const destroyed = await act(grace, 'dispose', {
        id: licence.data.id,
        how: 'destroyed',
        note: 'Shredded with Tunde present',
      })
      expect(destroyed.status).toBe(200)
    } finally {
      storage.delete = remove
    }
    expect(await rowOf(licence.data.id)).toMatchObject({ status: 'disposed', photoKey: null })
    // Left in the private bucket, named by no row (logged, not retried).
    expect(storage.files.has(key)).toBe(true)
  })
})
