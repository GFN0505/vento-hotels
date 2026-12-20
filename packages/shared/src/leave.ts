// Leave (spec: docs/specs/stage-5-leave.md, plan row 16 and ⚑ 11), behind Rosters & attendance.
// Each company keeps how many days of each paid leave type an employee gets a year, never below the
// statutory minimums (a dated pay rule, To verify). Leave is entered for the employee by their head
// of department or HR (staff never enter their own) and approved by HR or the GM, never by whoever
// entered it. A leave's days are every calendar day from its first to its last, both included:
// hotels work all week, so a day off inside the range counts too. The API checks every rule again;
// these drive the forms, the words and the sums both sides share.
import { z } from 'zod'
import { addDays, type CalendarDate, calendarDateSchema, nightsBetween } from './dates.ts'
import { idSchema } from './ids.ts'
import { pageQuerySchema, pageSchema } from './pagination.ts'
import { formatRateDate } from './rates.ts'

export const LEAVE_TYPES = [
  'annual',
  'sick',
  'maternity',
  'paternity',
  'compassionate',
  'unpaid',
] as const
export type LeaveType = (typeof LEAVE_TYPES)[number]
export const leaveTypeSchema = z.enum(LEAVE_TYPES)
// The types with a yearly entitlement: unpaid leave has none, and is taken off pay instead.
export const PAID_LEAVE_TYPES = LEAVE_TYPES.filter(
  (t): t is Exclude<LeaveType, 'unpaid'> => t !== 'unpaid',
)
export type PaidLeaveType = (typeof PAID_LEAVE_TYPES)[number]

export const LEAVE_TYPE_LABELS: Record<LeaveType, string> = {
  annual: 'Annual leave',
  sick: 'Sick leave',
  maternity: 'Maternity leave',
  paternity: 'Paternity leave',
  compassionate: 'Compassionate leave',
  unpaid: 'Unpaid leave',
}

export const LEAVE_STATUSES = ['pending', 'approved', 'declined', 'cancelled'] as const
export type LeaveStatus = (typeof LEAVE_STATUSES)[number]
export const LEAVE_STATUS_LABELS: Record<LeaveStatus, string> = {
  pending: 'Waiting for approval',
  approved: 'Approved',
  declined: 'Declined',
  cancelled: 'Cancelled',
}

// One request covers at most half a year, and stays inside one calendar (leave) year.
export const LEAVE_MAX_DAYS = 183
export const LEAVE_REASON_MIN = 3

export const leaveDays = (firstDay: CalendarDate, lastDay: CalendarDate) =>
  nightsBetween(firstDay, lastDay) + 1

export function leaveDates(firstDay: CalendarDate, lastDay: CalendarDate): CalendarDate[] {
  const out: CalendarDate[] = []
  for (let d = firstDay; d <= lastDay; d = addDays(d, 1)) out.push(d)
  return out
}

// "3 days", "1 day"
export const dayWords = (days: number) => `${days} ${days === 1 ? 'day' : 'days'}`

// "24–26 Nov 2026 · 3 days", "24 Nov 2026 · 1 day"
export function leaveSpanWords(firstDay: CalendarDate, lastDay: CalendarDate): string {
  const days = dayWords(leaveDays(firstDay, lastDay))
  if (firstDay === lastDay) return `${formatRateDate(firstDay, true)} · ${days}`
  const from =
    firstDay.slice(0, 7) === lastDay.slice(0, 7)
      ? String(Number(firstDay.slice(8)))
      : formatRateDate(firstDay, false)
  return `${from}–${formatRateDate(lastDay, true)} · ${days}`
}

// The run's line for unpaid leave (brick 16): the days' pay taken off gross.
export const unpaidLeaveWords = (days: number) => `Unpaid leave · ${dayWords(days)}`

// Vento's company defaults until HR saves its own (days a year). Never below the minimums in force.
export const DEFAULT_LEAVE_DAYS: Record<PaidLeaveType, number> = {
  annual: 15,
  sick: 12,
  maternity: 84,
  paternity: 10,
  compassionate: 5,
}

const reason = z
  .string()
  .trim()
  .min(LEAVE_REASON_MIN, 'Say why, in a few words.')
  .max(200, 'Keep the reason under 200 characters.')

// --- Requests ---------------------------------------------------------------------------------------

export const LEAVE_SHOW = ['pending', 'approved', 'declined', 'cancelled'] as const
export type LeaveShow = (typeof LEAVE_SHOW)[number]

export const leaveListInputSchema = pageQuerySchema.extend({
  propertyId: idSchema,
  show: z.enum(LEAVE_SHOW).optional(),
})
export type LeaveListInput = z.input<typeof leaveListInputSchema>

export const leaveRequestSchema = z.object({
  id: idSchema,
  version: z.number().int(),
  employeeId: idSchema,
  fullName: z.string(),
  staffNumber: z.string(),
  jobTitle: z.string(),
  type: leaveTypeSchema,
  firstDay: calendarDateSchema,
  lastDay: calendarDateSchema,
  days: z.number().int(),
  note: z.string().nullable(),
  status: z.enum(LEAVE_STATUSES),
  enteredByName: z.string(),
  enteredAt: z.string(),
  decidedByName: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decisionReason: z.string().nullable(),
  selfApproved: z.boolean(),
  // What the person looking may do now (never approve what they entered, or their own leave).
  canApprove: z.boolean(),
  canCancel: z.boolean(),
})
export type LeaveRequest = z.infer<typeof leaveRequestSchema>

export const leaveListSchema = pageSchema(leaveRequestSchema).extend({
  pending: z.number().int(),
  canEnter: z.boolean(),
  canApprove: z.boolean(),
})
export type LeaveList = z.infer<typeof leaveListSchema>

export const enterLeaveSchema = z
  .object({
    propertyId: idSchema,
    employeeId: idSchema,
    type: leaveTypeSchema,
    firstDay: calendarDateSchema,
    lastDay: calendarDateSchema,
    note: z.string().trim().max(200, 'Keep the note under 200 characters.').default(''),
    idempotencyKey: idSchema,
  })
  .refine((v) => v.lastDay >= v.firstDay, {
    message: 'The last day is on or after the first.',
    path: ['lastDay'],
  })
  .refine((v) => v.firstDay.slice(0, 4) === v.lastDay.slice(0, 4), {
    message: 'Leave stays inside one year. Enter the days in the new year separately.',
    path: ['lastDay'],
  })
  .refine((v) => v.lastDay < v.firstDay || leaveDays(v.firstDay, v.lastDay) <= LEAVE_MAX_DAYS, {
    message: `One leave covers at most ${LEAVE_MAX_DAYS} days.`,
    path: ['lastDay'],
  })
export type EnterLeaveInput = z.input<typeof enterLeaveSchema>

// Who leave can be entered for at a hotel: its active salaried staff (casuals are paid by the day).
export const leaveStaffInputSchema = z.object({ propertyId: idSchema })
export const leaveStaffSchema = z.object({
  items: z.array(
    z.object({ id: idSchema, fullName: z.string(), staffNumber: z.string(), jobTitle: z.string() }),
  ),
})
export type LeaveStaff = z.infer<typeof leaveStaffSchema>

export const approveLeaveSchema = z.object({ requestId: idSchema, version: z.number().int() })
export type ApproveLeaveInput = z.infer<typeof approveLeaveSchema>
export const decideLeaveSchema = approveLeaveSchema.extend({ reason })
export type DecideLeaveInput = z.input<typeof decideLeaveSchema>

// --- Balances and entitlements ----------------------------------------------------------------------

export const leaveBalanceSchema = z.object({
  type: z.enum(PAID_LEAVE_TYPES),
  entitled: z.number().int(),
  // Taken before Vento, from the employees import.
  broughtIn: z.number().int(),
  taken: z.number().int(),
  pending: z.number().int(),
  left: z.number().int(),
})
export type LeaveBalance = z.infer<typeof leaveBalanceSchema>

export const leaveBalancesInputSchema = z.object({
  employeeId: idSchema,
  year: z.number().int().min(2000).max(2100),
})
export type LeaveBalancesInput = z.infer<typeof leaveBalancesInputSchema>

export const leaveBalancesSchema = z.object({
  employeeId: idSchema,
  year: z.number().int(),
  balances: z.array(leaveBalanceSchema),
  unpaidTaken: z.number().int(),
})
export type LeaveBalances = z.infer<typeof leaveBalancesSchema>

// A company's entitlements, reached through one of its hotels (the hotel switch's).
export const leaveEntitlementsInputSchema = z.object({ propertyId: idSchema })

const daysField = z.number().int().min(0, 'Enter 0 or more days').max(365, 'At most 365 days')

export const leaveEntitlementsSchema = z.object({
  entityId: idSchema,
  companyName: z.string(),
  types: z.array(
    z.object({
      type: z.enum(PAID_LEAVE_TYPES),
      days: z.number().int(),
      // The statutory minimum in force today, and whether anyone has checked it.
      minimum: z.number().int(),
      minimumVerified: z.boolean(),
    }),
  ),
  minimumSource: z.string().nullable(),
  canEdit: z.boolean(),
})
export type LeaveEntitlements = z.infer<typeof leaveEntitlementsSchema>

export const saveLeaveEntitlementsSchema = z.object({
  propertyId: idSchema,
  days: z.object({
    annual: daysField,
    sick: daysField,
    maternity: daysField,
    paternity: daysField,
    compassionate: daysField,
  }),
})
export type SaveLeaveEntitlementsInput = z.infer<typeof saveLeaveEntitlementsSchema>

// Days left: entitled less brought in, taken and waiting (may go below 0 only from the import).
export function leaveLeft(b: Pick<LeaveBalance, 'entitled' | 'broughtIn' | 'taken' | 'pending'>) {
  return b.entitled - b.broughtIn - b.taken - b.pending
}
