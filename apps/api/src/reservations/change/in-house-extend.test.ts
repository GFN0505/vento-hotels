// Round 2 N2: Extend never unassigns an in-house guest. When their room is booked on the new night,
// they keep it and the arriving booking moves to a free room of its own type in the same save
// (said plainly in the quote); with none free, the extension is refused and nothing moves.
// Kora Victoria Island's six Deluxe Kings, each test on its own business date.
import { addDays, type ChangeQuote, newId } from '@vento/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../../approvals/testing.ts'
import { setHotel } from '../../finance/testing.ts'
import { inHouse, type KoraFolios, koraFolios, openShift, take } from '../../folios/testing.ts'
import { assign } from '../../tape-chart/testing.ts'
import { createTestApp } from '../../test/harness.ts'
import { checkIn } from '../check-in/testing.ts'
import { DAY } from '../testing.ts'
import { amountOffAgreement, bookStay, detailOf, fieldsOf, quoteChange, rpc } from './testing.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('extending an in-house guest whose room is booked next', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraFolios
  let day = DAY
  beforeAll(async () => {
    k = await koraFolios(t)
    await openShift(t, k, k.frontDesk)
  })

  const room = (index: number) => {
    const found = k.dlk[index]
    if (!found) throw new Error(`no Deluxe King ${index}`)
    return found
  }
  // A booking of a Deluxe King for [from, to), in room `index` (or unassigned).
  const booking = async (from: string, to: string, index?: number) => {
    const made = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: from,
      departure: to,
    })
    if (index === undefined) return made
    const put = await assign(t, k.frontDesk.cookie, made.stay, room(index).id)
    if (put.status !== 200) throw new Error(`assign failed: ${put.data.message}`)
    return { ...made, stay: (await detailOf(t, k.frontDesk.cookie, made.id)).stays[0] ?? made.stay }
  }
  // In house in room 0 tonight, out tomorrow; Nwosu's booking in room 0 from tomorrow for 2 nights.
  const scene = async () => {
    day = addDays(day, 7)
    await setHotel(t, k.vi.id, { businessDate: day })
    const guest = await inHouse(t, k, day, 0, 1)
    // Paid ahead, so the longer stay is covered (brick 13b) and only the room is in question.
    await take(t, k.frontDesk, guest.stay.id, [{ method: 'cash', amount: '1000000' }])
    const incoming = await booking(addDays(day, 1), addDays(day, 3), 0)
    const detail = await detailOf(t, k.frontDesk.cookie, guest.id)
    const stay = detail.stays[0]
    if (!stay) throw new Error('no stay')
    const fields = fieldsOf(
      { ...guest, stay },
      { departure: addDays(day, 2), discount: { mode: 'keep' } },
    )
    return { guest, incoming, fields }
  }
  const save = (fields: Record<string, unknown>, quoted: ChangeQuote, extra = {}) =>
    rpc<{ id: string }>(t, k.frontDesk.cookie, 'reservations/modify', {
      idempotencyKey: newId(),
      ...fields,
      changeHash: quoted.changeHash,
      ...extra,
    })
  const roomOf = async (reservationId: string) =>
    (await detailOf(t, k.frontDesk.cookie, reservationId)).stays[0]?.room?.number ?? null

  it('keeps the guest in their room and offers to move the arriving booking, by name', async () => {
    const { incoming, fields } = await scene()
    const quoted = await quoteChange(t, k.frontDesk.cookie, fields)
    expect(quoted.status).toBe(200)
    expect(quoted.data.room).toMatchObject({
      number: room(0).number,
      free: false,
      inHouse: true,
      incoming: {
        stayId: incoming.stay.id,
        reservationNumber: incoming.number,
        toRoom: { id: room(1).id, number: room(1).number },
      },
    })
    expect(quoted.data.room?.incoming?.guestShort).toMatch(/\w+ \w\.$/)
  })

  it('moves the arriving booking and extends the guest in one save, audited on both', async () => {
    const { guest, incoming, fields } = await scene()
    const quoted = await quoteChange(t, k.frontDesk.cookie, fields)
    const saved = await save(fields, quoted.data, {
      moveIncoming: { stayId: incoming.stay.id, roomId: room(1).id },
    })
    expect(saved.status).toBe(200)
    expect(await roomOf(guest.id)).toBe(room(0).number)
    expect(await roomOf(incoming.id)).toBe(room(1).number)
    const after = await detailOf(t, k.frontDesk.cookie, guest.id)
    expect(after.stays[0]?.departure).toBe(addDays(fields.arrival, 2))
    const [moved] = await auditFor(t, k.orgId, 'stay.room_moved', incoming.id)
    expect(moved?.reason).toBe(
      `Room ${room(0).number} kept for in-house guest ${guest.detail.guest.firstName} ${guest.detail.guest.lastName} (${guest.number})`,
    )
    expect(moved?.after).toMatchObject({ source: 'in_house_extension', room: { id: room(1).id } })
    expect(moved?.before).toMatchObject({ room: { id: room(0).id } })
  })

  it('refuses the extension without the move, and never unassigns the guest', async () => {
    const { guest, incoming, fields } = await scene()
    const quoted = await quoteChange(t, k.frontDesk.cookie, fields)
    const refused = await save(fields, quoted.data)
    expect(refused.status).toBe(409)
    expect(refused.data.data?.code).toBe('ROOM_TAKEN')
    expect(refused.data.message).toMatch(/Move .+ to another room first, or keep the departure\.$/)
    expect(await roomOf(guest.id)).toBe(room(0).number)
    expect(await roomOf(incoming.id)).toBe(room(0).number)
    expect(await auditFor(t, k.orgId, 'reservation.modified', guest.id)).toHaveLength(0)
  })

  it('blocks the extension when no room of the type is free for the arriving stay', async () => {
    const { guest, incoming, fields } = await scene()
    // Rooms 1–5 are taken on the arriving booking's second night only: tomorrow still sells.
    for (const index of [1, 2, 3, 4, 5]) {
      await booking(addDays(fields.arrival, 2), addDays(fields.arrival, 3), index)
    }
    const quoted = await quoteChange(t, k.frontDesk.cookie, fields)
    expect(quoted.data.room).toMatchObject({ inHouse: true, free: false })
    expect(quoted.data.room?.incoming).toMatchObject({ stayId: incoming.stay.id, toRoom: null })
    const refused = await save(fields, quoted.data, {
      moveIncoming: { stayId: incoming.stay.id, roomId: room(1).id },
    })
    expect(refused.status).toBe(409)
    expect(refused.data.data?.code).toBe('INCOMING_NOT_MOVABLE')
    expect(await roomOf(guest.id)).toBe(room(0).number)
    expect(await roomOf(incoming.id)).toBe(room(0).number)
  })

  it('moves nobody when the stay named isn’t the one in the room', async () => {
    const { incoming, fields } = await scene()
    const other = await booking(addDays(fields.arrival, 1), addDays(fields.arrival, 2))
    const quoted = await quoteChange(t, k.frontDesk.cookie, fields)
    const refused = await save(fields, quoted.data, {
      moveIncoming: { stayId: other.stay.id, roomId: room(1).id },
    })
    expect(refused.data.data?.code).toBe('ROOM_TAKEN')
    expect(await roomOf(incoming.id)).toBe(room(0).number)
    expect(await roomOf(other.id)).toBeNull()
  })

  it('lets only one of two saves racing for the same free room through', async () => {
    const { incoming, fields } = await scene()
    // Every room but 1 is taken on the arriving stay's nights; an unassigned booking wants room 1.
    for (const index of [2, 3, 4]) {
      await booking(addDays(fields.arrival, 1), addDays(fields.arrival, 3), index)
    }
    const rival = await booking(addDays(fields.arrival, 1), addDays(fields.arrival, 3))
    const quoted = await quoteChange(t, k.frontDesk.cookie, fields)
    const results = await Promise.all([
      save(fields, quoted.data, {
        moveIncoming: { stayId: incoming.stay.id, roomId: room(1).id },
      }),
      assign(t, k.frontDesk.cookie, rival.stay, room(1).id),
    ])
    expect(results.map((r) => r.status).sort()).toEqual([200, 409])
    const inRoomOne = [await roomOf(incoming.id), await roomOf(rival.id)].filter(
      (n) => n === room(1).number,
    )
    expect(inRoomOne).toHaveLength(1)
  })

  it('lets only one of two extensions moving their arriving bookings to the same room through', async () => {
    day = addDays(day, 7)
    await setHotel(t, k.vi.id, { businessDate: day })
    // Two guests in house tonight (rooms 0 and 2), each with a booking arriving in their room
    // tomorrow; rooms 3–5 are taken, so room 1 is the only one either arriving booking can use.
    const extension = async (index: number) => {
      const guest = await inHouse(t, k, day, index, 1)
      await take(t, k.frontDesk, guest.stay.id, [{ method: 'cash', amount: '1000000' }])
      const incoming = await booking(addDays(day, 1), addDays(day, 3), index)
      const stay = (await detailOf(t, k.frontDesk.cookie, guest.id)).stays[0]
      if (!stay) throw new Error('no stay')
      const fields = fieldsOf(
        { ...guest, stay },
        { departure: addDays(day, 2), discount: { mode: 'keep' } },
      )
      return {
        guest,
        incoming,
        fields,
        quoted: (await quoteChange(t, k.frontDesk.cookie, fields)).data,
      }
    }
    const a = await extension(0)
    const b = await extension(2)
    for (const index of [3, 4, 5]) await booking(addDays(day, 1), addDays(day, 3), index)
    expect(a.quoted.room?.incoming?.toRoom?.id).toBe(room(1).id)
    const results = await Promise.all(
      [a, b].map((x) =>
        save(x.fields, x.quoted, {
          moveIncoming: { stayId: x.incoming.stay.id, roomId: room(1).id },
        }),
      ),
    )
    expect(results.map((r) => r.status).sort()).toEqual([200, 409])
    const moved = [await roomOf(a.incoming.id), await roomOf(b.incoming.id)]
    expect(moved.filter((n) => n === room(1).number)).toHaveLength(1)
    // The guest whose save lost keeps their room and their departure; nobody is unassigned.
    expect(await roomOf(a.guest.id)).toBe(room(0).number)
    expect(await roomOf(b.guest.id)).toBe(room(2).number)
    expect(moved).not.toContain(null)
  })

  // Stage 6: an amount off the stay, extended after a night already stayed. The stored amount is
  // what every night takes off, the past one included, and still agrees with the stored %.
  it('keeps an amount-off discount whole across past, kept and new nights', async () => {
    day = addDays(day, 7)
    await setHotel(t, k.vi.id, { businessDate: day })
    // Best available ₦150,000.00 a night × 5, ₦75,000 off: 10%, ₦135,000.00 a night.
    const made = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: day,
      departure: addDays(day, 5),
      discount: { kind: 'amount', value: '75000', reason: 'long_stay' },
    })
    const checked = await checkIn(t, k.gm.cookie, made.stay, room(5).id, { businessDate: day })
    expect(checked.status).toBe(200)
    await take(t, k.frontDesk, made.stay.id, [{ method: 'cash', amount: '2000000' }])
    // Night audit moved the business date on: the first night is in the past.
    await setHotel(t, k.vi.id, { businessDate: addDays(day, 1) })
    const stay = (await detailOf(t, k.frontDesk.cookie, made.id)).stays[0]
    if (!stay) throw new Error('no stay')
    const fields = fieldsOf(
      { ...made, stay },
      { departure: addDays(day, 6), discount: { mode: 'keep' } },
    )
    const quoted = await quoteChange(t, k.frontDesk.cookie, fields)
    expect(quoted.status).toBe(200)
    expect((await save(fields, quoted.data)).status).toBe(200)
    expect(await amountOffAgreement(t, made.stay.id)).toEqual({
      amount: '90000.00',
      percent: '10.0000',
      nights: 6,
      off: '90000.00',
      offPercent: '10.0000',
    })
  })
})
