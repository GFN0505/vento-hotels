// The owner's daily report and leakage view (spec: docs/specs/stage-1-owner-report.md, design
// #20). Behind the front_desk feature; reading needs `leakage.view`. One hotel, one closed business
// date: the day close's figures, then the exceptions grouped by type. No input carries an
// organizationId.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { calendarDateSchema } from '../dates.ts'
import { idSchema } from '../ids.ts'
import { amountSchema, currencySchema } from '../money.ts'
import { EXCEPTION_TYPES } from '../owner-report.ts'
import { followUpSummarySchema } from './exceptions.ts'

export const ownerReportInputSchema = z.object({
  propertyId: idSchema,
  // A business date; omitted for the hotel's last closed one.
  date: calendarDateSchema.optional(),
})
export type OwnerReportInput = z.infer<typeof ownerReportInputSchema>

const line = z.object({ label: z.string(), amount: amountSchema })

export const ownerReportFiguresSchema = z.object({
  occupancyPercent: z.string(),
  occupied: z.number().int(),
  available: z.number().int(),
  adr: amountSchema,
  revpar: amountSchema,
  revenueNet: amountSchema,
  taxes: amountSchema,
  revenue: z.array(line),
  collected: z.array(line),
  collectedTotal: amountSchema,
  refunded: amountSchema,
  chargedToCompanies: amountSchema,
})
export type OwnerReportFigures = z.infer<typeof ownerReportFiguresSchema>

export const exceptionItemSchema = z.object({
  // The audit event, or the payment or statement line for an unmatched payment.
  id: idSchema,
  // What happened, e.g. "Room 204 · Minibar · posted by Chiamaka Eze".
  title: z.string(),
  // Who did it (null for system checks such as an unmatched payment).
  by: z.string().nullable(),
  approvedBy: z.string().nullable(),
  reason: z.string().nullable(),
  amount: amountSchema.nullable(),
  currency: currencySchema,
  // "short" shows a cash variance with a minus; null shows the amount as it is.
  sign: z.enum(['short', 'over']).nullable(),
  // When it was recorded (ISO); null for state-derived lines.
  at: z.string().nullable(),
  reservationId: idSchema.nullable(),
  // Unmatched payments and match lines open Cash › Matching; a re-made room (quick turn) opens the
  // housekeeping board; unexplained money out (Stage 5 brick 7) opens Matching › Money out.
  opens: z.enum(['reservation', 'matching', 'money_out', 'room']).nullable(),
})
export type ExceptionItem = z.infer<typeof exceptionItemSchema>

export const exceptionGroupSchema = z.object({
  type: z.enum(EXCEPTION_TYPES),
  label: z.string(),
  items: z.array(exceptionItemSchema),
})
export type ExceptionGroup = z.infer<typeof exceptionGroupSchema>

export const ownerReportSchema = z.object({
  hotel: z.object({
    id: idSchema,
    name: z.string(),
    entityName: z.string(),
    businessDate: calendarDateSchema,
    timeZone: z.string(),
  }),
  // The business date shown; null when the hotel has never closed a day.
  date: calendarDateSchema.nullable(),
  lastClosed: calendarDateSchema.nullable(),
  // closed: a day close exists; open: the business date or later; none: an earlier date with no
  // close (before go-live); never: no close at all yet.
  state: z.enum(['closed', 'open', 'none', 'never']),
  close: z.object({ closedAt: z.string(), closedByName: z.string() }).nullable(),
  figures: ownerReportFiguresSchema.nullable(),
  groups: z.array(exceptionGroupSchema),
  exceptions: z.number().int(),
  // Stage 2 brick 9: notes and Mark reviewed on the exceptions above, one per exception with any.
  followUps: z.array(followUpSummarySchema),
  // Stage 5 brick 1 (plan ⚑ 3): the owning company's own exceptions (manual journals, months
  // reopened) since the hotel's previous close, on one hotel's report of the company and only for a
  // reader who works at every hotel of it; null otherwise.
  company: z
    .object({ id: idSchema, name: z.string(), groups: z.array(exceptionGroupSchema) })
    .nullable(),
})
export type OwnerReport = z.infer<typeof ownerReportSchema>

export const ownerReportContract = {
  ownerReport: {
    get: oc.input(ownerReportInputSchema).output(ownerReportSchema),
  },
}
