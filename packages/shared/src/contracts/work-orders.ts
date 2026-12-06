// Faults and work orders (spec: docs/specs/stage-2-work-orders.md). Anyone working at the hotel
// reports a fault (work_order.report), online or from the phone's outbox with its photo; maintenance
// and GMs work the board (work_order.manage): assign, start, resolve, reopen, close, and put the
// room out of order through the Stage 1 service, linked to the work order.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { calendarDateSchema } from '../dates.ts'
import { idSchema } from '../ids.ts'
import { amountSchema } from '../money.ts'
import { OOO_NOTE_MAX } from '../tape-chart.ts'
import {
  WORK_ORDER_AREAS,
  WORK_ORDER_CATEGORIES,
  WORK_ORDER_LOCATION_MAX,
  WORK_ORDER_LOCATION_MIN,
  WORK_ORDER_NOTE_MAX,
  WORK_ORDER_NOTE_MIN,
  WORK_ORDER_PHOTO_TYPES,
  WORK_ORDER_PRIORITIES,
  WORK_ORDER_STATUSES,
  WORK_ORDER_TITLE_MAX,
  WORK_ORDER_TITLE_MIN,
} from '../work-orders.ts'
import { BOARD_OCCUPANCY, boardInputSchema } from './housekeeping.ts'
import { outOfOrderViewSchema } from './tape-chart.ts'

export const workOrderStatusSchema = z.enum(WORK_ORDER_STATUSES)
export const workOrderAreaSchema = z.enum(WORK_ORDER_AREAS)
export const workOrderCategorySchema = z.enum(WORK_ORDER_CATEGORIES)
export const workOrderPrioritySchema = z.enum(WORK_ORDER_PRIORITIES)

const titleSchema = z
  .string()
  .trim()
  .min(WORK_ORDER_TITLE_MIN, "Say what's wrong, in a few words.")
  .max(WORK_ORDER_TITLE_MAX, `Use ${WORK_ORDER_TITLE_MAX} characters or fewer.`)

const noteSchema = z
  .string()
  .trim()
  .min(WORK_ORDER_NOTE_MIN, 'Say what was done, in a few words.')
  .max(WORK_ORDER_NOTE_MAX, `Use ${WORK_ORDER_NOTE_MAX} characters or fewer.`)

// A report, made on the device (its id is the client id: a resend from the outbox finds the first
// result). The photo travels with it, base64 (≤ 5 MB once decoded).
export const reportWorkOrderInputSchema = z
  .object({
    idempotencyKey: z.uuidv7(),
    propertyId: idSchema,
    area: workOrderAreaSchema,
    roomId: idSchema.optional(),
    location: z
      .string()
      .trim()
      .min(WORK_ORDER_LOCATION_MIN, 'Say where it is.')
      .max(WORK_ORDER_LOCATION_MAX, `Use ${WORK_ORDER_LOCATION_MAX} characters or fewer.`)
      .optional(),
    category: workOrderCategorySchema,
    title: titleSchema,
    urgent: z.boolean().default(false),
    // When it was reported on the phone.
    occurredAt: z.iso.datetime(),
    photo: z
      .object({
        contentType: z.enum(WORK_ORDER_PHOTO_TYPES),
        data: z.string().min(16).max(7_200_000),
      })
      .optional(),
  })
  .refine((input) => input.area !== 'room' || Boolean(input.roomId), {
    message: 'Pick the room.',
    path: ['roomId'],
  })
  .refine((input) => input.area === 'room' || Boolean(input.location), {
    message: 'Say where it is.',
    path: ['location'],
  })
export type ReportWorkOrderInput = z.input<typeof reportWorkOrderInputSchema>

export const reportedWorkOrderSchema = z.object({
  id: idSchema,
  number: z.string(),
  roomNumber: z.string().nullable(),
  location: z.string().nullable(),
  title: z.string(),
})
export type ReportedWorkOrder = z.infer<typeof reportedWorkOrderSchema>

// One card on the board.
export const workOrderCardSchema = z.object({
  id: idSchema,
  number: z.string(),
  status: workOrderStatusSchema,
  priority: workOrderPrioritySchema,
  area: workOrderAreaSchema,
  category: workOrderCategorySchema,
  title: z.string(),
  room: z
    .object({ id: idSchema, number: z.string(), occupancy: z.enum(BOARD_OCCUPANCY) })
    .nullable(),
  location: z.string().nullable(),
  reportedByName: z.string(),
  reportedAt: z.iso.datetime(),
  assignee: z.object({ id: idSchema, name: z.string() }).nullable(),
  // Out of order from this work order tonight: the first night back in service.
  outOfOrderTo: calendarDateSchema.nullable(),
  resolvedAt: z.iso.datetime().nullable(),
  resolvedBusinessDate: calendarDateSchema.nullable(),
  resolutionNote: z.string().nullable(),
  hasPhoto: z.boolean(),
})
export type WorkOrderCard = z.infer<typeof workOrderCardSchema>

export const workOrderBoardSchema = z.object({
  hotel: z.object({
    id: idSchema,
    name: z.string(),
    businessDate: calendarDateSchema,
    timeZone: z.string(),
  }),
  // What the reader may do (the server checks again on every action).
  can: z.object({ manage: z.boolean(), outOfOrder: z.boolean() }),
  // "6 open · 2 urgent · 2 rooms out of order": not resolved yet, urgent among them, and rooms out
  // of order tonight from a work order.
  counts: z.object({
    open: z.number().int(),
    urgent: z.number().int(),
    outOfOrder: z.number().int(),
  }),
  // Not closed, and resolved ones only on the business date they were resolved. Urgent first, then
  // the oldest.
  items: z.array(workOrderCardSchema),
})
export type WorkOrderBoard = z.infer<typeof workOrderBoardSchema>

export const workOrderIdInputSchema = z.object({ id: idSchema })

export const workOrderHistorySchema = z.object({
  at: z.iso.datetime(),
  byName: z.string(),
  // "Reported", "Assigned to Sani Bello", "Resolved: Replaced the capacitor · ₦15,000.00"
  text: z.string(),
})

export const workOrderDetailSchema = workOrderCardSchema.extend({
  propertyId: idSchema,
  businessDate: calendarDateSchema,
  cost: z.string().nullable(),
  currency: z.string(),
  // The room's out-of-order period from this work order, while it hasn't ended.
  outOfOrder: outOfOrderViewSchema.nullable(),
  // The room is out of order tonight for another reason (Back in service isn't offered).
  roomOutOfOrderOther: z.boolean(),
  history: z.array(workOrderHistorySchema),
  // Who it can be assigned to: the hotel's maintenance people and GMs.
  people: z.array(z.object({ id: idSchema, name: z.string() })),
  can: z.object({ manage: z.boolean(), outOfOrder: z.boolean(), photo: z.boolean() }),
})
export type WorkOrderDetail = z.infer<typeof workOrderDetailSchema>

export const assignWorkOrderInputSchema = z.object({ id: idSchema, assigneeId: idSchema })

export const resolveWorkOrderInputSchema = z.object({
  id: idSchema,
  note: noteSchema,
  // ₦, optional (plan ⚑ 13).
  cost: amountSchema
    .refine((value) => !value.startsWith('-'), 'The cost must be ₦0.00 or more.')
    .optional(),
  // The room comes back in service today (when it is out of order from this work order).
  backInService: z.boolean().default(false),
})
export type ResolveWorkOrderInput = z.input<typeof resolveWorkOrderInputSchema>

export const reopenWorkOrderInputSchema = z.object({
  id: idSchema,
  note: z
    .string()
    .trim()
    .min(WORK_ORDER_NOTE_MIN, "Say what's still wrong.")
    .max(WORK_ORDER_NOTE_MAX, `Use ${WORK_ORDER_NOTE_MAX} characters or fewer.`),
})

// Put the room out of order from the work order (Stage 1 rules): from the business date or later,
// the reason from the category, the note from the work order unless changed.
export const workOrderOutOfOrderInputSchema = z
  .object({
    idempotencyKey: z.uuidv7(),
    id: idSchema,
    from: calendarDateSchema,
    backInService: calendarDateSchema,
    note: z.string().trim().max(OOO_NOTE_MAX).optional(),
  })
  .refine((input) => input.backInService > input.from, {
    message: 'Back in service must be after From',
    path: ['backInService'],
  })
export type WorkOrderOutOfOrderInput = z.input<typeof workOrderOutOfOrderInputSchema>

export const workOrderPhotoLinkSchema = z.object({
  url: z.string(),
  contentType: z.string(),
  expiresInSeconds: z.number().int(),
})

export const workOrdersContract = {
  workOrders: {
    report: oc.input(reportWorkOrderInputSchema).output(reportedWorkOrderSchema),
    board: oc.input(boardInputSchema).output(workOrderBoardSchema),
    get: oc.input(workOrderIdInputSchema).output(workOrderDetailSchema),
    assign: oc.input(assignWorkOrderInputSchema).output(workOrderDetailSchema),
    start: oc.input(workOrderIdInputSchema).output(workOrderDetailSchema),
    resolve: oc.input(resolveWorkOrderInputSchema).output(workOrderDetailSchema),
    reopen: oc.input(reopenWorkOrderInputSchema).output(workOrderDetailSchema),
    close: oc.input(workOrderIdInputSchema).output(workOrderDetailSchema),
    outOfOrder: oc.input(workOrderOutOfOrderInputSchema).output(workOrderDetailSchema),
    photo: oc.input(workOrderIdInputSchema).output(workOrderPhotoLinkSchema),
    // The rooms of a hotel to pick from on New work order (number and type), lighter than the board.
    rooms: oc
      .input(boardInputSchema)
      .output(z.array(z.object({ id: idSchema, number: z.string(), floor: z.number().int() }))),
  },
}
