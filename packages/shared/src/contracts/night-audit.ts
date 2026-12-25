// Night audit (spec: docs/specs/stage-1-night-audit.md, decision 0036). Behind the front_desk
// feature. Opening the page needs `night_audit.run` or `leakage.view` (read-only); running and
// resuming need `night_audit.run`; marking no-shows needs `reservation.manage`. Every procedure takes
// the hotel; no input carries an organizationId.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { calendarDateSchema } from '../dates.ts'
import { idSchema } from '../ids.ts'
import { pageQuerySchema, pageSchema } from '../pagination.ts'
import { changedReservationSchema, modifyInputSchema } from './changes.ts'

// `data.code` on errors from these procedures, so the web app can react.
export const NIGHT_AUDIT_ERROR_CODES = [
  'NIGHT_AUDIT_NOT_OPEN',
  'NIGHT_AUDIT_BLOCKED',
  'NIGHT_AUDIT_RUNNING',
  // The desk while a run posts; a stopped run; a Resume on an older version.
  'NIGHT_AUDIT_CLOSING',
  'NIGHT_AUDIT_STOPPED',
  'NIGHT_AUDIT_CHANGED',
  'NIGHT_AUDIT_ALREADY_CLOSED',
  'NIGHT_AUDIT_NOT_INTERRUPTED',
  'NIGHT_AUDIT_WRONG_DATE',
  'DAY_CLOSE_NOT_BALANCED',
  'IDEMPOTENCY_CONFLICT',
  'PROPERTY_NOT_FOUND',
  'PROPERTY_ARCHIVED',
  'FEATURE_OFF',
] as const
export type NightAuditErrorCode = (typeof NIGHT_AUDIT_ERROR_CODES)[number]

export const NIGHT_AUDIT_STATUSES = ['posting', 'interrupted', 'completed'] as const
export type NightAuditStatus = (typeof NIGHT_AUDIT_STATUSES)[number]

const amount = z.string()
const at = z.iso.datetime({ offset: true })

export const nightAuditRunSchema = z.object({
  id: idSchema,
  businessDate: calendarDateSchema,
  status: z.enum(NIGHT_AUDIT_STATUSES),
  step: z.enum(['posting', 'closing']),
  staysTotal: z.number().int(),
  staysDone: z.number().int(),
  nightsPosted: z.number().int(),
  grossPosted: amount,
  startedAt: at,
  startedByName: z.string(),
  deviceName: z.string().nullable(),
  errorCode: z.string().nullable(),
  completedAt: at.nullable(),
  dayCloseId: idSchema.nullable(),
  version: z.number().int(),
})
export type NightAuditRun = z.infer<typeof nightAuditRunSchema>

export const CHECK_KINDS = [
  'departures',
  'shifts',
  'taxes',
  'arrivals',
  'approvals',
  'paystack',
  'own_shift',
  'taxes_in_force',
  // Stage 2 brick 8 (⚑ 9): open room discrepancies hold Run until a GM resolves them on Leakage.
  'room_discrepancies',
  // Stage 3 brick 8: a POS bill still open or billed holds Run (no carry-over).
  'open_bills',
  // Stays checked in with Finish details later and still to finish: a note, never a block.
  'unfinished_registrations',
] as const
export type CheckKind = (typeof CHECK_KINDS)[number]

// rose = blocks, amber = a note, emerald = done. Never colour alone: each has its words.
export const auditCheckSchema = z.object({
  kind: z.enum(CHECK_KINDS),
  tone: z.enum(['block', 'note', 'done']),
  // Blocks step 1 (Checks) or step 2 (No-shows).
  step: z.union([z.literal(1), z.literal(2)]),
  title: z.string(),
  detail: z.string().nullable(),
})
export type AuditCheck = z.infer<typeof auditCheckSchema>

export const auditDepartureSchema = z.object({
  stayId: idSchema,
  reservationId: idSchema,
  reservationNumber: z.string(),
  roomNumber: z.string().nullable(),
  guestName: z.string(),
  departure: calendarDateSchema,
  balance: amount,
})

export const auditShiftSchema = z.object({
  shiftId: idSchema,
  number: z.number().int(),
  drawerName: z.string(),
  memberName: z.string(),
  openedAt: at,
  status: z.enum(['open', 'counted']),
  own: z.boolean(),
  version: z.number().int(),
})

export const auditArrivalSchema = z.object({
  stayId: idSchema,
  reservationId: idSchema,
  reservationNumber: z.string(),
  guestName: z.string(),
  // A group's room (brick 14): marked no-show on its own, with its stayId.
  group: z.string().nullable(),
  roomTypeName: z.string(),
  roomNumber: z.string().nullable(),
  arrival: calendarDateSchema,
  source: z.string(),
  guarantee: z.string(),
  depositHeld: amount,
  // "No-show penalty First night · ₦147,000.00 · paid from the deposit", or null (no penalty).
  penalty: z.object({ amount, label: z.string() }).nullable(),
  note: z.string().nullable(),
  // The reservation's version (sum of its stays'), for Mark no-show.
  version: z.number().int(),
})
export type AuditArrival = z.infer<typeof auditArrivalSchema>

export const auditPreviewSchema = z.object({
  stays: z.number().int(),
  nights: z.number().int(),
  roomNet: amount,
  mealNet: amount,
  taxes: z.array(z.object({ name: z.string(), ratePercent: z.string(), amount })),
  rounding: amount,
  gross: amount,
  toGuest: amount,
  toCompany: amount,
  companies: z.array(z.object({ accountName: z.string(), stays: z.number().int(), gross: amount })),
  // Pricing failed (e.g. taxes not set up): the card says so instead of showing ₦0.00.
  unpriced: z.boolean().optional(),
})
export type AuditPreview = z.infer<typeof auditPreviewSchema>

export const lastCloseSchema = z.object({
  id: idSchema,
  businessDate: calendarDateSchema,
  closedAt: at,
  closedByName: z.string(),
})

export const nightAuditStateSchema = z.object({
  hotel: z.object({
    id: idSchema,
    name: z.string(),
    timeZone: z.string(),
    businessDate: calendarDateSchema,
    calendarDate: calendarDateSchema,
    live: z.boolean(),
  }),
  firstAudit: z.boolean(),
  // When the audit for the business date opens (23:00 that day, hotel time); `open` says whether it
  // is open now, and `daysBehind` how far the date is behind the calendar.
  opensAt: at,
  open: z.boolean(),
  daysBehind: z.number().int(),
  canRun: z.boolean(),
  canMarkNoShows: z.boolean(),
  canCloseOther: z.boolean(),
  canCheckOut: z.boolean(),
  checks: z.array(auditCheckSchema),
  departures: z.array(auditDepartureSchema),
  shifts: z.array(auditShiftSchema),
  arrivals: z.array(auditArrivalSchema),
  preview: auditPreviewSchema,
  run: nightAuditRunSchema.nullable(),
  lastClose: lastCloseSchema.nullable(),
})
export type NightAuditState = z.infer<typeof nightAuditStateSchema>

// The frozen figures of a day close. Counts and amounts only. Version 1 until Stage 6 brick 1;
// version 2 adds the room revenue, the channels and on the books (spec: stage-6-analytics.md,
// "Behind the scenes"). Readers accept both; night audit writes 2 and a once script brings 1 to 2.
const roomsV1Schema = z.object({
  active: z.number().int(),
  outOfOrder: z.number().int(),
  available: z.number().int(),
  occupied: z.number().int(),
  guestsInHouse: z.number().int(),
  arrivals: z.number().int(),
  departures: z.number().int(),
  noShows: z.number().int(),
  cancellations: z.number().int(),
  occupancyPercent: z.string(),
  adr: amount,
  revpar: amount,
})

const dayCloseV1Schema = z.object({
  schemaVersion: z.literal(1),
  rooms: roomsV1Schema,
  posted: z.object({ stays: z.number().int(), nights: z.number().int(), gross: amount }),
  revenue: z.array(z.object({ department: z.string(), source: z.string(), net: amount })),
  revenueNet: amount,
  rounding: amount,
  corrections: amount,
  taxes: z.array(
    z.object({
      name: z.string(),
      kind: z.string(),
      ratePercent: z.string(),
      taxRateId: idSchema,
      base: amount,
      amount,
    }),
  ),
  payments: z.array(
    z.object({
      method: z.string(),
      direction: z.enum(['in', 'out']),
      count: z.number().int(),
      amountNgn: amount,
    }),
  ),
  foreignCash: z.array(z.object({ currency: z.string(), amount })),
  noShows: z.object({
    count: z.number().int(),
    charged: amount,
    waived: z.number().int(),
    numbers: z.array(z.string()),
  }),
  shifts: z.array(
    z.object({
      number: z.number().int(),
      drawerName: z.string(),
      cashierName: z.string(),
      difference: amount,
      closedByName: z.string().nullable(),
    }),
  ),
  cityLedger: z.object({ invoiced: amount, invoices: z.number().int(), received: amount }),
  depositsHeld: amount,
  balances: z.array(
    z.object({
      key: z.enum(['guest_folios', 'city_ledger']),
      label: z.string(),
      broughtForward: amount,
      movement: amount,
      carriedForward: amount,
    }),
  ),
  balanced: z.boolean(),
})

// The day's occupied nights and room revenue by the stay's reservation source, OTAs by name; sums
// to rooms.occupied and rooms.roomRevenue.
export const dayCloseChannelSchema = z.object({
  source: z.string(),
  channelName: z.string().nullable(),
  nights: z.number().int(),
  roomRevenue: amount,
})
export type DayCloseChannel = z.infer<typeof dayCloseChannelSchema>

// Confirmed and in-house room nights after the closed date, as booked at the close: kept so "same
// time last year" can be read a year later.
export const onTheBooksWindowSchema = z.object({
  nights: z.number().int(),
  available: z.number().int(),
  roomRevenue: amount,
})
export const dayCloseOnTheBooksSchema = z.object({
  next30: onTheBooksWindowSchema,
  next90: onTheBooksWindowSchema,
})
export type DayCloseOnTheBooks = z.infer<typeof dayCloseOnTheBooksSchema>

const dayCloseV2Schema = dayCloseV1Schema.extend({
  schemaVersion: z.literal(2),
  // Room-night charges by service date, net of taxes and service charge (the ADR's numerator).
  rooms: roomsV1Schema.extend({ roomRevenue: amount }),
  channels: z.array(dayCloseChannelSchema),
  // Null on a close brought from version 1 (the books then can't be rebuilt).
  onTheBooks: dayCloseOnTheBooksSchema.nullable(),
})

export const dayCloseFiguresSchema = z.discriminatedUnion('schemaVersion', [
  dayCloseV1Schema,
  dayCloseV2Schema,
])

export type DayCloseFigures = z.infer<typeof dayCloseFiguresSchema>
export type DayCloseFiguresV2 = z.infer<typeof dayCloseV2Schema>

export const dayCloseSchema = z.object({
  id: idSchema,
  propertyId: idSchema,
  hotelName: z.string(),
  businessDate: calendarDateSchema,
  entityName: z.string(),
  vatRegistered: z.boolean(),
  closedAt: at,
  closedByName: z.string(),
  firstClose: z.boolean(),
  figures: dayCloseFiguresSchema,
})
export type DayClose = z.infer<typeof dayCloseSchema>

export const dayCloseRowSchema = z.object({
  id: idSchema,
  businessDate: calendarDateSchema,
  closedAt: at,
  closedByName: z.string(),
  occupancyPercent: z.string(),
  revenueNet: amount,
})
export type DayCloseRow = z.infer<typeof dayCloseRowSchema>

export const dayClosePrintSchema = dayCloseSchema.extend({
  timeZone: z.string(),
  printedAt: at,
  printedBy: z.string(),
})
export type DayClosePrint = z.infer<typeof dayClosePrintSchema>

export const hotelAuditStateSchema = z.object({
  propertyId: idSchema,
  name: z.string(),
  timeZone: z.string(),
  businessDate: calendarDateSchema,
  run: nightAuditRunSchema.nullable(),
  lastClose: lastCloseSchema.nullable(),
})
export type HotelAuditState = z.infer<typeof hotelAuditStateSchema>

const hotel = { propertyId: idSchema }

export const startNightAuditSchema = z.object({
  idempotencyKey: z.uuidv7(),
  ...hotel,
  businessDate: calendarDateSchema,
})
export type StartNightAuditInput = z.input<typeof startNightAuditSchema>

export const resumeNightAuditSchema = z.object({
  runId: idSchema,
  version: z.number().int().min(1),
})

export const markNoShowsSchema = z.object({
  idempotencyKey: z.uuidv7(),
  ...hotel,
  // Each reservation with its version (the sum of its stays', as brick 6's Mark no-show takes).
  reservations: z
    .array(
      z.object({
        reservationId: idSchema,
        version: z.number().int().min(1),
        // A group's room on its own (brick 14): the rest of the group isn't touched.
        stayId: idSchema.optional(),
      }),
    )
    .min(1)
    .max(200),
})
export type MarkNoShowsInput = z.input<typeof markNoShowsSchema>

export const markNoShowsResultSchema = z.object({
  results: z.array(
    z.object({
      reservationId: idSchema,
      reservationNumber: z.string(),
      marked: z.boolean(),
      message: z.string().nullable(),
    }),
  ),
})
export type MarkNoShowsResult = z.infer<typeof markNoShowsResultSchema>

export const nightAuditContract = {
  nightAudit: {
    state: oc.input(z.object(hotel)).output(nightAuditStateSchema),
    groupState: oc.input(z.object({})).output(z.object({ hotels: z.array(hotelAuditStateSchema) })),
    start: oc.input(startNightAuditSchema).output(nightAuditRunSchema),
    resume: oc.input(resumeNightAuditSchema).output(nightAuditRunSchema),
    markNoShows: oc.input(markNoShowsSchema).output(markNoShowsResultSchema),
    // Brick 13b: Extend 1 night of a departure still in the room, from the audit's checks. Brick 6's
    // modify, but never refused for cover (the night is being slept): reported as Not covered. Needs
    // night_audit.run and the audit open (from 23:00).
    extend: oc.input(modifyInputSchema).output(changedReservationSchema),
    closes: {
      list: oc.input(pageQuerySchema.extend(hotel)).output(pageSchema(dayCloseRowSchema)),
      get: oc.input(z.object({ id: idSchema })).output(dayCloseSchema),
      print: oc.input(z.object({ id: idSchema })).output(dayClosePrintSchema),
    },
  },
}
