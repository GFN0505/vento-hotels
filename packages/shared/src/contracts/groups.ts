// Group reservations and the rooming list (brick 14, spec: stage-1-group-reservations.md).
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { calendarDateSchema } from '../dates.ts'
import {
  GROUP_MAX_ROOMS,
  GROUP_MIN_ROOMS,
  GROUP_NAME_MAX,
  GROUP_NAME_MIN,
  ROOMING_LIST_MAX_LINES,
} from '../groups.ts'
import { idSchema } from '../ids.ts'
import { deskSourceSchema, NOTES_MAX, reservationStatusSchema } from '../reservations.ts'
import { guestChoiceSchema } from './reservations.ts'

const amount = z.string()

export const groupNameSchema = z
  .string()
  .trim()
  .min(GROUP_NAME_MIN, 'Enter the group’s name')
  .max(GROUP_NAME_MAX, `Use ${GROUP_NAME_MAX} characters or fewer`)

export const createGroupSchema = z
  .object({
    // Made when the sheet opened: pressing twice returns the same booking.
    idempotencyKey: z.uuidv7(),
    propertyId: idSchema,
    groupName: groupNameSchema,
    // The group's contact (the organiser or their planner), never a room's guest.
    guest: guestChoiceSchema,
    source: deskSourceSchema,
    notes: z.string().trim().max(NOTES_MAX, 'Use 500 characters or fewer').optional(),
    corporateAccountId: idSchema.optional(),
    arrival: calendarDateSchema,
    departure: calendarDateSchema,
    ratePlanId: idSchema,
    adults: z.number().int().min(1, 'At least 1 adult').max(20),
    children: z.number().int().min(0).max(20).default(0),
    // Room nights on one master folio (true) or each guest pays (false).
    masterFolio: z.boolean().default(true),
    rooms: z
      .array(
        z.object({
          roomTypeId: idSchema,
          count: z.number().int().min(1).max(GROUP_MAX_ROOMS),
          // The quote of one room of this type, as the sheet showed it.
          quoteHash: z.string().min(1),
          // A restriction booked through, as on a single booking.
          restrictionReason: z.string().trim().min(3).max(300).optional(),
        }),
      )
      .min(1, 'Add at least one room')
      .max(20),
  })
  .refine((input) => input.departure > input.arrival, {
    message: 'Departure must be after arrival',
    path: ['departure'],
  })
  .refine(
    (input) => {
      const total = input.rooms.reduce((sum, room) => sum + room.count, 0)
      return total >= GROUP_MIN_ROOMS && total <= GROUP_MAX_ROOMS
    },
    {
      message: `A group has ${GROUP_MIN_ROOMS} to ${GROUP_MAX_ROOMS} rooms`,
      path: ['rooms'],
    },
  )
  .refine((input) => new Set(input.rooms.map((r) => r.roomTypeId)).size === input.rooms.length, {
    message: 'Each room type once',
    path: ['rooms'],
  })
export type CreateGroupInput = z.input<typeof createGroupSchema>

export const groupRoomSchema = z.object({
  stayId: idSchema,
  version: z.number().int(),
  // Null: name to come.
  guest: z.object({ id: idSchema, name: z.string() }).nullable(),
  roomTypeId: idSchema,
  roomTypeName: z.string(),
  arrival: calendarDateSchema,
  departure: calendarDateSchema,
  room: z.string().nullable(),
  status: z.enum(['confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show']),
  // What the reader may do on this room now (the server checks again).
  can: z.object({
    name: z.boolean(),
    cancel: z.boolean(),
    noShow: z.boolean(),
    folio: z.boolean(),
  }),
})
export type GroupRoom = z.infer<typeof groupRoomSchema>

export const groupViewSchema = z.object({
  id: idSchema,
  number: z.string(),
  groupName: z.string(),
  status: reservationStatusSchema,
  property: z.object({ id: idSchema, name: z.string(), businessDate: calendarDateSchema }),
  arrival: calendarDateSchema,
  departure: calendarDateSchema,
  // Masked (NDPA 2023, D45); the lead guest's reservation page has Show.
  contact: z.object({
    name: z.string(),
    maskedPhone: z.string().nullable(),
    maskedEmail: z.string().nullable(),
  }),
  corporate: z.object({ id: idSchema, name: z.string(), number: z.string() }).nullable(),
  bookedByName: z.string(),
  notes: z.string().nullable(),
  // Sum of the rooms' versions (cancel the whole group).
  version: z.number().int(),
  // What the master folio pays: room nights, everything, or none (each guest pays).
  routing: z.enum(['none', 'room_nights', 'everything']),
  rooms: z.array(groupRoomSchema),
  types: z.array(
    z.object({
      roomTypeId: idSchema,
      name: z.string(),
      code: z.string(),
      // Rooms not cancelled or no-show.
      rooms: z.number().int(),
      // The first room's sold price on its first night (the group's rate as booked).
      rate: amount,
      perNight: amount,
    }),
  ),
  named: z.number().int(),
  live: z.number().int(),
  quotedTotal: amount,
  depositDue: z.object({ amount, dueAt: z.iso.datetime() }).nullable(),
  master: z
    .object({
      // Null until made (groups booked before the master folio existed have it from booking).
      folioId: idSchema.nullable(),
      // The first stay, where the master folio lives (decision 0038): the folio page's address.
      stayId: idSchema,
      number: z.string(),
      payerName: z.string(),
      status: z.enum(['open', 'settled', 'closed']),
      charged: amount,
      received: amount,
      balance: amount,
      // Settle master folio: offered when no room is confirmed or in house; why not otherwise.
      settle: z.object({
        allowed: z.boolean(),
        blocked: z.string().nullable(),
        // A balance to send to the corporate account's city ledger (brick 12's dialog).
        cityLedger: z.boolean(),
      }),
    })
    .nullable(),
  can: z.object({ manage: z.boolean(), folio: z.boolean(), settle: z.boolean() }),
})
export type GroupView = z.infer<typeof groupViewSchema>

export const nameRoomsSchema = z.object({
  idempotencyKey: z.uuidv7(),
  reservationId: idSchema,
  names: z
    .array(z.object({ stayId: idSchema, guest: guestChoiceSchema }))
    .min(1)
    .max(ROOMING_LIST_MAX_LINES)
    .refine((list) => new Set(list.map((n) => n.stayId)).size === list.length, {
      message: 'One name per room',
    }),
})
export type NameRoomsInput = z.input<typeof nameRoomsSchema>

export const settleMasterSchema = z.object({
  idempotencyKey: z.uuidv7(),
  reservationId: idSchema,
})
export type SettleMasterInput = z.input<typeof settleMasterSchema>

export const groupsContract = {
  groups: {
    create: oc
      .input(createGroupSchema)
      .output(z.object({ id: idSchema, number: z.string(), rooms: z.number().int() })),
    get: oc.input(z.object({ reservationId: idSchema })).output(groupViewSchema),
    name: oc.input(nameRoomsSchema).output(z.object({ named: z.number().int() })),
    settleMaster: oc
      .input(settleMasterSchema)
      .output(z.object({ folioId: idSchema, status: z.enum(['open', 'settled', 'closed']) })),
  },
}
