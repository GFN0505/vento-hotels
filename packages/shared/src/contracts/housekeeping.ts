// The room status board (spec: docs/specs/stage-2-room-status-board.md): one read of a hotel's rooms
// floor by floor, with the housekeeping status Stage 1 stores and the front office state derived from
// stays on the business date. Needs the housekeeping feature and a tape chart reader permission.
// Marks go through rooms.setStatus (source `board`), so the board stores nothing of its own.
// Brick 2 (spec: docs/specs/stage-2-assign-rooms.md) adds assignments: who cleans each room this
// shift, the attendants with their load in room credits, and room credits per room type.
// Brick 4 (spec: docs/specs/stage-2-inspections.md) adds inspections: pass or send back.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { calendarDateSchema } from '../dates.ts'
import { idSchema } from '../ids.ts'
import { minibarCategorySchema } from '../minibar.ts'
import {
  CHECKLIST_ITEM_MAX,
  CHECKLIST_KINDS,
  CHECKLIST_MAX_ITEMS,
  INSPECTION_RESULTS,
  PROGRESS_STEPS,
  SHIFT_GROUPS,
} from '../shift.ts'
import { outOfOrderReasonSchema, roomStatusSchema } from '../tape-chart.ts'
import { roomFaultSchema } from '../work-orders.ts'

// docs/DOMAIN.md, Assignment. Bricks 3–4 move it past pending; a failed inspection sets `reclean`.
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
  // Brick 7: a work order not resolved yet on the room (the wrench).
  fault: roomFaultSchema.nullable(),
  // Who cleans it this shift (the business date), if anyone.
  assignment: z
    .object({
      id: idSchema,
      attendantId: idSchema,
      attendantName: z.string(),
      status: z.enum(ASSIGNMENT_STATUSES),
      credits: z.string(),
      // Brick 3: when the attendant started, finished or found Do not disturb.
      startedAt: z.iso.datetime().nullable(),
      doneAt: z.iso.datetime().nullable(),
      dndAt: z.iso.datetime().nullable(),
      // Brick 4: how many times an inspection sent it back this shift.
      fails: z.number().int(),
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
  can: z.object({
    status: z.boolean(),
    setUpRooms: z.boolean(),
    assign: z.boolean(),
    inspect: z.boolean(),
  }),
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
      // Brick 4: rooms sent back by an inspection this shift (a room sent back twice counts twice).
      fails: z.number().int(),
    }),
  ),
  // Brick 8: room checks of the current check time not done 30 minutes after it ("10:00 room check
  // not done · floor 4"), for supervisors and GMs; empty for others.
  lateChecks: z.array(z.object({ time: z.string(), floor: z.number().int() })),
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
      // Brick 3: its checklists (its own, or the standard ones when `standard`).
      checklists: z.object({
        departure: z.array(z.string()),
        stayover: z.array(z.string()),
        standard: z.object({ departure: z.boolean(), stayover: z.boolean() }),
      }),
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

// Brick 3 (spec: docs/specs/stage-2-attendant-rooms.md): the attendant's rooms, in order.

export const checklistKindSchema = z.enum(CHECKLIST_KINDS)

export const checklistItemsSchema = z
  .array(z.string().trim().min(1).max(CHECKLIST_ITEM_MAX))
  .min(1, 'Add at least one item.')
  .max(CHECKLIST_MAX_ITEMS, `Up to ${CHECKLIST_MAX_ITEMS} items.`)

export const setChecklistInputSchema = z.object({
  propertyId: idSchema,
  roomTypeId: idSchema,
  kind: checklistKindSchema,
  items: checklistItemsSchema,
})
export type SetChecklistInput = z.input<typeof setChecklistInputSchema>

export const shiftRoomSchema = z.object({
  assignmentId: idSchema,
  roomId: idSchema,
  number: z.string(),
  floor: z.number().int(),
  roomTypeName: z.string(),
  credits: z.string(),
  status: z.enum(ASSIGNMENT_STATUSES),
  housekeepingStatus: z.enum(['clean', 'inspected', 'dirty']),
  occupancy: z.enum(BOARD_OCCUPANCY),
  // An arrival today in this room (Rush while dirty).
  arrivalToday: z.boolean(),
  // A stayover whose guest is a VIP (only the flag leaves the server, never a name).
  vip: z.boolean(),
  outOfOrder: z.boolean(),
  startedAt: z.iso.datetime().nullable(),
  doneAt: z.iso.datetime().nullable(),
  dndAt: z.iso.datetime().nullable(),
  checklist: z.object({ kind: checklistKindSchema, items: z.array(z.string()) }),
  group: z.enum(SHIFT_GROUPS),
  // Brick 4: what the inspection found when it sent the room back, until it is done again.
  sentBack: z
    .object({
      items: z.array(z.string()),
      note: z.string().nullable(),
      by: z.string(),
      at: z.iso.datetime(),
      times: z.number().int(),
    })
    .nullable(),
  // Brick 10: the guest the minibar charges (in house, or checked out on the business date); the
  // stay id only, never a name. Optional: a phone's copy saved before brick 10 has none.
  guest: z.object({ stayId: idSchema, left: z.boolean() }).nullable().optional(),
})
export type ShiftRoom = z.infer<typeof shiftRoomSchema>

export const myRoomsSchema = z.object({
  hotel: z.object({
    id: idSchema,
    name: z.string(),
    businessDate: calendarDateSchema,
    timeZone: z.string(),
  }),
  attendant: z.object({ id: idSchema, name: z.string() }),
  // In the order to work them (shift.ts).
  rooms: z.array(shiftRoomSchema),
  // Brick 10: the hotel's active minibar prices, kept on the phone with the rooms, and whether this
  // person may post them. Optional as for `guest`.
  minibar: z
    .object({
      canPost: z.boolean(),
      items: z.array(
        z.object({
          id: idSchema,
          name: z.string(),
          price: z.string(),
          taxCategory: minibarCategorySchema,
        }),
      ),
    })
    .optional(),
})
export type MyRooms = z.infer<typeof myRoomsSchema>

// Start, Done or DND on one of your rooms: from the phone, possibly from its outbox (decision 0009).
export const progressInputSchema = z.object({
  idempotencyKey: z.uuidv7(),
  propertyId: idSchema,
  assignmentId: idSchema,
  step: z.enum(PROGRESS_STEPS),
  // When it happened on the phone.
  occurredAt: z.iso.datetime(),
  // Start on a room whose guest hasn't checked out: "Start anyway" was tapped.
  guestMayBeIn: z.boolean().optional(),
  // Done: how many checklist items were ticked, of how many.
  checklist: z
    .object({ ticked: z.number().int().min(0).max(50), total: z.number().int().min(0).max(50) })
    .refine((c) => c.ticked <= c.total, "Ticked can't be more than the items on the list.")
    .optional(),
})
export type ProgressInput = z.input<typeof progressInputSchema>

export const progressResultSchema = z.object({
  assignmentId: idSchema,
  number: z.string(),
  // applied; unchanged (it already was); superseded (Done recorded, but a later status change to
  // the room was kept: `message` says which).
  outcome: z.enum(['applied', 'unchanged', 'superseded']),
  status: z.enum(ASSIGNMENT_STATUSES),
  message: z.string().nullable(),
})
export type ProgressResult = z.infer<typeof progressResultSchema>

// Brick 4 (spec: docs/specs/stage-2-inspections.md): rooms done this shift, for a supervisor or GM
// to pass or send back, and the ones already inspected or sent back.
export const inspectionRoomSchema = z.object({
  assignmentId: idSchema,
  roomId: idSchema,
  number: z.string(),
  floor: z.number().int(),
  roomTypeName: z.string(),
  status: z.enum(ASSIGNMENT_STATUSES),
  housekeepingStatus: z.enum(['clean', 'inspected', 'dirty']),
  occupancy: z.enum(BOARD_OCCUPANCY),
  arrivalToday: z.boolean(),
  attendant: z.object({ id: idSchema, name: z.string() }),
  doneAt: z.iso.datetime().nullable(),
  checklist: z.object({ kind: checklistKindSchema, items: z.array(z.string()) }),
  fails: z.number().int(),
  // The last inspection: who and when, and what failed if it was sent back.
  last: z
    .object({
      by: z.string(),
      at: z.iso.datetime(),
      items: z.array(z.string()),
      note: z.string().nullable(),
    })
    .nullable(),
  // The caller cleaned it: someone else inspects it.
  own: z.boolean(),
})
export type InspectionRoom = z.infer<typeof inspectionRoomSchema>

export const inspectionsSchema = z.object({
  hotel: z.object({
    id: idSchema,
    name: z.string(),
    businessDate: calendarDateSchema,
    timeZone: z.string(),
  }),
  // Who is inspecting (named on results still waiting on the phone).
  inspector: z.object({ id: idSchema, name: z.string() }),
  // Done first (an arrival today first, then by when done), then sent back, then inspected.
  rooms: z.array(inspectionRoomSchema),
})
export type Inspections = z.infer<typeof inspectionsSchema>

export const INSPECTION_NOTE_MAX = 300

export const inspectInputSchema = z
  .object({
    idempotencyKey: z.uuidv7(),
    propertyId: idSchema,
    assignmentId: idSchema,
    result: z.enum(INSPECTION_RESULTS),
    // When it happened on the phone.
    occurredAt: z.iso.datetime(),
    // Fail: the checklist items that failed, and a note for the attendant.
    failedItems: z.array(z.string().trim().min(1).max(CHECKLIST_ITEM_MAX)).max(50).default([]),
    note: z.string().trim().max(INSPECTION_NOTE_MAX).optional(),
  })
  .refine((ask) => ask.result === 'fail' || ask.failedItems.length === 0, {
    message: 'A room with failed items is sent back, not passed.',
    path: ['failedItems'],
  })
  .refine((ask) => ask.result === 'pass' || ask.failedItems.length > 0 || Boolean(ask.note), {
    message: 'Mark what failed or add a note.',
    path: ['note'],
  })
export type InspectInput = z.input<typeof inspectInputSchema>

export const inspectResultSchema = z.object({
  assignmentId: idSchema,
  number: z.string(),
  // As for progress: applied, unchanged, or superseded (the room's status kept a later change).
  outcome: z.enum(['applied', 'unchanged', 'superseded']),
  status: z.enum(ASSIGNMENT_STATUSES),
  message: z.string().nullable(),
})
export type InspectResult = z.infer<typeof inspectResultSchema>

export const housekeepingContract = {
  housekeeping: {
    board: oc.input(boardInputSchema).output(boardSchema),
    assign: oc.input(assignRoomsInputSchema).output(assignRoomsResultSchema),
    credits: oc.input(boardInputSchema).output(roomCreditsSchema),
    setCredits: oc
      .input(setRoomCreditsInputSchema)
      .output(z.object({ roomTypeId: idSchema, credits: creditsSchema })),
    setChecklist: oc
      .input(setChecklistInputSchema)
      .output(
        z.object({ roomTypeId: idSchema, kind: checklistKindSchema, items: z.array(z.string()) }),
      ),
    myRooms: oc.input(boardInputSchema).output(myRoomsSchema),
    progress: oc.input(progressInputSchema).output(progressResultSchema),
    inspections: oc.input(boardInputSchema).output(inspectionsSchema),
    inspect: oc.input(inspectInputSchema).output(inspectResultSchema),
  },
}
