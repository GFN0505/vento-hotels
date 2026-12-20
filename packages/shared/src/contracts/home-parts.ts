// Shapes Home's reads share (home.ts and home-work.ts): a hotel's day as the front desk counts it,
// its night audit and exceptions, and the bookings a person must act on.
import { z } from 'zod'
import { calendarDateSchema } from '../dates.ts'
import { idSchema } from '../ids.ts'

// Arrivals and departures as progress through the business date.
export const daySchema = z.object({
  arrivals: z.object({
    total: z.number().int(),
    checkedIn: z.number().int(),
    toCome: z.number().int(),
  }),
  departures: z.object({
    total: z.number().int(),
    checkedOut: z.number().int(),
    due: z.number().int(),
  }),
  inHouse: z.object({ rooms: z.number().int(), guests: z.number().int() }),
  // Tonight as the room-type inventory counts it: rooms sold, rooms that can be sold (active, not
  // out of order) and rooms left (never below 0; the overbooking allowance isn't counted).
  tonight: z.object({
    sold: z.number().int(),
    sellable: z.number().int(),
    left: z.number().int(),
  }),
})

// Stage 4 brick 5: OTA bookings the hotel had no room for, still to relocate or walk (null without
// reservation read).
export const overbookedSchema = z
  .array(z.object({ reservationId: idSchema, number: z.string() }))
  .nullable()

// Stage 4 brick 9: site, OTA and chat bookings of a blacklisted guest, still to come (null without
// reservation read).
export const blacklistedBookingsSchema = z
  .array(
    z.object({
      reservationId: idSchema,
      number: z.string(),
      guestName: z.string(),
      arrival: calendarDateSchema,
      departure: calendarDateSchema,
      reason: z.string(),
    }),
  )
  .nullable()

export const nightAuditSchema = z
  .object({
    // The business date last closed and who closed it; null before the first audit.
    lastClose: z
      .object({
        businessDate: calendarDateSchema,
        closedAt: z.iso.datetime(),
        closedByName: z.string(),
      })
      .nullable(),
    // A run for the current business date is posting now.
    running: z.boolean(),
  })
  .nullable()

export const exceptionsCountSchema = z
  .object({
    date: calendarDateSchema.nullable(),
    count: z.number().int(),
  })
  .nullable()
