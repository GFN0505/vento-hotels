// Housekeeping in the demo (Stage 2 brick 2, stage-2-assign-rooms.md): room credits per room type
// at every hotel, and the morning of room-attendant-shift.md at Kora Victoria Island: Grace gave
// Blessing her 8 rooms on floors 4 and 5 at 06:45. Peter Eko has none yet, so a reviewer can give
// him a floor. Brick 3 (stage-2-attendant-rooms.md): Executive King's own checklists at Victoria
// Island (the walkthrough's list; other types use the standard ones), and the guest staying on in
// one of Blessing's rooms is a VIP, so that room tops her stayovers.
import { formatRateDate, instantAt } from '@vento/shared'
import { and, asc, eq, gt, inArray } from 'drizzle-orm'
import { assignments } from '../db/schema/housekeeping.ts'
import { guests, stays } from '../db/schema/reservations.ts'
import { rooms, roomTypes } from '../db/schema/rooms.ts'
import { assignRooms } from '../housekeeping/assign.ts'
import { setChecklist } from '../housekeeping/checklists.ts'
import type { Tx } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'

// The workload of one clean, by room type code (a suite takes about twice a standard room).
const CREDITS: Record<string, string> = { STQ: '1.0', DLK: '1.0', EXK: '1.5', JRS: '2.0' }

// Blessing's rooms (room-attendant-shift.md, setting).
const BLESSING_ROOMS = ['502', '404', '403', '504', '405', '402', '503', '401']

export async function seedHousekeeping(
  tx: Tx,
  context: {
    organizationId: string
    businessDate: string
    vi: string
    seedStartedAt: Date
    grace: Access
    blessingMemberId: string
  },
): Promise<string[]> {
  for (const [code, credits] of Object.entries(CREDITS)) {
    await tx
      .update(roomTypes)
      .set({ cleaningCredits: credits })
      .where(and(eq(roomTypes.organizationId, context.organizationId), eq(roomTypes.code, code)))
  }
  const picked = await tx
    .select({ id: rooms.id })
    .from(rooms)
    .where(
      and(
        eq(rooms.organizationId, context.organizationId),
        eq(rooms.propertyId, context.vi),
        inArray(rooms.number, BLESSING_ROOMS),
      ),
    )
  if (picked.length !== BLESSING_ROOMS.length) throw new Error("The demo needs Blessing's rooms")
  await assignRooms(tx, context.grace, {
    propertyId: context.vi,
    roomIds: picked.map((room) => room.id),
    attendantId: context.blessingMemberId,
  })
  // 06:45, or now when the seed runs earlier in the day.
  const at = instantAt(context.businessDate, '06:45', 'Africa/Lagos')
  await tx
    .update(assignments)
    .set({ assignedAt: new Date(Math.min(at.getTime(), context.seedStartedAt.getTime())) })
    .where(
      and(
        eq(assignments.propertyId, context.vi),
        eq(assignments.businessDate, context.businessDate),
      ),
    )
  const [exk] = await tx
    .select({ id: roomTypes.id })
    .from(roomTypes)
    .where(and(eq(roomTypes.propertyId, context.vi), eq(roomTypes.code, 'EXK')))
  if (exk) {
    for (const [kind, items] of Object.entries(EXECUTIVE_KING)) {
      await setChecklist(tx, context.grace, {
        propertyId: context.vi,
        roomTypeId: exk.id,
        kind: kind as keyof typeof EXECUTIVE_KING,
        items,
      })
    }
  }
  const [staying] = await tx
    .select({ guestId: stays.guestId, number: rooms.number })
    .from(stays)
    .innerJoin(rooms, eq(rooms.id, stays.roomId))
    .where(
      and(
        eq(stays.propertyId, context.vi),
        eq(stays.status, 'checked_in'),
        gt(stays.departure, context.businessDate),
        inArray(rooms.number, BLESSING_ROOMS),
      ),
    )
    .orderBy(asc(rooms.number))
    .limit(1)
  if (staying) await tx.update(guests).set({ vip: true }).where(eq(guests.id, staying.guestId))
  return [
    `Housekeeping ${formatRateDate(context.businessDate, false)}: Blessing has 8 rooms on floors 4–5; as Grace, select floor 6's dirty rooms and assign them to Peter Eko`,
    `My rooms: sign in as Blessing Udo (PIN on HK-VI-07) to Start and Done her rooms${staying ? `; ${staying.number}'s guest is a VIP` : ''}`,
    'Inspections: once Blessing taps Done on a room, sign in as Grace Akpan and open Inspections to pass it or send it back',
    "Home: as Grace Akpan, Rooms for today's arrivals (ready and not), Dirty rooms, Rooms by floor and Blessing's progress, each opening the board; as Blessing (PIN on HK-VI-07) Home opens on her Next room with a ring of rooms done",
  ]
}

// The walkthrough's Executive King lists (room-attendant-shift.md, step 3).
const EXECUTIVE_KING = {
  departure: [
    'Strip and remake bed',
    'Bathroom: clean and restock',
    'Restock amenities',
    'Minibar check',
    'AC and lights check',
    'Floor: vacuum and mop',
    'Final look',
  ],
  stayover: [
    'Make bed',
    'Bathroom: clean, fresh towels',
    'Restock amenities',
    'Minibar check',
    'Tidy and dust',
    'Final look',
  ],
}
