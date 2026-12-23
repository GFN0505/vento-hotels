// Lost and found (Stage 2 brick 11, spec: docs/specs/stage-2-lost-and-found.md, DOMAIN "Lost and
// found"): the words, limits, schemas and pure rules the API and the web app share. An item moves
// stored → returned / disposed; a closed item takes no second action. It is kept until its found
// date plus the group's retention days (plan ⚑ 15), then shows Due to dispose; nothing is ever
// disposed automatically. ID documents are never kept: return or destroy, from day one.
import { z } from 'zod'
import { addDays, type CalendarDate, calendarDateSchema, nightsBetween } from './dates.ts'
import { idSchema } from './ids.ts'
import { pageQuerySchema, pageSchema } from './pagination.ts'
import { formatRateDate } from './rates.ts'
import { WORK_ORDER_PHOTO_MAX_BYTES, WORK_ORDER_PHOTO_TYPES } from './work-orders.ts'

export const LOST_ITEM_STATUSES = ['stored', 'returned', 'disposed'] as const
export type LostItemStatus = (typeof LOST_ITEM_STATUSES)[number]

// How a disposed item went: given away or thrown out (Disposed), or destroyed (ID documents only
// ever this way).
export const LOST_ITEM_DISPOSALS = ['disposed', 'destroyed'] as const
export type LostItemDisposal = (typeof LOST_ITEM_DISPOSALS)[number]
export const LOST_ITEM_DISPOSAL_LABELS: Record<LostItemDisposal, string> = {
  disposed: 'Disposed',
  destroyed: 'Destroyed',
}

// The list's chips: held (stored, the default), due to dispose (stored and past kept until, or
// holding ID documents), closed (returned or disposed).
export const LOST_ITEM_VIEWS = ['held', 'due', 'closed'] as const
export type LostItemView = (typeof LOST_ITEM_VIEWS)[number]
export const LOST_ITEM_VIEW_LABELS: Record<LostItemView, string> = {
  held: 'Held',
  due: 'Due to dispose',
  closed: 'Closed',
}

export const LOST_ITEM_DESCRIPTION_MIN = 2
export const LOST_ITEM_DESCRIPTION_MAX = 80
export const LOST_ITEM_PLACE_MIN = 2
export const LOST_ITEM_PLACE_MAX = 60
export const LOST_ITEM_NOTE_MIN = 3
export const LOST_ITEM_NOTE_MAX = 200
export const LOST_ITEM_RETURNED_TO_MIN = 2
export const LOST_ITEM_RETURNED_TO_MAX = 80
// Kept until = found date + this many days (group setting, plan ⚑ 15).
export const LOST_ITEM_RETENTION_DEFAULT = 90
export const LOST_ITEM_RETENTION_MIN = 30
export const LOST_ITEM_RETENTION_MAX = 365
// An item found in an empty room belongs to the last stay to leave it within this many days.
export const LOST_ITEM_STAY_DAYS = 3
// A logged item from the outbox older than this is dated when it reaches the server (as faults).
export const LOST_ITEM_MAX_AGE_DAYS = 7
// The photo pipeline is the work order one (plan ⚑ 7).
export const LOST_ITEM_PHOTO_MAX_BYTES = WORK_ORDER_PHOTO_MAX_BYTES
export const LOST_ITEM_PHOTO_WRONG_FILE = "That isn't a photo. Take a photo of the item."
// How many recently used storage places the form suggests.
export const LOST_ITEM_PLACES_MAX = 8

// Said when an item is logged on the phone with no connection (plan ⚑ 7).
export const LOST_ITEM_SAVED_OFFLINE = "Saved on this device · sends when you're back online"

// "LF-0012": numbered per hotel, never reused.
export function lostItemNumber(n: number): string {
  return `LF-${String(n).padStart(4, '0')}`
}

export function keptUntilOf(foundOn: CalendarDate, retentionDays: number): CalendarDate {
  return addDays(foundOn, retentionDays)
}

// Past kept until on the hotel's business date (the day after kept until is the first day due).
export function isPastKeep(keptUntil: CalendarDate, today: CalendarDate): boolean {
  return today > keptUntil
}

// Whether an item may be disposed now, and how (rule 6): stored, and past kept until, or holding ID
// documents at any time (then only Destroyed).
export function disposalsFor(
  item: { status: LostItemStatus; idDocuments: boolean; keptUntil: CalendarDate },
  today: CalendarDate,
): readonly LostItemDisposal[] {
  if (item.status !== 'stored') return []
  if (item.idDocuments) return ['destroyed']
  return isPastKeep(item.keptUntil, today) ? LOST_ITEM_DISPOSALS : []
}

// The item's line on a card or row: "Returned 24 Nov", "Destroyed 2 Dec", "ID document · return or
// destroy", "Due to dispose", "Guest contacted", "Kept · 89 days left".
export function lostItemStatusWords(
  item: {
    status: LostItemStatus
    idDocuments: boolean
    keptUntil: CalendarDate
    contacted: boolean
    closedOn: CalendarDate | null
    disposal: LostItemDisposal | null
  },
  today: CalendarDate,
): string {
  const on = item.closedOn ? ` ${formatRateDate(item.closedOn, false)}` : ''
  if (item.status === 'returned') return `Returned${on}`
  if (item.status === 'disposed')
    return `${LOST_ITEM_DISPOSAL_LABELS[item.disposal ?? 'disposed']}${on}`
  if (item.idDocuments) return 'ID document · return or destroy'
  if (isPastKeep(item.keptUntil, today)) return 'Due to dispose'
  if (item.contacted) return 'Guest contacted'
  const left = nightsBetween(today, item.keptUntil)
  if (left === 0) return 'Kept · last day'
  return `Kept · ${left === 1 ? '1 day' : `${left} days`} left`
}

// The badge tone for the status line.
export function lostItemTone(
  item: {
    status: LostItemStatus
    idDocuments: boolean
    keptUntil: CalendarDate
    contacted: boolean
  },
  today: CalendarDate,
): 'rose' | 'amber' | 'blue' | 'emerald' | 'slate' {
  if (item.status === 'returned') return 'emerald'
  if (item.status === 'disposed') return 'slate'
  if (item.idDocuments) return 'rose'
  if (isPastKeep(item.keptUntil, today)) return 'amber'
  return item.contacted ? 'blue' : 'slate'
}

// "403" or "Lobby".
export const lostItemWhere = (item: { roomNumber: string | null; place: string | null }) =>
  item.roomNumber ?? item.place ?? ''

// The toast once the server has it: "Logged LF-0012 · Silver wristwatch".
export function loggedWords(item: { number: string; description: string }): string {
  return `Logged ${item.number} · ${item.description}`
}

// --- Schemas ------------------------------------------------------------------------------------

const descriptionSchema = z
  .string()
  .trim()
  .min(LOST_ITEM_DESCRIPTION_MIN, 'Say what it is, in a few words.')
  .max(LOST_ITEM_DESCRIPTION_MAX, `Use ${LOST_ITEM_DESCRIPTION_MAX} characters or fewer.`)

export const lostItemPlaceSchema = z
  .string()
  .trim()
  .min(LOST_ITEM_PLACE_MIN, 'Say where, in a few words.')
  .max(LOST_ITEM_PLACE_MAX, `Use ${LOST_ITEM_PLACE_MAX} characters or fewer.`)

const noteSchema = z
  .string()
  .trim()
  .min(LOST_ITEM_NOTE_MIN, 'Say what happened, in a few words.')
  .max(LOST_ITEM_NOTE_MAX, `Use ${LOST_ITEM_NOTE_MAX} characters or fewer.`)

export const lostItemStatusSchema = z.enum(LOST_ITEM_STATUSES)
export const lostItemDisposalSchema = z.enum(LOST_ITEM_DISPOSALS)
export const lostItemViewSchema = z.enum(LOST_ITEM_VIEWS)

// Logged on the device (its key makes a resend find the first item). Found in a room of the hotel,
// or a place; the photo travels with it, base64 (≤ 5 MB once decoded).
export const logLostItemInputSchema = z
  .object({
    idempotencyKey: z.uuidv7(),
    propertyId: idSchema,
    roomId: idSchema.optional(),
    place: lostItemPlaceSchema.optional(),
    description: descriptionSchema,
    storage: lostItemPlaceSchema,
    idDocuments: z.boolean().default(false),
    // When it was found, by the phone's clock.
    occurredAt: z.iso.datetime(),
    photo: z
      .object({
        contentType: z.enum(WORK_ORDER_PHOTO_TYPES),
        data: z.string().min(16).max(7_200_000),
      })
      .optional(),
  })
  .refine((input) => Boolean(input.roomId) !== Boolean(input.place), {
    message: 'Pick the room, or say where it was found.',
    path: ['place'],
  })
export type LogLostItemInput = z.input<typeof logLostItemInputSchema>

export const loggedLostItemSchema = z.object({
  id: idSchema,
  number: z.string(),
  description: z.string(),
  roomNumber: z.string().nullable(),
  place: z.string().nullable(),
})
export type LoggedLostItem = z.infer<typeof loggedLostItemSchema>

// One item on the list (no guest: attendants see the list too).
export const lostItemCardSchema = z.object({
  id: idSchema,
  number: z.string(),
  status: lostItemStatusSchema,
  description: z.string(),
  roomNumber: z.string().nullable(),
  place: z.string().nullable(),
  storage: z.string(),
  idDocuments: z.boolean(),
  contacted: z.boolean(),
  foundAt: z.iso.datetime(),
  foundByName: z.string(),
  keptUntil: calendarDateSchema,
  closedOn: calendarDateSchema.nullable(),
  disposal: lostItemDisposalSchema.nullable(),
  hasPhoto: z.boolean(),
})
export type LostItemCard = z.infer<typeof lostItemCardSchema>

export const lostItemsInputSchema = pageQuerySchema.extend({
  propertyId: idSchema,
  view: lostItemViewSchema.default('held'),
})
export type LostItemsInput = z.input<typeof lostItemsInputSchema>

export const lostItemsPageSchema = pageSchema(lostItemCardSchema).extend({
  hotel: z.object({
    id: idSchema,
    name: z.string(),
    businessDate: calendarDateSchema,
    timeZone: z.string(),
  }),
  // "14 items held · 2 due to dispose": stored items, and those among them due (or ID documents).
  counts: z.object({ held: z.number().int(), due: z.number().int() }),
  can: z.object({ log: z.boolean(), manage: z.boolean() }),
})
export type LostItemsPage = z.infer<typeof lostItemsPageSchema>

export const lostItemHistorySchema = z.object({
  at: z.iso.datetime(),
  byName: z.string(),
  // "Logged", "Guest contacted: Called, collecting Friday", "Moved to Safe", "Returned to Ada Obi"
  text: z.string(),
})

export const lostItemDetailSchema = lostItemCardSchema.extend({
  propertyId: idSchema,
  businessDate: calendarDateSchema,
  contactNote: z.string().nullable(),
  returnedTo: z.string().nullable(),
  closeNote: z.string().nullable(),
  closedByName: z.string().nullable(),
  // The stay it came from, for people who manage items only (attendants never see the guest).
  stay: z
    .object({
      guestName: z.string(),
      reservationId: idSchema,
      reservationNumber: z.string(),
      departure: calendarDateSchema,
      inHouse: z.boolean(),
    })
    .nullable(),
  history: z.array(lostItemHistorySchema),
  can: z.object({
    manage: z.boolean(),
    // The ways it may be disposed now (empty: not due, closed, or logged by the reader).
    dispose: z.array(lostItemDisposalSchema),
    // Logged by the reader: someone else disposes it.
    own: z.boolean(),
    photo: z.boolean(),
  }),
})
export type LostItemDetail = z.infer<typeof lostItemDetailSchema>

export const lostItemIdInputSchema = z.object({ id: idSchema })

export const contactedLostItemInputSchema = z.object({ id: idSchema, note: noteSchema })
export const moveLostItemInputSchema = z.object({ id: idSchema, storage: lostItemPlaceSchema })
export const returnLostItemInputSchema = z.object({
  id: idSchema,
  returnedTo: z
    .string()
    .trim()
    .min(LOST_ITEM_RETURNED_TO_MIN, 'Say who it went to.')
    .max(LOST_ITEM_RETURNED_TO_MAX, `Use ${LOST_ITEM_RETURNED_TO_MAX} characters or fewer.`),
  // How they proved it was theirs.
  note: noteSchema,
})
export const disposeLostItemInputSchema = z.object({
  id: idSchema,
  how: lostItemDisposalSchema,
  note: noteSchema,
})
export type ReturnLostItemInput = z.input<typeof returnLostItemInputSchema>
export type DisposeLostItemInput = z.input<typeof disposeLostItemInputSchema>

// Items found in one room on the business date (the room page's Lost & found card).
export const roomLostItemsInputSchema = z.object({ propertyId: idSchema, roomId: idSchema })
export const roomLostItemSchema = z.object({
  id: idSchema,
  number: z.string(),
  description: z.string(),
  storage: z.string(),
  foundAt: z.iso.datetime(),
})
export type RoomLostItem = z.infer<typeof roomLostItemSchema>

export const lostItemRetentionSchema = z.object({
  days: z.number().int(),
  canChange: z.boolean(),
})
export type LostItemRetention = z.infer<typeof lostItemRetentionSchema>
export const setLostItemRetentionInputSchema = z.object({
  days: z
    .number()
    .int()
    .min(
      LOST_ITEM_RETENTION_MIN,
      `Use ${LOST_ITEM_RETENTION_MIN} to ${LOST_ITEM_RETENTION_MAX} days.`,
    )
    .max(
      LOST_ITEM_RETENTION_MAX,
      `Use ${LOST_ITEM_RETENTION_MIN} to ${LOST_ITEM_RETENTION_MAX} days.`,
    ),
})

export const lostItemPhotoLinkSchema = z.object({
  url: z.string(),
  contentType: z.string(),
  expiresInSeconds: z.number().int(),
})
