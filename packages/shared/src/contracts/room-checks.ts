// Room checks and discrepancies (spec: docs/specs/stage-2-room-checks.md). Attendants and
// supervisors walk their floors at the hotel's check times and mark each room Occupied or Vacant
// (room_check.do, a PIN session and offline through the outbox); the server compares the marks with
// front office status at the phone's check time. Differences are discrepancies a GM or owner
// resolves with a reason on Leakage (room_discrepancy.resolve, never the person who did the check).
// Check times are per hotel, set by the GM in Settings › Housekeeping (property.operating_times).
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { calendarDateSchema } from '../dates.ts'
import { idSchema } from '../ids.ts'
import {
  checkTimeSchema,
  checkTimesSchema,
  DISCREPANCY_KINDS,
  DISCREPANCY_REASON_MAX,
  DISCREPANCY_REASON_MIN,
  ROOM_MARKS,
} from '../room-checks.ts'
import { boardInputSchema } from './housekeeping.ts'

export const roomMarkSchema = z.enum(ROOM_MARKS)
export const discrepancyKindSchema = z.enum(DISCREPANCY_KINDS)

// The room checks a person can do now at a hotel: the current check time, and their floors (the
// floors of their rooms this shift; every floor with rooms assigned for a supervisor). Rooms out of
// order tonight aren't checked. No system status is sent: the check stays independent.
export const dueChecksSchema = z.object({
  hotel: z.object({ id: idSchema, name: z.string(), timeZone: z.string() }),
  times: z.array(z.string()),
  // Null before the day's first check time.
  slot: z.object({ date: calendarDateSchema, time: z.string(), late: z.boolean() }).nullable(),
  floors: z.array(
    z.object({
      floor: z.number().int(),
      rooms: z.array(z.object({ id: idSchema, number: z.string() })),
      // Sent for this check time already (by anyone).
      sent: z.object({ byName: z.string(), at: z.iso.datetime() }).nullable(),
    }),
  ),
})
export type DueChecks = z.infer<typeof dueChecksSchema>

// One floor's check from the phone (through the outbox, its key the client's): when it was done by
// the phone's clock, and what was found in each room.
export const submitRoomCheckInputSchema = z.object({
  idempotencyKey: z.uuidv7(),
  propertyId: idSchema,
  floor: z.number().int(),
  date: calendarDateSchema,
  time: checkTimeSchema,
  checkedAt: z.iso.datetime(),
  marks: z
    .array(z.object({ roomId: idSchema, found: roomMarkSchema }))
    .min(1, 'Mark every room.')
    .max(200)
    .refine(
      (marks) => new Set(marks.map((m) => m.roomId)).size === marks.length,
      'Each room only once.',
    ),
})
export type SubmitRoomCheckInput = z.input<typeof submitRoomCheckInputSchema>

// What the phone is told: how many rooms and differences, never which or what kind.
export const roomCheckResultSchema = z.object({
  id: idSchema,
  floor: z.number().int(),
  time: z.string(),
  rooms: z.number().int(),
  differences: z.number().int(),
})
export type RoomCheckResult = z.infer<typeof roomCheckResultSchema>

export const discrepancySchema = z.object({
  id: idSchema,
  kind: discrepancyKindSchema,
  roomNumber: z.string(),
  roomTypeName: z.string(),
  time: z.string(),
  checkedAt: z.iso.datetime(),
  checkedByName: z.string(),
  // "Room 406 · shown vacant, found used at 10:00 (attendant: Blessing Udo)"
  words: z.string(),
  // A sleeper's stay: who the system had in the room.
  stay: z
    .object({ reservationId: idSchema, reservationNumber: z.string(), guestName: z.string() })
    .nullable(),
  businessDate: calendarDateSchema,
  // False for the person who did the check, or without room_discrepancy.resolve.
  canResolve: z.boolean(),
})
export type Discrepancy = z.infer<typeof discrepancySchema>

// The open discrepancies of a hotel (Leakage), oldest first.
export const openDiscrepanciesSchema = z.object({
  items: z.array(discrepancySchema),
})
export type OpenDiscrepancies = z.infer<typeof openDiscrepanciesSchema>

export const resolveDiscrepancyInputSchema = z.object({
  id: idSchema,
  reason: z
    .string()
    .trim()
    .min(DISCREPANCY_REASON_MIN, 'Say what happened, in a few words.')
    .max(DISCREPANCY_REASON_MAX, `Use ${DISCREPANCY_REASON_MAX} characters or fewer.`),
})
export type ResolveDiscrepancyInput = z.input<typeof resolveDiscrepancyInputSchema>

export const checkTimesViewSchema = z.object({
  times: z.array(z.string()),
  canEdit: z.boolean(),
})
export type CheckTimesView = z.infer<typeof checkTimesViewSchema>

export const setCheckTimesInputSchema = z.object({ propertyId: idSchema, times: checkTimesSchema })
export type SetCheckTimesInput = z.input<typeof setCheckTimesInputSchema>

export const roomChecksContract = {
  roomChecks: {
    due: oc.input(boardInputSchema).output(dueChecksSchema),
    submit: oc.input(submitRoomCheckInputSchema).output(roomCheckResultSchema),
    discrepancies: oc.input(boardInputSchema).output(openDiscrepanciesSchema),
    resolve: oc
      .input(resolveDiscrepancyInputSchema)
      .output(z.object({ id: idSchema, resolvedByName: z.string() })),
    times: oc.input(boardInputSchema).output(checkTimesViewSchema),
    setTimes: oc.input(setCheckTimesInputSchema).output(checkTimesViewSchema),
  },
}
