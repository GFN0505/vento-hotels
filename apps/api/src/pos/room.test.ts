// Post to room against the test database (spec: docs/specs/stage-3-post-to-room.md): a billed check
// goes to the in-house guest's folio, one posting per item category with its taxes, on the folio the
// stay's routing picks; the desk's "Room charges allowed" switch blocks it (and needs a reason to
// turn off); a room with no guest, a check with a payment on it, an unbilled check, another group
// and a person without the permission are all refused; a resend posts once.
import { addDays, dec, newId, type PosCheck, type PosInHouse, type PosMenu } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { posChecks } from '../db/schema/pos.ts'
import { switchFeature } from '../features/switches.ts'
import { setHotel } from '../finance/testing.ts'
import { folioOf, inHouse, type KoraFolios, koraFolios, openShift } from '../folios/testing.ts'
import { rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { seedPos } from '../seed/pos.ts'
import { loadAccess } from '../tenancy/access.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('post to room', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraFolios
  let emeka: Person
  let halima: Person
  let attendant: Person
  let menu: PosMenu
  let day = DAY
  let table = 0

  const stamp = () => ({
    propertyId: k.vi.id,
    idempotencyKey: newId(),
    occurredAt: new Date().toISOString(),
  })
  const outlet = () => {
    const found = menu.outlets.find((o) => o.name === 'Calabash restaurant')
    if (!found) throw new Error('no Calabash')
    return found
  }
  const itemId = (name: string) => {
    const found = menu.items.find((row) => row.name === name)
    if (!found) throw new Error(`no item ${name}`)
    return found.id
  }
  const call = <T>(who: Person, path: string, body: object) => rpc<T>(t, who.cookie, path, body)
  const guest = async (roomIndex = 0) => {
    day = addDays(day, 5)
    await setHotel(t, k.vi.id, { businessDate: day })
    return inHouse(t, k, day, roomIndex)
  }
  // A billed check: a Chapman (drink) and a Jollof (food).
  async function billed() {
    const id = newId()
    const tables = outlet().tables
    table = (table % tables.length) + 1
    await call(emeka, 'pos/check/open', {
      ...stamp(),
      id,
      outletId: outlet().id,
      tableId: tables[table - 1]?.id,
      covers: 1,
    })
    await call(emeka, 'pos/check/addLines', {
      ...stamp(),
      checkId: id,
      lines: [
        { id: newId(), itemId: itemId('Chapman'), seat: 1, quantity: 1 },
        { id: newId(), itemId: itemId('Jollof rice with chicken'), seat: 1, quantity: 1 },
      ],
    })
    const bill = await call<PosCheck>(emeka, 'pos/check/bill', { ...stamp(), checkId: id })
    return { id, total: bill.data.total }
  }
  const post = (
    who: Person,
    checkId: string,
    g: { stay: { id: string }; room: { id: string } },
    key = newId(),
  ) =>
    call<PosCheck>(who, 'pos/check/postToRoom', {
      ...stamp(),
      idempotencyKey: key,
      checkId,
      roomId: g.room.id,
      stayId: g.stay.id,
    })
  const posCharges = async (stayId: string, letter: 'A' | 'B' = 'A') =>
    (await folioOf(t, k.frontDesk, stayId, letter)).data.postings.items.filter(
      (p) => p.kind === 'charge' && (p.chargeCode === 'pos_food' || p.chargeCode === 'pos_drinks'),
    )

  beforeAll(async () => {
    k = await koraFolios(t)
    await switchFeature(t.db, k.orgId, { feature: 'restaurant_pos', to: 'on', reason: 'POS tests' })
    emeka = await person(t, k.orgId, 'Emeka Nwosu', 'waiter')
    halima = await person(t, k.orgId, 'Halima Bello', 'cashier')
    attendant = await person(t, k.orgId, 'Blessing Udo', 'room_attendant')
    for (const who of [emeka, halima, attendant]) await limitTo(t, k.owner, who, [k.vi.id])
    const access = await loadAccess(
      t.db,
      k.orgId,
      { id: k.gm.userId, name: 'Femi Adeyemi' },
      { allFeatures: true },
    )
    if (!access) throw new Error('no access')
    await t.db.transaction((tx) =>
      seedPos(tx, { organizationId: k.orgId, vi: k.vi.id, femi: access }),
    )
    menu = (await call<PosMenu>(emeka, 'pos/menu', { propertyId: k.vi.id })).data
  }, 180_000)

  it('posts a billed check to Folio A: one posting per category, taxes stored, audited, once', async () => {
    const g = await guest()
    const c = await billed()
    const key = newId()
    const done = await post(emeka, c.id, g, key)
    expect(done.status).toBe(200)
    expect(done.data.status).toBe('posted_to_room')
    const charges = await posCharges(g.stay.id)
    expect(charges.map((p) => p.chargeCode).sort()).toEqual(['pos_drinks', 'pos_food'])
    // The postings add up to the check's total to the kobo.
    expect(charges.reduce((sum, p) => sum.plus(p.gross), dec('0')).toFixed(2)).toBe(c.total)
    // A resend of the same key posts nothing more.
    expect((await post(emeka, c.id, g, key)).status).toBe(200)
    expect(await posCharges(g.stay.id)).toHaveLength(2)
    const events = await auditFor(t, k.orgId, 'pos_check.posted_to_room', c.id)
    expect(events).toHaveLength(1)
    expect(events[0]?.after).toMatchObject({ roomNumber: g.room.number, total: c.total })
    // It can't be posted or paid again.
    expect((await post(emeka, c.id, g)).data.data?.code).toBe('POS_CHECK_CLOSED')
  })

  it('follows routing: a stay whose Folio B pays everything posts there', async () => {
    const g = await guest()
    await rpc(t, k.frontDesk.cookie, 'folios/addB', {
      stayId: g.stay.id,
      payerName: 'Lumière SARL',
    })
    await rpc(t, k.frontDesk.cookie, 'folios/setRouting', {
      stayId: g.stay.id,
      routing: 'everything',
      reason: 'Company confirmed',
    })
    const c = await billed()
    expect((await post(halima, c.id, g)).status).toBe(200)
    expect(await posCharges(g.stay.id, 'B')).toHaveLength(2)
    expect(await posCharges(g.stay.id, 'A')).toHaveLength(0)
  })

  it('the desk switch blocks it, needs a reason to turn off, and turning it on lets it through', async () => {
    const g = await guest()
    const noReason = await rpc(t, k.frontDesk.cookie, 'folios/setRoomCharges', {
      stayId: g.stay.id,
      allowed: false,
    })
    expect(noReason.data.data?.code).toBe('ROOM_CHARGES_REASON_REQUIRED')
    const off = await rpc(t, k.frontDesk.cookie, 'folios/setRoomCharges', {
      stayId: g.stay.id,
      allowed: false,
      reason: 'Pays cash only',
    })
    expect(off.status).toBe(200)
    const list = await call<PosInHouse>(emeka, 'pos/inHouse', { propertyId: k.vi.id })
    expect(list.data.rooms.find((r) => r.stayId === g.stay.id)).toMatchObject({
      roomNumber: g.room.number,
      roomChargesAllowed: false,
    })
    const c = await billed()
    const refused = await post(emeka, c.id, g)
    expect(refused.data.data?.code).toBe('POS_ROOM_CHARGES_OFF')
    expect(refused.data.message).toBe(
      `Room ${g.room.number} can't take room charges. Send the guest to the front desk.`,
    )
    // Refused: nothing posted and the bill is still there to be paid another way.
    expect(await posCharges(g.stay.id)).toHaveLength(0)
    const [row] = await t.db.select().from(posChecks).where(eq(posChecks.id, c.id))
    expect(row?.status).toBe('billed')
    await rpc(t, k.frontDesk.cookie, 'folios/setRoomCharges', { stayId: g.stay.id, allowed: true })
    expect((await post(emeka, c.id, g)).status).toBe(200)
  })

  it('refuses an empty room, an unbilled or part-paid check, a stay in another room', async () => {
    const g = await guest()
    const other = await guest(1)
    const c = await billed()
    // Right stay, someone else's room.
    expect((await post(emeka, c.id, { stay: g.stay, room: other.room })).data.data?.code).toBe(
      'POS_NO_ROOM_GUEST',
    )
    // Not billed yet.
    const id = newId()
    await call(emeka, 'pos/check/open', {
      ...stamp(),
      id,
      outletId: outlet().id,
      tableId: outlet().tables[5]?.id,
      covers: 1,
    })
    expect((await post(emeka, id, g)).data.data?.code).toBe('POS_NOT_BILLED')
    // A payment on it: finish paying it there.
    await openShift(t, k, halima)
    await call(halima, 'pos/check/pay', {
      ...stamp(),
      checkId: c.id,
      lines: [{ id: newId(), method: 'cash', amount: '100.00' }],
    })
    expect((await post(emeka, c.id, g)).data.data?.code).toBe('POS_POST_PART_PAID')
  })

  it('needs the permission, and another group never sees the room', async () => {
    const g = await guest()
    const c = await billed()
    expect((await post(attendant, c.id, g)).status).toBe(403)
    expect((await post(k.other, c.id, g)).status).not.toBe(200)
    expect((await call(attendant, 'pos/inHouse', { propertyId: k.vi.id })).status).toBe(403)
    const rooms = await call<PosInHouse>(halima, 'pos/inHouse', { propertyId: k.vi.id })
    expect(rooms.data.rooms.some((r) => r.stayId === g.stay.id)).toBe(true)
    expect(rooms.data.rooms.every((r) => !('email' in r) && !('phone' in r))).toBe(true)
  })
})
