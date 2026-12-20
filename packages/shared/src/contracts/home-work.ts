// Every role's Home, beyond the front desk's day (spec: docs/specs/stage-5-role-homes-polish.md):
// one read-only summary, `home.work`, asked for the parts a role's Home shows. Counts, progress and
// today's work only, never money totals or room performance (those stay in Finance and Analytics),
// never guest names. Each part is null when its module is switched off for the group or the person
// can't open the list behind it, so a tile is dropped rather than the page erroring. A null
// `propertyId` is All hotels: the person's hotels, added up. No input carries an organizationId.
import { z } from 'zod'
import { calendarDateSchema } from '../dates.ts'
import { idSchema } from '../ids.ts'
import {
  blacklistedBookingsSchema,
  daySchema,
  exceptionsCountSchema,
  nightAuditSchema,
  overbookedSchema,
} from './home-parts.ts'

export const HOME_PARTS = [
  'desk',
  'hotel',
  'pos',
  'myTables',
  'cashier',
  'stores',
  'finance',
  'people',
  'bookings',
  'setup',
] as const
export type HomePart = (typeof HOME_PARTS)[number]

export const homeWorkInputSchema = z.object({
  propertyId: idSchema.nullable(),
  parts: z.array(z.enum(HOME_PARTS)).min(1).max(HOME_PARTS.length),
})
export type HomeWorkInput = z.infer<typeof homeWorkInputSchema>

const count = z.number().int().min(0)
const at = z.iso.datetime()

// Today's arrivals and departures as the front desk lists see them (every stay, never a page), and
// rooms left tonight as the room-type inventory counts them.
export const homeDeskWorkSchema = daySchema.extend({
  // Arrivals to come whose room is clean or inspected.
  roomsReady: count,
  unassigned: count,
  notReady: count,
  // Checked in today without the lead guest's ID photo.
  idToCapture: count,
  // Arrivals to come not covered yet (deposit or payment not received).
  notCovered: count,
  departuresWithBalance: count,
  pastCheckOut: count,
  outOfOrder: count,
})

// What one hotel holds open for the people who run it: the last night audit, yesterday's
// exceptions, room discrepancies, urgent work orders, and bookings to act on (an OTA sold a room the
// hotel doesn't have; a blacklisted guest booked). Each null without the read behind it.
export const homeHotelWatchSchema = z.object({
  nightAudit: nightAuditSchema,
  exceptions: exceptionsCountSchema,
  discrepanciesOpen: count.nullable(),
  urgentWorkOrders: count.nullable(),
  overbooked: overbookedSchema,
  blacklistedBookings: blacklistedBookingsSchema,
})

// Restaurant and bar today (the F&B manager's and GM's view).
export const homePosWorkSchema = z.object({
  openBills: count,
  // Billed, waiting to be paid or posted to a room.
  billed: count,
  covers: count,
  // Open after their outlet's closing time.
  pastClosing: count,
  ticketsAtPass: count,
  oldestTicketAt: at.nullable(),
  // Menu items switched off (86'd).
  unavailable: count,
  // Voids and comps today: only for people who read leakage or approve voids (0 and [] otherwise).
  voids: count,
  comps: count,
  // Who voided or comped today, most first (names are staff, never guests).
  voidsBy: z.array(z.object({ name: z.string(), voids: count, comps: count })),
  outlets: z.array(z.object({ id: idSchema, name: z.string(), open: count, covers: count })),
})

// A waiter's own open checks.
export const homeMyTablesSchema = z.object({
  open: count,
  billed: count,
  ticketsWaiting: count,
  over90: count,
  checks: z.array(
    z.object({
      id: idSchema,
      number: z.number().int(),
      place: z.string(),
      outletId: idSchema,
      covers: count,
      status: z.enum(['open', 'billed']),
      openedAt: at,
      ticketsWaiting: count,
    }),
  ),
})

// The cashier's shift: never the expected drawer total (the count is blind).
export const homeCashierSchema = z.object({
  shift: z.discriminatedUnion('state', [
    z.object({ state: z.literal('none') }),
    z.object({
      state: z.literal('open'),
      number: z.number().int(),
      drawerName: z.string(),
      openedAt: at,
    }),
    z.object({ state: z.literal('elsewhere'), number: z.number().int(), hotelName: z.string() }),
  ]),
  // Restaurant bills still open or billed at the hotel (null without the POS).
  billsToSettle: count.nullable(),
  // Payments taken on the open shift, by method, by count only.
  payments: z.array(z.object({ method: z.string(), count })),
})

export const homeStoresWorkSchema = z.object({
  // Null without access to requisitions.
  requisitions: z
    .object({
      toIssue: count,
      // Approved for an earlier day and still not issued.
      toIssueLate: count,
      toApprove: count,
      // Waiting (to approve or issue) for the kitchen or the bar.
      kitchenAndBar: count,
    })
    .nullable(),
  // Purchase orders sent and not fully received; null without access to them.
  deliveries: z.object({ due: count, late: count, short: count }).nullable(),
  belowReorder: count.nullable(),
  countsWaiting: count.nullable(),
})

export const homeFinanceWorkSchema = z.object({
  audits: z.array(
    z.object({
      hotelId: idSchema,
      name: z.string(),
      businessDate: calendarDateSchema,
      lastClosed: calendarDateSchema.nullable(),
      // Yesterday (the business date before today's) is closed.
      closed: z.boolean(),
    }),
  ),
  paymentsNotMatched: count.nullable(),
  oldestPaymentDays: z.number().int().nullable(),
  overFlag: count.nullable(),
  unbalancedShifts: count.nullable(),
  billsToApprove: count.nullable(),
  billsOverdue: count.nullable(),
  billsDueThisWeek: count.nullable(),
})

export const homePeopleWorkSchema = z.object({
  staff: count,
  // Staff whose bank account, or pension number where they're on pension, is missing.
  missingDetails: count.nullable(),
  // Null with Rosters & attendance switched off, or without access to it.
  attendance: z
    .object({ rostered: count, onDuty: count, late: count, absent: count, onLeave: count })
    .nullable(),
  leaveWaiting: count.nullable(),
  payroll: z
    .array(
      z.object({
        entityName: z.string(),
        month: z.string(),
        periodEnd: calendarDateSchema,
        daysLeft: z.number().int(),
        status: z.enum(['draft', 'reviewed', 'approved', 'paid']).nullable(),
      }),
    )
    .nullable(),
})

export const homeBookingsWorkSchema = z.object({
  madeToday: count,
  cancelledToday: count,
  arrivalsToday: count,
  inHouseTonight: count,
  roomsLeft: z.array(z.object({ name: z.string(), left: count, sellable: count })),
  pushesFailed: count.nullable(),
  otaWaiting: count.nullable(),
})

export const homeSetupWorkSchema = z.object({
  // Invites not accepted yet, at the hotels in view (whole-group invites included).
  invitesPending: count,
  // Shared devices not seen for a day.
  devicesQuiet: count,
  // Live hotels in view without a shared device.
  hotelsWithoutDevices: z.array(z.object({ id: idSchema, name: z.string() })),
  hotelsNotLive: count,
  modulesOff: count,
  // People in the group (1: just the owner so far).
  members: count,
})

export const homeWorkSchema = z.object({
  asOf: at,
  hotels: z.array(
    z.object({
      id: idSchema,
      name: z.string(),
      businessDate: calendarDateSchema,
      timeZone: z.string(),
    }),
  ),
  approvals: count,
  desk: homeDeskWorkSchema.nullable(),
  hotel: homeHotelWatchSchema.nullable(),
  pos: homePosWorkSchema.nullable(),
  myTables: homeMyTablesSchema.nullable(),
  cashier: homeCashierSchema.nullable(),
  stores: homeStoresWorkSchema.nullable(),
  finance: homeFinanceWorkSchema.nullable(),
  people: homePeopleWorkSchema.nullable(),
  bookings: homeBookingsWorkSchema.nullable(),
  setup: homeSetupWorkSchema.nullable(),
})
export type HomeWork = z.infer<typeof homeWorkSchema>
