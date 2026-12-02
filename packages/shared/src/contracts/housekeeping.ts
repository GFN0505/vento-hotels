// The room status board (spec: docs/specs/stage-2-room-status-board.md): one read of a hotel's rooms
// floor by floor, with the housekeeping status Stage 1 stores and the front office state derived from
// stays on the business date. Needs the housekeeping feature and a tape chart reader permission.
// Marks go through rooms.setStatus (source `board`), so the board stores nothing of its own.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { calendarDateSchema } from '../dates.ts'
import { idSchema } from '../ids.ts'
import { outOfOrderReasonSchema, roomStatusSchema } from '../tape-chart.ts'

export const boardInputSchema = z.object({ propertyId: idSchema })
export type BoardInput = z.input<typeof boardInputSchema>

// Derived on the business date, never stored: a checked-in stay leaving later (stayover) or today
// (due out), a confirmed stay assigned to the room arriving today (arrival), otherwise vacant.
export const BOARD_OCCUPANCY = ['vacant', 'arrival', 'stayover', 'due_out'] as const
export type BoardOccupancy = (typeof BOARD_OCCUPANCY)[number]

export const boardRoomSchema = z.object({
  id: idSchema,
  number: z.string(),
  floor: z.number().int(),
  roomTypeCode: z.string(),
  roomTypeName: z.string(),
  status: roomStatusSchema,
  statusBy: z.string().nullable(),
  statusAt: z.iso.datetime().nullable(),
  occupancy: z.enum(BOARD_OCCUPANCY),
  // Out of order tonight: the reason and the first night it is back.
  outOfOrder: z
    .object({
      reason: outOfOrderReasonSchema,
      reasonText: z.string().nullable(),
      backInService: calendarDateSchema,
    })
    .nullable(),
})
export type BoardRoom = z.infer<typeof boardRoomSchema>

export const boardSchema = z.object({
  hotel: z.object({
    id: idSchema,
    name: z.string(),
    businessDate: calendarDateSchema,
    timeZone: z.string(),
  }),
  // What the reader may do (the server checks again on every mark).
  can: z.object({ status: z.boolean(), setUpRooms: z.boolean() }),
  // Floor, then room number.
  rooms: z.array(boardRoomSchema),
})
export type Board = z.infer<typeof boardSchema>

export const housekeepingContract = {
  housekeeping: {
    board: oc.input(boardInputSchema).output(boardSchema),
  },
}
