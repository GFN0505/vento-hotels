// Room checks in the demo (Stage 2 brick 8, stage-2-room-checks.md): every hotel keeps the default
// check times 10:00, 16:00 and 22:00 (the column's default). At Kora Victoria Island Blessing walked
// floor 4 at 10:00 and found 406 used while the system had it vacant: an open skipper for Tunde on
// Leakage, which holds tonight's audit until he resolves it (room-attendant-shift.md, step 7). Floor
// 5's check isn't done, so Grace's board says so once it is late. Through the real service, so it is
// compared and audited like any check, and 406 goes dirty.
import { calendarDateIn, instantAt, newId } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { rooms } from '../db/schema/rooms.ts'
import type { Tx } from '../reservations/context.ts'
import { occupiedAt, roomsToCheck } from '../room-checks/context.ts'
import { submitRoomCheck } from '../room-checks/submit.ts'
import type { Access } from '../tenancy/access.ts'

export async function seedRoomChecks(
  tx: Tx,
  context: {
    organizationId: string
    businessDate: string
    vi: string
    seedStartedAt: Date
    blessing: Access
  },
): Promise<string[]> {
  const scope = { organizationId: context.organizationId, propertyId: context.vi }
  const floor4 = await roomsToCheck(tx, scope, context.businessDate, [4])
  const [skipper] = await tx
    .select({ id: rooms.id })
    .from(rooms)
    .where(and(eq(rooms.propertyId, context.vi), eq(rooms.number, '406')))
  if (!skipper || !floor4.some((room) => room.id === skipper.id)) {
    throw new Error('The demo needs room 406 on floor 4')
  }
  // 10:00 this morning, or now when the seed runs earlier in the day.
  const checkedAt = new Date(
    Math.min(
      instantAt(context.businessDate, '10:00', 'Africa/Lagos').getTime(),
      context.seedStartedAt.getTime(),
    ),
  )
  const system = await occupiedAt(
    tx,
    scope,
    floor4.map((room) => room.id),
    checkedAt,
  )
  if (system.has(skipper.id)) throw new Error('The demo needs 406 vacant at 10:00')
  // Every room as the system has it, except 406: slept in, two towels used.
  await submitRoomCheck(tx, context.blessing, {
    idempotencyKey: newId(),
    propertyId: context.vi,
    floor: 4,
    date: calendarDateIn('Africa/Lagos', checkedAt),
    time: '10:00',
    checkedAt: checkedAt.toISOString(),
    marks: floor4.map((room) => ({
      roomId: room.id,
      found: room.id === skipper.id || system.has(room.id) ? 'occupied' : 'vacant',
    })),
  })
  return [
    'Room checks: Blessing found 406 used at 10:00 while the system had it vacant; as Tunde, resolve it on Leakage (it holds tonight’s night audit until then). As Blessing, Room checks shows floor 5 due',
  ]
}
