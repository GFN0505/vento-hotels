// The demo's group booking (spec: stage-1-group-reservations.md, "Demo seed"), through the group
// services, at Kora Victoria Island on the seed's business date D, booked by Sade Bakare:
// - The Ibekwe–Okoli wedding, contact Mrs Folake Ibekwe: 6 Deluxe King and 4 Executive King on Bed &
//   breakfast, D+10 → D+12, room nights on one master folio. Seven names added from the
//   organiser's list; three rooms still "Name to come". No deposit yet: taking it on the master
//   folio is the first thing to try. Out of the next seven days and away from D+15 and D+16, so
//   the counts the other bricks' walkthroughs give don't move.
import { addDays, newId } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { ratePlans } from '../db/schema/rates.ts'
import { stays } from '../db/schema/reservations.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import type { Tx } from '../folios/context.ts'
import { createGroup } from '../reservations/group/book.ts'
import { nameRooms } from '../reservations/group/names.ts'
import type { Access } from '../tenancy/access.ts'

const db = (tx: Tx) => tx as unknown as Database

// Names no other part of the demo uses, so searches stay unambiguous.
const NAMES: [string, string, string, 'DLK' | 'EXK'][] = [
  ['Adaora', 'Nwankwo', '+2348035550101', 'DLK'],
  ['Samuel', 'Tetteh', '+233244550102', 'DLK'],
  ['Efe', 'Oghene', '+2348035550103', 'DLK'],
  ['Wanjiru', 'Kamau', '+254722550104', 'DLK'],
  ['Kojo', 'Antwi', '+233244550105', 'EXK'],
  ['Tolu', 'Ekpenyong', '+2348035550106', 'EXK'],
  ['Aminata', 'Ndiaye', '+221775550107', 'EXK'],
]

export async function seedGroups(
  tx: Tx,
  context: { organizationId: string; businessDate: string; vi: string; sade: Access },
): Promise<string[]> {
  const D = context.businessDate
  const type = async (code: string) => {
    const [row] = await tx
      .select({ id: roomTypes.id })
      .from(roomTypes)
      .where(and(eq(roomTypes.propertyId, context.vi), eq(roomTypes.code, code)))
    if (!row) throw new Error(`The demo needs room type ${code}`)
    return row.id
  }
  const [plan] = await tx
    .select({ id: ratePlans.id })
    .from(ratePlans)
    .where(and(eq(ratePlans.propertyId, context.vi), eq(ratePlans.code, 'BB')))
  if (!plan) throw new Error('The demo needs Bed & breakfast')
  const dlk = await type('DLK')
  const exk = await type('EXK')
  const made = await createGroup(
    db(tx),
    context.sade,
    {
      idempotencyKey: newId(),
      propertyId: context.vi,
      groupName: 'Ibekwe–Okoli wedding',
      guest: {
        kind: 'new',
        fields: {
          title: 'Mrs',
          firstName: 'Folake',
          lastName: 'Ibekwe',
          phone: '+2348035550199',
          email: 'folake.ibekwe@example.com',
          nationality: 'NG',
        },
      },
      source: 'phone',
      notes: 'Church wedding Saturday; reception at the hotel. Names by WhatsApp.',
      arrival: addDays(D, 10),
      departure: addDays(D, 12),
      ratePlanId: plan.id,
      adults: 2,
      children: 0,
      masterFolio: true,
      rooms: [
        // The seed's dates move with today: a restriction may fall on the wedding's arrival.
        { roomTypeId: dlk, count: 6, quoteHash: 'seed', restrictionReason: 'Wedding party' },
        { roomTypeId: exk, count: 4, quoteHash: 'seed', restrictionReason: 'Wedding party' },
      ],
    },
    { trustQuote: true },
  )
  const rooms = await tx
    .select({ id: stays.id, roomTypeId: stays.roomTypeId })
    .from(stays)
    .where(eq(stays.reservationId, made.id))
    .orderBy(stays.id)
  const free = {
    DLK: rooms.filter((r) => r.roomTypeId === dlk),
    EXK: rooms.filter((r) => r.roomTypeId === exk),
  }
  await nameRooms(db(tx), context.sade, {
    idempotencyKey: newId(),
    reservationId: made.id,
    names: NAMES.map(([firstName, lastName, phone, code]) => {
      const room = free[code].shift()
      if (!room) throw new Error('not enough rooms to name')
      return {
        stayId: room.id,
        guest: { kind: 'new', fields: { firstName, lastName, phone, nationality: 'NG' } },
      }
    }),
  })
  return [
    `Group booking: the Ibekwe–Okoli wedding (${made.number}, 10 rooms, ${addDays(D, 10)} → ${addDays(D, 12)}), 7 of 10 named; Reservations › the wedding › Add names, and Open master folio › Take payment for the deposit`,
  ]
}
