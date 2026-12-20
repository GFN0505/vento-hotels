// Home's figures, one read-only summary per role (spec: docs/specs/stage-1-home-figures.md):
// front desk's day at one hotel, the GM's hotel today, and the owner's exceptions strip across the
// hotels they can see. Counts and totals only (never guest names), so Home can keep the last copy on
// the device. No input carries an organizationId.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { calendarDateSchema } from '../dates.ts'
import { idSchema } from '../ids.ts'
import { amountSchema } from '../money.ts'
import { EXCEPTION_TYPES } from '../owner-report.ts'
import {
  blacklistedBookingsSchema,
  daySchema,
  exceptionsCountSchema,
  nightAuditSchema,
  overbookedSchema,
} from './home-parts.ts'
import { homeWorkInputSchema, homeWorkSchema } from './home-work.ts'

const hotelSchema = z.object({
  id: idSchema,
  name: z.string(),
  businessDate: calendarDateSchema,
  timeZone: z.string(),
})

export const homeDeskSchema = daySchema.extend({
  hotel: hotelSchema,
  // When the figures were read (ISO): Home's "as of" when it shows a saved copy.
  asOf: z.iso.datetime(),
  // Null for people who don't run a cashier shift.
  shift: z
    .discriminatedUnion('state', [
      z.object({ state: z.literal('none') }),
      z.object({
        state: z.literal('open'),
        number: z.number().int(),
        drawerName: z.string(),
      }),
      // Open at another hotel: it must be closed there first.
      z.object({ state: z.literal('elsewhere'), number: z.number().int(), hotelName: z.string() }),
    ])
    .nullable(),
  overbooked: overbookedSchema,
  blacklistedBookings: blacklistedBookingsSchema,
})
export type HomeDesk = z.infer<typeof homeDeskSchema>

// One exception type on a closed day: how many and the naira total (cash shortages count
// negative). Null total when none of them carries a naira amount.
export const homeExceptionTypeSchema = z.object({
  type: z.enum(EXCEPTION_TYPES),
  label: z.string(),
  count: z.number().int(),
  total: amountSchema.nullable(),
})
export type HomeExceptionType = z.infer<typeof homeExceptionTypeSchema>

export const homeHotelSchema = daySchema.extend({
  hotel: hotelSchema,
  asOf: z.iso.datetime(),
  // Null for people who can't read the night audit.
  nightAudit: nightAuditSchema,
  // Approvals waiting on this person at the hotel.
  approvals: z.number().int(),
  // Null for people without View leakage. `date` is null before the first close.
  exceptions: exceptionsCountSchema,
  // Stage 2 brick 13: open room discrepancies (null without reading them on Leakage) and urgent work
  // orders not resolved (null without work_order.manage), both behind the housekeeping switch.
  discrepanciesOpen: z.number().int().nullable(),
  urgentWorkOrders: z.number().int().nullable(),
  overbooked: overbookedSchema,
  blacklistedBookings: blacklistedBookingsSchema,
})
export type HomeHotel = z.infer<typeof homeHotelSchema>

// Stage 5 role homes: each hotel's day, not its money (Finance and Analytics keep ADR, RevPAR and
// revenue). Arrivals and departures as progress, in house tonight, rooms out of order today and the
// last closed business date.
export const homeHotelDaySchema = daySchema
  .pick({ arrivals: true, departures: true, inHouse: true })
  .extend({
    hotel: hotelSchema,
    outOfOrder: z.number().int(),
    lastClosed: calendarDateSchema.nullable(),
  })
export type HomeHotelDay = z.infer<typeof homeHotelDaySchema>

export const homeGroupSchema = z.object({
  asOf: z.iso.datetime(),
  days: z.array(homeHotelDaySchema),
  // Approvals waiting on this person across the hotels.
  approvals: z.number().int(),
  // Hotels read (live ones in the person's access) and those that have closed a day.
  hotels: z.number().int(),
  closed: z.number().int(),
  // The last closed business date when every closed hotel shares it, else null ("each hotel's
  // last closed day").
  date: calendarDateSchema.nullable(),
  count: z.number().int(),
  types: z.array(homeExceptionTypeSchema),
})
export type HomeGroup = z.infer<typeof homeGroupSchema>

const hotelInput = z.object({ propertyId: idSchema })

export const homeContract = {
  home: {
    desk: oc.input(hotelInput).output(homeDeskSchema),
    hotel: oc.input(hotelInput).output(homeHotelSchema),
    group: oc.output(homeGroupSchema),
    work: oc.input(homeWorkInputSchema).output(homeWorkSchema),
  },
}
