// Analytics (spec: docs/specs/stage-6-analytics.md): the group's KPIs for one hotel or All hotels
// the member may see. Read only, behind the analytics feature, with `analytics.view`. Every period
// figure comes from closed days (night audit's day closes); on the books is a live read of
// confirmed and in-house stays. Amounts are naira strings, net of taxes and service charge. No input
// carries an organizationId.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { analyticsCompareSchema, analyticsPeriodSchema } from '../analytics.ts'
import { calendarDateSchema } from '../dates.ts'
import { idSchema } from '../ids.ts'
import { amountSchema } from '../money.ts'

export const ANALYTICS_ERROR_CODES = ['FEATURE_OFF', 'PROPERTY_NOT_FOUND'] as const

export const analyticsOverviewInputSchema = z.object({
  // Null: every hotel the member may see.
  propertyId: idSchema.nullable(),
  period: analyticsPeriodSchema.default('this_month'),
  // Year to date has no previous period: it is read against last year.
  compare: analyticsCompareSchema.default('previous_period'),
})
export type AnalyticsOverviewInput = z.input<typeof analyticsOverviewInputSchema>

// A figure and the same figure over the comparison dates. Null value: nothing to divide by (no
// rooms available in the period), shown "—". Null compared: no comparison, or no figures for it.
// Occupancy is a percent with one decimal ("78.4"); the rest are amounts.
export const analyticsFigureSchema = z.object({
  value: z.string().nullable(),
  compared: z.string().nullable(),
})
export type AnalyticsFigure = z.infer<typeof analyticsFigureSchema>

export const analyticsKpisSchema = z.object({
  occupancy: analyticsFigureSchema,
  adr: analyticsFigureSchema,
  revpar: analyticsFigureSchema,
  trevpar: analyticsFigureSchema,
  revenue: analyticsFigureSchema,
})
export type AnalyticsKpis = z.infer<typeof analyticsKpisSchema>

// One point per business date (Year to date: per week from Monday), the comparison aligned by its
// place in the period. Null: no close that day (a gap, not a zero) or no rooms available.
export const analyticsTrendPointSchema = z.object({
  date: calendarDateSchema,
  occupancy: z.string().nullable(),
  revpar: amountSchema.nullable(),
  comparedDate: calendarDateSchema.nullable(),
  comparedOccupancy: z.string().nullable(),
  comparedRevpar: amountSchema.nullable(),
})
export type AnalyticsTrendPoint = z.infer<typeof analyticsTrendPointSchema>

// Rooms, Food, Drinks, Laundry, Other, and Corrections when not ₦0.00: they add up to revenue.
// With past figures in the period or its comparison: Rooms, Food and drink, Other (like for like).
// Share: of revenue, one decimal (null when revenue is ₦0.00).
export const analyticsDepartmentSchema = z.object({
  key: z.string(),
  label: z.string(),
  amount: amountSchema,
  share: z.string().nullable(),
  compared: amountSchema.nullable(),
})
export type AnalyticsDepartment = z.infer<typeof analyticsDepartmentSchema>

// Room revenue by where the booking came from: the reservation source, OTAs by name; the top 8,
// then "Other channels". Adds up to room revenue.
export const analyticsChannelSchema = z.object({
  key: z.string(),
  label: z.string(),
  nights: z.number().int(),
  roomRevenue: amountSchema,
  adr: amountSchema.nullable(),
  share: z.string().nullable(),
  compared: amountSchema.nullable(),
})
export type AnalyticsChannel = z.infer<typeof analyticsChannelSchema>

// All hotels only: one row per hotel in view with a close, sorted by revenue.
export const analyticsHotelSchema = analyticsKpisSchema.extend({
  id: idSchema,
  name: z.string(),
  // Its own last closed date within the period.
  to: calendarDateSchema,
})
export type AnalyticsHotel = z.infer<typeof analyticsHotelSchema>

export const analyticsOverviewSchema = z.object({
  propertyId: idSchema.nullable(),
  // False before any hotel in view has closed a day: the page shows its empty state.
  hasFigures: z.boolean(),
  period: z.object({
    key: analyticsPeriodSchema,
    from: calendarDateSchema,
    to: calendarDateSchema,
    // "December so far, to 21 Dec"
    label: z.string(),
    // All hotels: hotels whose last close is before the period's end ("Kora Abuja to 19 Dec").
    hotelsBehind: z.array(z.object({ id: idSchema, name: z.string(), to: calendarDateSchema })),
  }),
  // The compare used (Year to date: always last year), its dates and words. Null with no comparison.
  compare: analyticsCompareSchema,
  comparison: z
    .object({
      from: calendarDateSchema,
      to: calendarDateSchema,
      // "1–21 Nov"
      label: z.string(),
      // What a change is "on": "Nov", "Dec 2025".
      short: z.string(),
      // False when no hotel in view has a closed day in those dates.
      hasFigures: z.boolean(),
    })
    .nullable(),
  kpis: analyticsKpisSchema,
  // Room revenue (the ADR's numerator), and room nights sold and available.
  rooms: z.object({
    occupied: z.number().int(),
    available: z.number().int(),
    roomRevenue: amountSchema,
  }),
  trend: z.object({
    unit: z.enum(['day', 'week']),
    points: z.array(analyticsTrendPointSchema),
  }),
  departments: z.array(analyticsDepartmentSchema),
  channels: z.array(analyticsChannelSchema),
  // Past figures (brick 1b) have no channels: "Channels from go-live, 1 Oct." when the period or
  // its comparison reaches before go-live. Null otherwise.
  channelsNote: z.string().nullable(),
  // Null for one hotel.
  hotels: z.array(analyticsHotelSchema).nullable(),
  // "Kora Lekki isn't live yet.", "No figures for 1–21 Nov".
  notes: z.array(z.string()),
})
export type AnalyticsOverview = z.infer<typeof analyticsOverviewSchema>

export const analyticsOnTheBooksInputSchema = z.object({ propertyId: idSchema.nullable() })
export type AnalyticsOnTheBooksInput = z.infer<typeof analyticsOnTheBooksInputSchema>

const booksFiguresSchema = z.object({
  // Room nights on the books, and rooms available over the window (active rooms × nights, less
  // out of order already scheduled).
  booked: z.number().int(),
  available: z.number().int(),
  occupancy: z.string().nullable(),
  // Net of taxes and service charge, as each night was priced at booking or last change.
  roomRevenue: amountSchema,
  adr: amountSchema.nullable(),
})

export const analyticsOnTheBooksSchema = z.object({
  propertyId: idSchema.nullable(),
  // Tonight: the business date (All hotels: the latest among them).
  from: calendarDateSchema,
  windows: z.array(
    booksFiguresSchema.extend({
      nights: z.union([z.literal(30), z.literal(90)]),
      // The same nights a year earlier as the books stood then; null until a year of closes exists.
      lastYear: booksFiguresSchema.nullable(),
    }),
  ),
  // The first night whose books were kept (the day after the first close that kept them); null
  // before any. Same time last year shows a year after it.
  keptFrom: calendarDateSchema.nullable(),
  // Next 90 nights.
  nightly: z.array(
    z.object({
      date: calendarDateSchema,
      booked: z.number().int(),
      available: z.number().int(),
      occupancy: z.string().nullable(),
      weekend: z.boolean(),
    }),
  ),
  // False when no hotel in view is live yet.
  hasHotels: z.boolean(),
})
export type AnalyticsOnTheBooks = z.infer<typeof analyticsOnTheBooksSchema>

export const analyticsContract = {
  analytics: {
    overview: oc.input(analyticsOverviewInputSchema).output(analyticsOverviewSchema),
    onTheBooks: oc.input(analyticsOnTheBooksInputSchema).output(analyticsOnTheBooksSchema),
  },
}
