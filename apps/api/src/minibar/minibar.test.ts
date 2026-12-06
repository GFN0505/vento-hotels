// Minibar against the test database (spec: docs/specs/stage-2-minibar.md, "Tests"): the price list
// per hotel and who edits it; a posting on an in-house guest's folio through the Stage 1 pieces
// (routing, business date, tax lines per item category); a departed guest whose folio is still
// open; a closed folio's late charge and its resolve; the refusals; the key's resend and reuse; a
// posting from the outbox; who may post; other groups, other hotels and the housekeeping switch.
import type {
  ChartRoom,
  FolioPage,
  LateCharges,
  MinibarItem,
  MinibarList,
  MinibarPosted,
  MyRooms,
} from '@vento/shared'
import { addDays, dec, newId, toAmount } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { folioPostings, folios } from '../db/schema/folios.ts'
import { lateCharges } from '../db/schema/minibar.ts'
import { stays } from '../db/schema/reservations.ts'
import { switchFeature } from '../features/switches.ts'
import { setHotel } from '../finance/testing.ts'
import { folioOf, inHouse, type KoraFolios, koraFolios } from '../folios/testing.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { assign } from '../tape-chart/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('minibar', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraFolios
  let blessing: Person
  let grace: Person
  let ikejaAttendant: Person
  let coke: MinibarItem
  let cashew: MinibarItem
  let day = DAY
  const fresh = async () => {
    day = addDays(day, 5)
    await setHotel(t, k.vi.id, { businessDate: day })
    return day
  }
  const guest = async () => inHouse(t, k, await fresh(), 0)

  const save = (who: Person, patch: Record<string, unknown>) =>
    rpc<MinibarItem>(t, who.cookie, 'minibar/saveItem', {
      propertyId: k.vi.id,
      taxCategory: 'beverage',
      ...patch,
    })
  const post = (
    who: Person,
    g: { stay: { id: string }; room: { id: string } },
    patch: Record<string, unknown> = {},
  ) =>
    rpc<MinibarPosted>(t, who.cookie, 'minibar/post', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      roomId: g.room.id,
      stayId: g.stay.id,
      occurredAt: new Date().toISOString(),
      lines: [
        { itemId: coke.id, qty: 2 },
        { itemId: cashew.id, qty: 1 },
      ],
      ...patch,
    })
  const minibarCharges = (page: FolioPage) =>
    page.postings.items.filter((p) => p.kind === 'charge' && p.chargeCode === 'minibar')
  // Checked out with its folios as the check-out leaves them (settled), or still open.
  const checkOutInDb = async (stayId: string, settle: boolean) => {
    await t.db
      .update(stays)
      .set({
        status: 'checked_out',
        checkedOutAt: new Date(),
        checkedOutByName: 'Chiamaka Eze',
        checkedOutBusinessDate: day,
      })
      .where(eq(stays.id, stayId))
    if (settle) {
      await t.db
        .update(folios)
        .set({ status: 'settled', settledAt: new Date(), settledBusinessDate: day })
        .where(eq(folios.stayId, stayId))
    }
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
      await switchFeature(t.db, org, { feature: 'housekeeping', to: 'on', reason: 'Minibar tests' })
    }
    blessing = await person(t, k.orgId, 'Blessing Udo', 'room_attendant')
    grace = await person(t, k.orgId, 'Grace Akpan', 'housekeeping_supervisor')
    ikejaAttendant = await person(t, k.orgId, 'Peter Eko', 'room_attendant')
    for (const who of [blessing, grace]) await limitTo(t, k.owner, who, [k.vi.id])
    await limitTo(t, k.owner, ikejaAttendant, [k.ikeja.id])
    coke = (await save(grace, { name: 'Coca-Cola', price: '2500' })).data
    cashew = (await save(grace, { name: 'Cashew nuts', price: '5000', taxCategory: 'food' })).data
  }, 120_000)

  describe('the price list', () => {
    it('is edited by a supervisor, audited, and read by attendants', async () => {
      expect(coke).toMatchObject({ price: '2500.00', taxCategory: 'beverage', active: true })
      const water = await save(grace, { name: 'Water 75cl', price: '1000' })
      const changed = await save(grace, { id: water.data.id, name: 'Water 75cl', price: '1200' })
      expect(changed.data.price).toBe('1200.00')
      const [event] = await auditFor(t, k.orgId, 'minibar_item.changed', water.data.id)
      expect(event).toMatchObject({
        actorName: 'Grace Akpan',
        before: expect.objectContaining({ price: '1000.00' }),
        after: expect.objectContaining({ price: '1200.00' }),
      })
      expect(await auditFor(t, k.orgId, 'minibar_item.created', water.data.id)).toHaveLength(1)

      const archived = await rpc(t, grace.cookie, 'minibar/archiveItem', {
        propertyId: k.vi.id,
        id: water.data.id,
      })
      expect(archived.status).toBe(200)
      expect(await auditFor(t, k.orgId, 'minibar_item.archived', water.data.id)).toHaveLength(1)
      const list = await rpc<MinibarList>(t, blessing.cookie, 'minibar/items', {
        propertyId: k.vi.id,
      })
      expect(list.data.canEdit).toBe(false)
      expect(list.data.items.map((i) => i.name)).toEqual(['Cashew nuts', 'Coca-Cola'])
    })

    it('refuses a name already on the list, and attendants and front desk editing it', async () => {
      const twin = await save(grace, { name: 'coca-cola', price: '3000' })
      expect(twin.data.data?.code).toBe('MINIBAR_NAME_TAKEN')
      for (const who of [blessing, k.frontDesk]) {
        const refused = await save(who, { name: 'Chapman can', price: '2500' })
        expect(refused.status).toBe(403)
      }
      const zero = await save(grace, { name: 'Free water', price: '0' })
      expect(zero.status).toBe(400)
    })
  })

  describe('posting', () => {
    it('posts one charge per item to Folio A on the business date, taxes inside each', async () => {
      const g = await guest()
      const posted = await post(blessing, g)
      expect(posted.data).toEqual({
        outcome: 'posted',
        roomNumber: g.room.number,
        total: '10000.00',
        folio: 'A',
      })
      const page = await folioOf(t, k.frontDesk, g.stay.id)
      const charges = minibarCharges(page.data)
      expect(charges.map((c) => [c.description, c.gross, c.department, c.businessDate])).toEqual([
        ['Minibar · Coca-Cola × 2', '5000.00', 'beverage', day],
        ['Minibar · Cashew nuts × 1', '5000.00', 'beverage', day],
      ])
      for (const charge of charges) {
        expect(charge.byName).toBe('Blessing Udo')
        expect(charge.taxLines.length).toBe(3)
        const sum = charge.taxLines.reduce((s, l) => s.plus(l.amount), dec(charge.net))
        expect(toAmount(sum.plus(charge.rounding))).toBe(charge.gross)
      }
      const rows = await t.db
        .select({ taxCategory: folioPostings.taxCategory })
        .from(folioPostings)
        .where(eq(folioPostings.id, charges[1]?.id ?? ''))
      expect(rows[0]?.taxCategory).toBe('food')
      expect(page.data.folios[0]?.balance).toBe('10000.00')

      const [event] = await auditFor(
        t,
        k.orgId,
        'minibar.posted',
        page.data.folios[0]?.id ?? undefined,
      )
      expect(event).toMatchObject({
        actorName: 'Blessing Udo',
        businessDate: day,
        after: expect.objectContaining({
          roomNumber: g.room.number,
          stayId: g.stay.id,
          total: '10000.00',
          folio: 'A',
          syncedAt: null,
        }),
      })
    })

    it('follows routing: everything goes to Folio B', async () => {
      const g = await guest()
      await rpc(t, k.frontDesk.cookie, 'folios/addB', {
        stayId: g.stay.id,
        payerName: 'Lumière SARL',
      })
      const routed = await rpc(t, k.frontDesk.cookie, 'folios/setRouting', {
        stayId: g.stay.id,
        routing: 'everything',
        reason: 'Company confirmed',
      })
      expect(routed.status).toBe(200)
      const posted = await post(grace, g, { lines: [{ itemId: coke.id, qty: 1 }] })
      expect(posted.data).toMatchObject({ outcome: 'posted', folio: 'B', total: '2500.00' })
      const b = await folioOf(t, k.frontDesk, g.stay.id, 'B')
      expect(minibarCharges(b.data).map((c) => c.gross)).toEqual(['2500.00'])
    })

    it('posts once for two sends of one key at the same moment, and refuses the key with other lines', async () => {
      const g = await guest()
      const key = newId()
      // Sent twice at once (a retry racing the first): one posting set, the same answer.
      const [first, again] = await Promise.all([
        post(blessing, g, { idempotencyKey: key }),
        post(blessing, g, { idempotencyKey: key }),
      ])
      expect(first.status).toBe(200)
      expect(again.data).toEqual(first.data)
      const page = await folioOf(t, k.frontDesk, g.stay.id)
      expect(minibarCharges(page.data)).toHaveLength(2)
      const reused = await post(blessing, g, {
        idempotencyKey: key,
        lines: [{ itemId: coke.id, qty: 5 }],
      })
      expect(reused.data.data?.code).toBe('IDEMPOTENCY_CONFLICT')
    })

    it('keeps the phone time of a posting synced later, on the business date it arrives', async () => {
      const g = await guest()
      const then = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
      const posted = await post(blessing, g, { occurredAt: then })
      expect(posted.status).toBe(200)
      const page = await folioOf(t, k.frontDesk, g.stay.id)
      expect(minibarCharges(page.data)[0]?.businessDate).toBe(day)
      const [event] = await auditFor(
        t,
        k.orgId,
        'minibar.posted',
        page.data.folios[0]?.id ?? undefined,
      )
      const after = event?.after as { occurredAt: string; syncedAt: string | null }
      expect(after.occurredAt).toBe(then)
      expect(after.syncedAt).not.toBeNull()
    })

    it('charges the price now, not the one the phone had', async () => {
      const g = await guest()
      const juice = (await save(grace, { name: 'Chivita juice', price: '3000' })).data
      await save(grace, { id: juice.id, name: 'Chivita juice', price: '3500' })
      const posted = await post(blessing, g, { lines: [{ itemId: juice.id, qty: 1 }] })
      expect(posted.data.total).toBe('3500.00')
      await rpc(t, grace.cookie, 'minibar/archiveItem', { propertyId: k.vi.id, id: juice.id })
      const gone = await post(blessing, g, { lines: [{ itemId: juice.id, qty: 1 }] })
      expect(gone.data.data?.code).toBe('MINIBAR_ITEM_GONE')
    })
  })

  describe('a guest who has left', () => {
    it('posts to the folio still open', async () => {
      const g = await guest()
      await rpc(t, k.frontDesk.cookie, 'postings/charge', {
        idempotencyKey: newId(),
        id: newId(),
        stayId: g.stay.id,
        letter: 'A',
        chargeCode: 'laundry',
        qty: 1,
        unitGross: '8000',
      })
      await checkOutInDb(g.stay.id, false)
      const posted = await post(blessing, g)
      expect(posted.data).toMatchObject({ outcome: 'posted', folio: 'A' })
    })

    // A guest gone with the folio settled, and `who` counting the minibar afterwards.
    const lateChargeBy = async (who: Person) => {
      const g = await guest()
      await rpc(t, k.frontDesk.cookie, 'postings/charge', {
        idempotencyKey: newId(),
        id: newId(),
        stayId: g.stay.id,
        letter: 'A',
        chargeCode: 'laundry',
        qty: 1,
        unitGross: '8000',
      })
      await checkOutInDb(g.stay.id, true)
      const before = await folioOf(t, k.frontDesk, g.stay.id)
      const posted = await post(who, g)
      expect(posted.data).toEqual({
        outcome: 'late_charge',
        roomNumber: g.room.number,
        total: '10000.00',
        folio: null,
      })
      const after = await folioOf(t, k.frontDesk, g.stay.id)
      expect(after.data.postings.items).toHaveLength(before.data.postings.items.length)
      const list = await rpc<LateCharges>(t, k.frontDesk.cookie, 'minibar/lateCharges', {
        propertyId: k.vi.id,
      })
      const row = list.data.items.find((i) => i.roomNumber === g.room.number)
      if (!row) throw new Error('no late charge listed')
      return row
    }
    const resolve = (who: Person, id: string, extra: Record<string, unknown>) =>
      rpc(t, who.cookie, 'minibar/resolveLateCharge', { id, note: 'Paid at the desk', ...extra })

    it('makes a late charge when the folio is closed; collected needs a reference, once', async () => {
      const row = await lateChargeBy(blessing)
      expect(row).toMatchObject({ total: '10000.00', byName: 'Blessing Udo', own: false })
      expect(row.lines).toEqual([
        { name: 'Coca-Cola', qty: 2, amount: '5000.00' },
        { name: 'Cashew nuts', qty: 1, amount: '5000.00' },
      ])
      const made = await auditFor(t, k.orgId, 'minibar.late_charge', row.id)
      expect(made[0]).toMatchObject({ actorName: 'Blessing Udo' })
      const notDesk = await rpc(t, blessing.cookie, 'minibar/lateCharges', { propertyId: k.vi.id })
      expect(notDesk.status).toBe(403)

      const noReference = await resolve(k.frontDesk, row.id, { outcome: 'collected' })
      expect(noReference.status).toBe(400)
      const done = await resolve(k.frontDesk, row.id, {
        outcome: 'collected',
        reference: 'RRN 412038877001',
      })
      expect(done.status).toBe(200)
      const again = await resolve(k.frontDesk, row.id, { outcome: 'collected', reference: 'X-1' })
      expect(again.data.data?.code).toBe('LATE_CHARGE_RESOLVED')
      const [resolved] = await auditFor(t, k.orgId, 'late_charge.resolved', row.id)
      expect(resolved).toMatchObject({
        actorName: 'Chiamaka Eze',
        reason: 'Paid at the desk',
        before: { status: 'open' },
        after: expect.objectContaining({
          status: 'collected',
          reference: 'RRN 412038877001',
          roomNumber: row.roomNumber,
          total: '10000.00',
          chargeCode: 'minibar',
          postedBy: 'Blessing Udo',
        }),
      })
      expect(resolved?.after).not.toHaveProperty('exception')
      const [stored] = await t.db
        .select()
        .from(lateCharges)
        .where(and(eq(lateCharges.id, row.id), eq(lateCharges.status, 'collected')))
      expect(stored).toMatchObject({
        resolvedByName: 'Chiamaka Eze',
        resolutionReference: 'RRN 412038877001',
      })
    })

    it('writes a write-off as an exception for the owner, revenue not collected', async () => {
      const row = await lateChargeBy(blessing)
      const done = await resolve(k.frontDesk, row.id, {
        outcome: 'written_off',
        note: 'Guest unreachable',
      })
      expect(done.status).toBe(200)
      const [off] = await auditFor(t, k.orgId, 'late_charge.resolved', row.id)
      expect(off).toMatchObject({
        reason: 'Guest unreachable',
        businessDate: day,
        after: expect.objectContaining({
          status: 'written_off',
          exception: 'late_charge_written_off',
          liveProperty: true,
          total: '10000.00',
          reference: null,
        }),
      })
    })

    it('never lets the poster resolve their own, nor anyone outside the hotel', async () => {
      const row = await lateChargeBy(k.gm)
      const mine = await rpc<LateCharges>(t, k.gm.cookie, 'minibar/lateCharges', {
        propertyId: k.vi.id,
      })
      expect(mine.data.items.find((i) => i.id === row.id)?.own).toBe(true)
      const own = await resolve(k.gm, row.id, { outcome: 'written_off' })
      expect(own.data.data?.code).toBe('OWN_LATE_CHARGE')
      const ikejaDesk = await person(t, k.orgId, 'Ifeoma Nnadi', 'front_desk')
      await limitTo(t, k.owner, ikejaDesk, [k.ikeja.id])
      const elsewhere = await resolve(ikejaDesk, row.id, { outcome: 'written_off' })
      expect(elsewhere.data.data?.code).toBe('LATE_CHARGE_NOT_FOUND')
      const outsider = await resolve(k.other, row.id, { outcome: 'written_off' })
      expect(outsider.data.data?.code).toBe('LATE_CHARGE_NOT_FOUND')
      expect(await auditFor(t, k.orgId, 'late_charge.resolved', row.id)).toHaveLength(0)
    })
  })

  describe('refusals', () => {
    it('refuses another room, a booking never checked in, and a stay at another hotel', async () => {
      const g = await guest()
      const other = k.dlk[1] as ChartRoom
      const wrongRoom = await post(blessing, { stay: g.stay, room: other })
      expect(wrongRoom.data).toMatchObject({
        message: `No guest to charge in ${other.number}. Tell the front desk.`,
        data: { code: 'MINIBAR_NO_GUEST' },
      })
      // Booked into that room for tonight, never checked in.
      const booked = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
        roomTypeId: k.types.dlk.id,
        ratePlanId: k.bar.id,
        arrival: day,
        departure: addDays(day, 1),
      })
      const placed = await assign(t, k.frontDesk.cookie, booked.stay, other.id)
      expect(placed.status).toBe(200)
      const notIn = await post(blessing, { stay: booked.stay, room: other })
      expect(notIn.data.data?.code).toBe('MINIBAR_NO_GUEST')
    })

    it('refuses front desk, who has no minibar.post', async () => {
      const g = await guest()
      const refused = await post(k.frontDesk, g)
      expect(refused.status).toBe(403)
      const page = await folioOf(t, k.frontDesk, g.stay.id)
      expect(minibarCharges(page.data)).toEqual([])
    })

    it('keeps other groups and other hotels out', async () => {
      const g = await guest()
      const outsider = await post(k.other, g)
      expect(outsider.status).toBe(404)
      const ikeja = await post(ikejaAttendant, g)
      expect(ikeja.status).toBe(404)
      const list = await rpc(t, ikejaAttendant.cookie, 'minibar/items', { propertyId: k.vi.id })
      expect(list.status).toBe(404)
      const late = await rpc(t, k.other.cookie, 'minibar/lateCharges', { propertyId: k.vi.id })
      expect(late.status).toBe(404)
    })
  })

  it("gives the attendant's phone the guest and the prices with her rooms", async () => {
    const g = await guest()
    const assigned = await rpc(t, grace.cookie, 'housekeeping/assign', {
      propertyId: k.vi.id,
      roomIds: [g.room.id],
      attendantId: blessing.memberId,
    })
    expect(assigned.status).toBe(200)
    const mine = await rpc<MyRooms>(t, blessing.cookie, 'housekeeping/myRooms', {
      propertyId: k.vi.id,
    })
    expect(mine.data.rooms[0]?.guest).toEqual({ stayId: g.stay.id, left: false })
    expect(mine.data.minibar).toMatchObject({ canPost: true })
    expect(mine.data.minibar?.items.map((i) => [i.name, i.price])).toEqual([
      ['Cashew nuts', '5000.00'],
      ['Coca-Cola', '2500.00'],
    ])
  })

  it('answers FEATURE_OFF when housekeeping is off', async () => {
    await switchFeature(t.db, k.orgId, {
      feature: 'housekeeping',
      to: 'off',
      reason: 'Minibar tests',
    })
    const off = await rpc(t, grace.cookie, 'minibar/items', { propertyId: k.vi.id })
    expect(off.data.data?.code).toBe('FEATURE_OFF')
    await switchFeature(t.db, k.orgId, {
      feature: 'housekeeping',
      to: 'on',
      reason: 'Minibar tests',
    })
  })
})
