// The follow-up on any exception in the owner's report (spec: docs/specs/stage-2-quick-turns.md,
// "Notes and Mark reviewed"): notes (one may ask the hotel's GM), Mark reviewed and Reopen, keyed by
// the exception's stable id (its audit event, or an unmatched payment's own id) on one hotel's
// business date. Reading needs `leakage.view`; writing needs `exception.review`. Online only; each
// write is idempotent on the device's key. Also the group's quick-turn threshold (⚑ 11).
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { calendarDateSchema } from '../dates.ts'
import {
  EXCEPTION_NOTE_MAX,
  EXCEPTION_NOTE_MIN,
  QUICK_TURN_HOURS_MAX,
  QUICK_TURN_HOURS_MIN,
} from '../exceptions.ts'
import { idSchema } from '../ids.ts'

const exceptionRef = {
  propertyId: idSchema,
  // The report's business date the exception is listed on.
  date: calendarDateSchema,
  exceptionId: idSchema,
}

export const followUpInputSchema = z.object(exceptionRef)
export type FollowUpInput = z.infer<typeof followUpInputSchema>

export const addExceptionNoteInputSchema = z.object({
  ...exceptionRef,
  idempotencyKey: z.uuidv7(),
  text: z
    .string()
    .trim()
    .min(EXCEPTION_NOTE_MIN, 'Write a few words.')
    .max(EXCEPTION_NOTE_MAX, `Use ${EXCEPTION_NOTE_MAX} characters or fewer.`),
  // Ask the hotel's GM: the note goes to them (a bell alert once notifications land).
  ask: z.boolean().default(false),
})
export type AddExceptionNoteInput = z.input<typeof addExceptionNoteInputSchema>

export const reviewExceptionInputSchema = z.object({
  ...exceptionRef,
  idempotencyKey: z.uuidv7(),
})
export type ReviewExceptionInput = z.infer<typeof reviewExceptionInputSchema>

export const exceptionNoteSchema = z.object({
  id: idSchema,
  text: z.string(),
  byName: z.string(),
  // The GM it was sent to, when asked.
  toName: z.string().nullable(),
  at: z.string(),
})
export type ExceptionNote = z.infer<typeof exceptionNoteSchema>

export const followUpSchema = z.object({
  exceptionId: idSchema,
  notes: z.array(exceptionNoteSchema),
  reviewed: z.object({ byName: z.string(), at: z.string() }).nullable(),
  // The hotel's GM, whom Ask sends to; null when the hotel has none or the reader is the GM.
  gm: z.object({ name: z.string() }).nullable(),
  canReview: z.boolean(),
})
export type FollowUp = z.infer<typeof followUpSchema>

// One line per exception that has a follow-up, for the report's rows ("Asked Tunde · 07:01").
export const followUpSummarySchema = z.object({
  exceptionId: idSchema,
  state: z.enum(['noted', 'asked', 'reviewed']),
  name: z.string(),
  at: z.string(),
  notes: z.number().int(),
})
export type FollowUpSummary = z.infer<typeof followUpSummarySchema>

export const groupSettingsSchema = z.object({
  quickTurnHours: z.number().int(),
  canManage: z.boolean(),
})
export type GroupSettings = z.infer<typeof groupSettingsSchema>

export const setGroupSettingsInputSchema = z.object({
  quickTurnHours: z
    .number()
    .int('Use whole hours.')
    .min(QUICK_TURN_HOURS_MIN, `Use ${QUICK_TURN_HOURS_MIN} to ${QUICK_TURN_HOURS_MAX} hours.`)
    .max(QUICK_TURN_HOURS_MAX, `Use ${QUICK_TURN_HOURS_MIN} to ${QUICK_TURN_HOURS_MAX} hours.`),
})
export type SetGroupSettingsInput = z.infer<typeof setGroupSettingsInputSchema>

export const exceptionsContract = {
  exceptions: {
    followUp: oc.input(followUpInputSchema).output(followUpSchema),
    addNote: oc.input(addExceptionNoteInputSchema).output(followUpSchema),
    markReviewed: oc.input(reviewExceptionInputSchema).output(followUpSchema),
    reopen: oc.input(reviewExceptionInputSchema).output(followUpSchema),
  },
  groupSettings: {
    get: oc.output(groupSettingsSchema),
    set: oc.input(setGroupSettingsInputSchema).output(groupSettingsSchema),
  },
}
