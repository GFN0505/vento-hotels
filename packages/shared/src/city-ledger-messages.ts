// Statements and reminders (spec: docs/specs/stage-5-statements-reminders.md): the fixed schedule,
// the words of the log and the subjects, pure so the API, the web app and tests share them. Days are
// calendar dates in the company's hotels' time zone, not the business date: these are letters, not
// postings. A step missed because the job didn't run is sent up to 3 days late, then skipped.
import { z } from 'zod'
import { addDays, type CalendarDate } from './dates.ts'
import { idSchema } from './ids.ts'
import { pageQuerySchema } from './pagination.ts'

export const CITY_LEDGER_MESSAGE_KINDS = [
  'statement',
  'before_due',
  'due',
  'past_7',
  'past_30',
] as const
export const cityLedgerMessageKindSchema = z.enum(CITY_LEDGER_MESSAGE_KINDS)
export type CityLedgerMessageKind = z.infer<typeof cityLedgerMessageKindSchema>
export type ReminderKind = Exclude<CityLedgerMessageKind, 'statement'>

export const CITY_LEDGER_MESSAGE_STATUSES = ['queued', 'sent', 'delivered', 'failed'] as const
export const cityLedgerMessageStatusSchema = z.enum(CITY_LEDGER_MESSAGE_STATUSES)
export type CityLedgerMessageStatus = z.infer<typeof cityLedgerMessageStatusSchema>

export const REMINDER_RULES = {
  // A step (or the 1st's statement) is still sent this many days late, then skipped.
  catchUpDays: 3,
  // Send now is refused this soon after the last one for the same account and company.
  sendNowWaitMinutes: 5,
  // The daily job, in the hotels' time zone.
  sendAt: '08:00',
} as const

// Days from the due date: 3 before, on the day, 7 and 30 after.
export const REMINDER_STEPS: readonly { kind: ReminderKind; days: number }[] = [
  { kind: 'before_due', days: -3 },
  { kind: 'due', days: 0 },
  { kind: 'past_7', days: 7 },
  { kind: 'past_30', days: 30 },
]

// The step to send today for an invoice due on `dueDate`: the latest one whose day is today or up
// to 3 days ago. An earlier step still in its window is skipped (a late "3 days before" on the due
// date would only repeat the "due today" letter).
export function reminderStepOn(dueDate: CalendarDate, today: CalendarDate): ReminderKind | null {
  let found: ReminderKind | null = null
  for (const step of REMINDER_STEPS) {
    const day = addDays(dueDate, step.days)
    if (day <= today && today <= addDays(day, REMINDER_RULES.catchUpDays)) found = step.kind
  }
  return found
}

// The 1st's statement: the previous calendar month, sent from the 1st up to the 4th.
export function statementPeriodOn(
  today: CalendarDate,
): { from: CalendarDate; to: CalendarDate } | null {
  if (Number(today.slice(8, 10)) > 1 + REMINDER_RULES.catchUpDays) return null
  const firstOfThisMonth = `${today.slice(0, 7)}-01`
  const to = addDays(firstOfThisMonth, -1)
  return { from: `${to.slice(0, 7)}-01`, to }
}

// Send now's period: the 1st of the previous month to today.
export function sendNowPeriod(today: CalendarDate): { from: CalendarDate; to: CalendarDate } {
  const lastOfPrevious = addDays(`${today.slice(0, 7)}-01`, -1)
  return { from: `${lastOfPrevious.slice(0, 7)}-01`, to: today }
}

// --- Words ----------------------------------------------------------------------------------------

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
const SHORT = MONTHS.map((m) => m.slice(0, 3))

const parts = (date: CalendarDate) => date.split('-').map(Number) as [number, number, number]
// "18 December"
export const dayAndMonth = (date: CalendarDate) => {
  const [, m, d] = parts(date)
  return `${d} ${MONTHS[m - 1]}`
}
const short = (date: CalendarDate, withYear: boolean) => {
  const [y, m, d] = parts(date)
  return withYear ? `${d} ${SHORT[m - 1]} ${y}` : `${d} ${SHORT[m - 1]}`
}

const lastDayOf = (date: CalendarDate) =>
  addDays(`${addDays(`${date.slice(0, 7)}-28`, 4).slice(0, 7)}-01`, -1)

// "December 2026" for a whole calendar month, otherwise "1 Nov – 14 Dec 2026".
export function statementPeriodWords(from: CalendarDate, to: CalendarDate): string {
  if (from.slice(8) === '01' && from.slice(0, 7) === to.slice(0, 7) && to === lastDayOf(to)) {
    const [y, m] = parts(from)
    return `${MONTHS[m - 1]} ${y}`
  }
  return `${short(from, from.slice(0, 4) !== to.slice(0, 4))} – ${short(to, true)}`
}

export const REMINDER_KIND_WORDS: Record<ReminderKind, string> = {
  before_due: '3 days before due',
  due: 'On the due date',
  past_7: '7 days past due',
  past_30: '30 days past due',
}

// The log's "what": "Statement · December 2026", "Reminder · KHL-000120 · 3 days before due".
export function messageTitle(row: {
  kind: CityLedgerMessageKind
  invoiceNumber: string | null
  periodFrom: CalendarDate | null
  periodTo: CalendarDate | null
}): string {
  if (row.kind === 'statement') {
    return row.periodFrom && row.periodTo
      ? `Statement · ${statementPeriodWords(row.periodFrom, row.periodTo)}`
      : 'Statement'
  }
  return `Reminder · ${row.invoiceNumber ?? 'Invoice'} · ${REMINDER_KIND_WORDS[row.kind]}`
}

export function messageSubject(
  input:
    | { kind: 'statement'; companyName: string; from: CalendarDate; to: CalendarDate }
    | { kind: ReminderKind; invoiceNumber: string; dueDate: CalendarDate },
): string {
  if (input.kind === 'statement') {
    return `Statement from ${input.companyName} · ${statementPeriodWords(input.from, input.to)}`
  }
  if (input.kind === 'before_due') {
    return `${input.invoiceNumber} is due on ${dayAndMonth(input.dueDate)}`
  }
  if (input.kind === 'due') return `${input.invoiceNumber} is due today`
  return `${input.invoiceNumber} is overdue`
}

export const MESSAGE_STATUS_WORDS: Record<CityLedgerMessageStatus, string> = {
  queued: 'Queued',
  sent: 'Sent',
  delivered: 'Delivered',
  failed: 'Failed',
}

export const NO_BILLING_EMAIL = 'Add a billing email to send statements and reminders'
export const REMINDERS_HINT =
  'Statements on the 1st and reminders 3 days before an invoice is due, on the day, and 7 and 30 days after.'

// --- Contracts ------------------------------------------------------------------------------------

export const cityLedgerMessageRowSchema = z.object({
  id: idSchema,
  kind: cityLedgerMessageKindSchema,
  // "Statement · December 2026", "Reminder · KHL-000120 · 3 days before due"
  title: z.string(),
  entityName: z.string(),
  // The address it went to, kept when the billing email changes.
  to: z.string(),
  // null: Automatic.
  sentBy: z.string().nullable(),
  status: cityLedgerMessageStatusSchema,
  // Resend's reason when it failed.
  reason: z.string().nullable(),
  queuedAt: z.iso.datetime(),
  sentAt: z.iso.datetime().nullable(),
  deliveredAt: z.iso.datetime().nullable(),
  failedAt: z.iso.datetime().nullable(),
})
export type CityLedgerMessageRow = z.infer<typeof cityLedgerMessageRowSchema>

export const listCityLedgerMessagesSchema = pageQuerySchema.extend({
  accountId: idSchema,
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
})
export type ListCityLedgerMessagesInput = z.input<typeof listCityLedgerMessagesSchema>

export const setAccountRemindersSchema = z.object({ accountId: idSchema, on: z.boolean() })
export const setCompanyRemindersSchema = z.object({ entityId: idSchema, on: z.boolean() })
export const sendStatementNowSchema = z.object({ accountId: idSchema, entityId: idSchema })
export type SendStatementNowInput = z.input<typeof sendStatementNowSchema>

export const sentStatementSchema = z.object({ id: idSchema, to: z.string() })
