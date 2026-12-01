// Rooms (spec: "Kinds"): number, room type code, floor, features, accessible, at the hotel. Room
// types come from the builder; an existing number is "already in Vento". Applied through the room
// builder's batch insert with the hotel held, as Add rooms does.
import { chipListSchema, compareRoomNumbers, floorSchema, roomNumberSchema } from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import { rooms, roomTypes } from '../../../db/schema/rooms.ts'
import { holdProperty } from '../../../rooms/context.ts'
import { createTypesAndRooms } from '../../../rooms/room-batch.ts'
import { takenNumbers } from '../../../rooms/room-reads.ts'
import { closest, headerOf, type Problem, wholeNumber, yesNo } from '../cells.ts'
import { checked, type Kind, plural } from './types.ts'

export type RoomRow = {
  number: string
  floor: number
  roomTypeId: string
  roomTypeName: string
  features: string[]
  accessible: boolean
}

const h = (key: string) => headerOf('rooms', key)

export const roomsKind: Kind<RoomRow> = {
  async check({ db, access, hotel }, rows) {
    const types = await db
      .select({ id: roomTypes.id, code: roomTypes.code, name: roomTypes.name })
      .from(roomTypes)
      .where(
        and(
          eq(roomTypes.organizationId, access.organizationId),
          eq(roomTypes.propertyId, hotel.id),
          isNull(roomTypes.archivedAt),
        ),
      )
    const byCode = new Map(types.map((type) => [type.code, type]))
    const existing = new Set(
      (
        await db.select({ number: rooms.number }).from(rooms).where(eq(rooms.propertyId, hotel.id))
      ).map((room) => room.number.toUpperCase()),
    )
    const seen = new Map<string, number>()
    return rows.map((row) => {
      const errors: Problem[] = []
      const number = roomNumberSchema.safeParse(row.cells.number)
      if (!number.success) {
        errors.push({
          field: h('number'),
          message: number.error.issues[0]?.message ?? 'Not a room number',
        })
      }
      const floorCell = wholeNumber(row.cells.floor ?? '', Number.NaN, -9, 200)
      const floor = floorCell.ok ? floorSchema.safeParse(floorCell.value) : null
      if (!floor?.success)
        errors.push({ field: h('floor'), message: 'Enter the floor as a whole number' })
      const code = (row.cells.roomType ?? '').toUpperCase()
      const type = byCode.get(code)
      if (!type) {
        const near = closest(code, [...byCode.keys()])
        errors.push({
          field: h('roomType'),
          message: `Room type ${code || '(empty)'} doesn't exist at ${hotel.name}.${near ? ` Did you mean ${near}?` : ''}`,
        })
      }
      const features = chipListSchema.safeParse(
        (row.cells.features ?? '')
          .split(';')
          .map((f) => f.trim())
          .filter(Boolean),
      )
      if (!features.success)
        errors.push({ field: h('features'), message: 'Up to 30 features, 40 characters each' })
      const accessible = yesNo(row.cells.accessible ?? '')
      if (accessible === null) errors.push({ field: h('accessible'), message: 'Enter Yes or No' })
      const key = number.success ? number.data.toUpperCase() : ''
      const earlier = key ? seen.get(key) : undefined
      if (earlier)
        errors.push({ field: h('number'), message: `Room ${key} appears twice (row ${earlier})` })
      if (key && !earlier) seen.set(key, row.rowNumber)
      if (errors.length || !number.success || !type || !floor?.success || !features.success) {
        return checked(row, errors, null)
      }
      const normalized: RoomRow = {
        number: number.data,
        floor: floor.data,
        roomTypeId: type.id,
        roomTypeName: type.name,
        features: features.data,
        accessible: accessible ?? false,
      }
      return checked(
        row,
        [],
        normalized,
        existing.has(key) ? `Room ${number.data} is already at ${hotel.name}` : undefined,
      )
    })
  },

  async apply({ tx, access, hotel, jobId }, row) {
    const property = await holdProperty(tx, access, hotel.id)
    if ((await takenNumbers(tx, hotel.id, [row.number])).length) {
      return { duplicate: `Room ${row.number} is already at ${hotel.name}` }
    }
    await createTypesAndRooms(tx, access, property, {
      propertyId: hotel.id,
      batchId: jobId,
      newTypes: [],
      rooms: [{ number: row.number, floor: row.floor, roomTypeId: row.roomTypeId }],
    })
    const [made] = await tx
      .update(rooms)
      .set({ features: row.features, accessible: row.accessible })
      .where(and(eq(rooms.propertyId, hotel.id), eq(rooms.number, row.number)))
      .returning({ id: rooms.id })
    if (!made) throw new Error('imported room missing')
    return { created: [{ kind: 'room', id: made.id }] }
  },

  previewHeaders: ['Room', 'Type', 'Floor', 'Features'],
  previewCells: (row) => [
    row.number,
    row.roomTypeName,
    String(row.floor),
    [...row.features, ...(row.accessible ? ['Accessible'] : [])].join(', '),
  ],
  summary(list) {
    const byType = new Map<string, number>()
    for (const row of list) byType.set(row.roomTypeName, (byType.get(row.roomTypeName) ?? 0) + 1)
    const numbers = list.map((row) => row.number).sort(compareRoomNumbers)
    return [
      { label: 'Rooms added', value: plural(list.length, 'room', 'rooms') },
      ...(numbers.length ? [{ label: 'Numbers', value: `${numbers[0]} – ${numbers.at(-1)}` }] : []),
      ...[...byType].map(([name, n]) => ({ label: name, value: plural(n, 'room', 'rooms') })),
    ]
  },
}
