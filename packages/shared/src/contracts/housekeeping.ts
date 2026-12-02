// The room status board (spec: docs/specs/stage-2-room-status-board.md): one read of a hotel's rooms
// floor by floor, with the housekeeping status Stage 1 stores and the front office state derived from
// stays on the business date. Needs the housekeeping feature and a tape chart reader permission.
// Marks go through rooms.setStatus (source `board`), so the board stores nothing of its own.
// Brick 2 (spec: docs/specs/stage-2-assign-rooms.md) adds assignments: who cleans each room this
// shift, the attendants with their load in room credits, and room credits per room type.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { calendarDateSchema } from '../dates.ts'
import { idSchema } from '../ids.ts'
import { outOfOrderReasonSchema, roomStatusSchema } from '../tape-chart.ts'

// docs/DOMAIN.md, Assignment. Bricks 3–4 move it past pending.
export const ASSIGNMENT_STATUSES = [
  'pending',
  'in_progress',
  'done',
  'inspected',
  'reclean',
] as const
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number]

// The workload of one clean, per room type: 0.5 to 5 in steps of 0.5 (stored numeric(3,1)).
export const CREDIT_OPTIONS = [
  '0.5',
  '1.0',
  '1.5',
  '2.0',
  '2.5',
  '3.0',
  '3.5',
  '4.0',
  '4.5',
  '5.0',
] as const
export const creditsSchema = z.enum(CREDIT_OPTIONS)
export type Credits = z.infer<typeof creditsSchema>

// Who can be given rooms: the hotel's room attendants and housekeeping supervisors.
export const ATTENDANT_ROLES = ['room_attendant', 'housekeeping_supervisor'] as const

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
  // The room type's credits now (an assignment keeps its own).
  credits: z.string(),
  // Who cleans it this shift (the business date), if anyone.
  assignment: z
    .object({
      id: idSchema,
      attendantId: idSchema,
      attendantName: z.string(),
      status: z.enum(ASSIGNMENT_STATUSES),
      credits: z.string(),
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
  can: z.object({ status: z.boolean(), setUpRooms: z.boolean(), assign: z.boolean() }),
  // Floor, then room number.
  rooms: z.array(boardRoomSchema),
  // The hotel's attendants and anyone with rooms this shift, by name. `works` is false for someone
  // who no longer works here but still has rooms today: shown, never offered.
  attendants: z.array(
    z.object({
      id: idSchema,
      name: z.string(),
      works: z.boolean(),
      rooms: z.number().int(),
      done: z.number().int(),
      credits: z.string(),
      floors: z.array(z.number().int()),
    }),
  ),
})
export type Board = z.infer<typeof boardSchema>

// Assign rooms to an attendant for this shift, or take them off whoever has them (attendantId
// null). Only pending assignments move. Online only; repeating it changes nothing.
export const assignRoomsInputSchema = z.object({
  propertyId: idSchema,
  roomIds: z.array(idSchema).min(1).max(500),
  attendantId: idSchema.nullable(),
})
export type AssignRoomsInput = z.input<typeof assignRoomsInputSchema>

export const assignRoomsResultSchema = z.object({
  changed: z.number().int(),
  attendantName: z.string().nullable(),
  // Who had each changed room before (null: nobody), so the board can offer Undo.
  previous: z.array(z.object({ roomId: idSchema, attendantId: idSchema.nullable() })),
})
export type AssignRoomsResult = z.infer<typeof assignRoomsResultSchema>

export const roomCreditsSchema = z.object({
  hotel: z.object({ id: idSchema, name: z.string() }),
  canEdit: z.boolean(),
  roomTypes: z.array(
    z.object({
      id: idSchema,
      code: z.string(),
      name: z.string(),
      credits: creditsSchema,
      rooms: z.number().int(),
    }),
  ),
})
export type RoomCredits = z.infer<typeof roomCreditsSchema>

export const setRoomCreditsInputSchema = z.object({
  propertyId: idSchema,
  roomTypeId: idSchema,
  credits: creditsSchema,
})
export type SetRoomCreditsInput = z.input<typeof setRoomCreditsInputSchema>

export const housekeepingContract = {
  housekeeping: {
    board: oc.input(boardInputSchema).output(boardSchema),
    assign: oc.input(assignRoomsInputSchema).output(assignRoomsResultSchema),
    credits: oc.input(boardInputSchema).output(roomCreditsSchema),
    setCredits: oc
      .input(setRoomCreditsInputSchema)
      .output(z.object({ roomTypeId: idSchema, credits: creditsSchema })),
  },
}
