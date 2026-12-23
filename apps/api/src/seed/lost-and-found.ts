// Lost and found in the demo (Stage 2 brick 11, stage-2-lost-and-found.md "Seed"): five items at
// Kora Victoria Island, logged and handled through the real services, without photos (storage sits
// outside the seed's transaction). Room 304's phone charger, found yesterday after its guest left
// (linked to that stay); a gold earring from 1101 whose guest was called, now in the safe; a blue
// umbrella from the lobby, returned; a black sweater past its 90 days (due to dispose); a passport
// found in the lobby (ID documents: return or destroy). No new people.
import { addDays, calendarDateIn, instantAt, keptUntilOf, newId } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { lostItems } from '../db/schema/lost-and-found.ts'
import { rooms } from '../db/schema/rooms.ts'
import { contactedLostItem, moveLostItem, returnLostItem } from '../lost-and-found/actions.ts'
import { logLostItem } from '../lost-and-found/log.ts'
import type { Tx } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'

const DAY_MS = 24 * 60 * 60 * 1000

export async function seedLostAndFound(
  tx: Tx,
  context: {
    vi: string
    seedStartedAt: Date
    blessing: Access
    halima: Access
    grace: Access
    chiamaka: Access
  },
): Promise<string[]> {
  const roomId = async (number: string) => {
    const [room] = await tx
      .select({ id: rooms.id })
      .from(rooms)
      .where(and(eq(rooms.propertyId, context.vi), eq(rooms.number, number)))
    if (!room) throw new Error(`The demo needs room ${number}`)
    return room.id
  }
  const today = calendarDateIn('Africa/Lagos', context.seedStartedAt)
  // A time on a day before today at Victoria Island, never later than the seed itself. Only the
  // seed's own start caps it: capping at the same clock time on that day put the charger before
  // 304's quick-turn guest checked in (11:40) when the seed ran in the morning, so no stay linked.
  const at = (daysAgo: number, time: string) =>
    new Date(
      Math.min(
        instantAt(addDays(today, -daysAgo), time, 'Africa/Lagos').getTime(),
        context.seedStartedAt.getTime(),
      ),
    ).toISOString()
  const log = (who: Access, input: Record<string, unknown>) =>
    logLostItem({ db: tx }, who, {
      idempotencyKey: newId(),
      propertyId: context.vi,
      description: '',
      storage: 'Housekeeping office, shelf B',
      occurredAt: new Date().toISOString(),
      ...input,
    })
  // Found on an earlier business date: the room page shows only today's.
  const foundOn = (id: string, daysAgo: number) =>
    tx
      .update(lostItems)
      .set({ foundBusinessDate: addDays(today, -daysAgo) })
      .where(eq(lostItems.id, id))

  const charger = await log(context.blessing, {
    roomId: await roomId('304'),
    description: 'Phone charger, black',
    occurredAt: at(1, '15:10'),
  })
  await foundOn(charger.id, 1)

  const earring = await log(context.halima, {
    roomId: await roomId('1101'),
    description: 'Gold earring, bathroom',
    storage: 'Housekeeping office, shelf B',
    occurredAt: at(2, '11:25'),
  })
  await foundOn(earring.id, 2)
  await contactedLostItem(tx, context.grace, {
    id: earring.id,
    note: 'Called the guest: collecting it at check-out',
  })
  await moveLostItem(tx, context.grace, { id: earring.id, storage: 'Front office safe' })

  const umbrella = await log(context.blessing, {
    place: 'Lobby',
    description: 'Blue umbrella',
    storage: 'Front desk cupboard',
    occurredAt: at(5, '09:05'),
  })
  await foundOn(umbrella.id, 5)
  await returnLostItem({ db: tx }, context.chiamaka, {
    id: umbrella.id,
    returnedTo: 'Mr Okeke',
    note: 'Described the wooden handle and the shop tag',
  })

  // Found over 90 days ago: kept until has passed, so it is due to dispose.
  const sweater = await log(context.blessing, {
    roomId: await roomId('614'),
    description: 'Black sweater, size L',
    storage: 'Housekeeping store room',
  })
  const longAgo = new Date(context.seedStartedAt.getTime() - 100 * DAY_MS)
  const longAgoDate = calendarDateIn('Africa/Lagos', longAgo)
  await tx
    .update(lostItems)
    .set({
      foundAt: longAgo,
      foundBusinessDate: longAgoDate,
      keptUntil: keptUntilOf(longAgoDate, 90),
      // The guest it came from is long gone and not the one who left yesterday.
      stayId: null,
    })
    .where(eq(lostItems.id, sweater.id))

  const passport = await log(context.blessing, {
    place: 'Lobby',
    description: 'Passport, green',
    storage: 'Housekeeping office, locked drawer',
    idDocuments: true,
    occurredAt: at(2, '19:40'),
  })
  await foundOn(passport.id, 2)

  return [
    `Lost and found: as Blessing Udo (PIN on HK-VI-07), open 403 in My rooms, tap Lost & found, write "Silver wristwatch, bedside drawer", Stored in "Housekeeping office, shelf B", Log item: the toast says Logged LF-0006 and the room page lists it. Offline too (DevTools › Network › Offline): "Saved on this device", sent when you're back. Lost and found in the menu shows ${charger.number} to ${passport.number}`,
    `Lost and found to manage: as Grace Akpan (password), Lost and found › ${charger.number} shows Room 304's guest and booking to call; Returned asks who and how they proved it; Due to dispose has ${sweater.number} (Black sweater, kept 90 days) to dispose; ${passport.number} (Passport, green) can only be destroyed or returned, and its photo goes with it. Grace can't dispose what she logged; Tunde changes the 90 days in Settings › Housekeeping`,
  ]
}
