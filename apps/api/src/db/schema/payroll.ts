// Payroll runs and payslips (spec: docs/specs/stage-5-payroll-run.md). One run per company (entity)
// and month (a discarded draft frees the month), draft → reviewed → approved → paid. A run's lines are
// one per employee with every figure and the rule version behind each deduction, worked out by
// Prepare and Recalculate while it is a draft; from approval the run's figures, lines and one-off
// lines never change (triggers in the migration). Payslip emails are logged one per line.
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { amount, calendarDate, currency, id, timestamps } from '../columns.ts'
import { organizations } from './auth.ts'
import { employeeEngagementEnum, employees } from './employees.ts'
import { bankAccounts } from './finance.ts'
import { ledgerDepartmentEnum, ledgerJournals } from './ledger.ts'
import { entities, properties } from './tenancy.ts'

export const payrollRunStatusEnum = pgEnum('payroll_run_status', [
  'draft',
  'reviewed',
  'approved',
  'paid',
  'discarded',
])
export const payrollAdjustmentKindEnum = pgEnum('payroll_adjustment_kind', [
  'addition',
  'deduction',
])
export const payslipEmailStatusEnum = pgEnum('payslip_email_status', ['queued', 'sent', 'failed'])
// Where a line's days worked came from (brick 15): attendance (Rosters & attendance on), typed into
// the run, or assumed as the days employed (switch off, nothing typed).
export const payrollDaysFromEnum = pgEnum('payroll_days_from', ['attendance', 'typed', 'assumed'])

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })
const money = () => amount().notNull().default('0')
const ofJournal = (name: string, entity: AnyPgColumn, journal: AnyPgColumn) =>
  foreignKey({
    name,
    columns: [entity, journal],
    foreignColumns: [ledgerJournals.entityId, ledgerJournals.id],
  }).onDelete('restrict')
const ofRun = (name: string, t: { organizationId: AnyPgColumn; runId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.runId],
    foreignColumns: [payrollRuns.organizationId, payrollRuns.id],
  }).onDelete('restrict')
const ofEmployee = (name: string, t: { organizationId: AnyPgColumn; employeeId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.employeeId],
    foreignColumns: [employees.organizationId, employees.id],
  }).onDelete('restrict')
const ofHotel = (name: string, organization: AnyPgColumn, property: AnyPgColumn) =>
  foreignKey({
    name,
    columns: [organization, property],
    foreignColumns: [properties.organizationId, properties.id],
  }).onDelete('restrict')
const points = () => numeric({ precision: 4, scale: 1, mode: 'string' })

// The run's totals: the sum of its lines, stored when they are worked out.
const totals = {
  headcount: integer().notNull().default(0),
  gross: money(),
  additions: money(),
  paye: money(),
  pension: money(),
  nhf: money(),
  otherDeductions: money(),
  net: money(),
  pensionEmployer: money(),
  nsitf: money(),
  itf: money(),
  // Brick 15: the service charge shared on the run (inside gross).
  serviceChargeShare: money(),
}

export const payrollRuns = pgTable(
  'payroll_runs',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    month: text().notNull(),
    // The run's document date: the month's last day (plan ⚑ 3).
    periodEnd: calendarDate().notNull(),
    status: payrollRunStatusEnum().notNull().default('draft'),
    ...totals,
    currency: currency(),
    preparedByMemberId: uuid().notNull(),
    preparedByName: text().notNull(),
    // Who last worked the figures out or added a line: never its approver either.
    changedByMemberId: uuid().notNull(),
    changedByName: text().notNull(),
    approvalId: uuid(),
    approverMemberId: uuid(),
    approverName: text(),
    approvedAt: timestamptz(),
    // The owner approved a run she prepared or last changed (owner skips approval).
    selfApproved: boolean().notNull().default(false),
    sentBackByName: text(),
    sentBackReason: text(),
    journalId: uuid(),
    paidOn: calendarDate(),
    paidBankAccountId: uuid(),
    // What left the bank: the net of everyone on the bank schedule.
    paidAmount: amount(),
    paidByMemberId: uuid(),
    paidByName: text(),
    paidAt: timestamptz(),
    paidJournalId: uuid(),
    payIdempotencyKey: uuid(),
    discardedAt: timestamptz(),
    discardedByName: text(),
    discardReason: text(),
    // Round 2 D34: service charge shared on attendance that looks incomplete, acknowledged with a
    // reason, for the figures it was acknowledged on (days counted of days expected). Sending for
    // approval is refused while the run's figures are short and not acknowledged at those figures.
    attendanceAckReason: text(),
    attendanceAckByMemberId: uuid(),
    attendanceAckByName: text(),
    attendanceAckAt: timestamptz(),
    attendanceAckCounted: integer(),
    attendanceAckExpected: integer(),
    // Round 2 D34 review: SHA-256 of the short people and their days the acknowledgement was given on.
    attendanceAckPeopleHash: text(),
    version: integer().notNull().default(1),
    idempotencyKey: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.entityId, t.month),
    index().on(t.journalId),
    index().on(t.paidJournalId),
    index().on(t.paidBankAccountId),
    unique('payroll_runs_organization_id_id_unique').on(t.organizationId, t.id),
    unique('payroll_runs_entity_id_id_unique').on(t.entityId, t.id),
    unique('payroll_runs_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    unique('payroll_runs_pay_idempotency_unique').on(t.organizationId, t.payIdempotencyKey),
    // One run per company and month; a discarded draft frees the month.
    uniqueIndex('payroll_runs_month_unique')
      .on(t.entityId, t.month)
      .where(sql`${t.status} <> 'discarded'`),
    foreignKey({
      name: 'payroll_runs_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'payroll_runs_bank_fk',
      columns: [t.entityId, t.paidBankAccountId],
      foreignColumns: [bankAccounts.entityId, bankAccounts.id],
    }).onDelete('restrict'),
    ofJournal('payroll_runs_journal_fk', t.entityId, t.journalId),
    ofJournal('payroll_runs_paid_journal_fk', t.entityId, t.paidJournalId),
    check('payroll_runs_month', sql`${t.month} ~ '^[0-9]{4}-[0-9]{2}$'`),
    check(
      'payroll_runs_period_end',
      sql`to_char(${t.periodEnd}, 'YYYY-MM') = ${t.month}
        and ${t.periodEnd} = (date_trunc('month', ${t.periodEnd}) + interval '1 month - 1 day')::date`,
    ),
    check('payroll_runs_naira', sql`${t.currency} = 'NGN'`),
    check('payroll_runs_net', sql`${t.net} >= 0`),
    check(
      'payroll_runs_approved',
      sql`(${t.status} in ('approved', 'paid')) = (${t.approvedAt} is not null and ${t.approverName} is not null)`,
    ),
    check(
      'payroll_runs_paid',
      sql`(${t.status} = 'paid') = (${t.paidOn} is not null and ${t.paidAt} is not null
        and ${t.paidByName} is not null and ${t.paidAmount} is not null)`,
    ),
    check(
      'payroll_runs_discarded',
      sql`(${t.status} = 'discarded') = (${t.discardedAt} is not null and ${t.discardReason} is not null)`,
    ),
  ],
)

// One employee on a run: who they were then, the days paid, each figure and the rule behind each
// deduction (PayrollDeduction in @vento/shared), and their year to date including this run.
export const payrollRunLines = pgTable(
  'payroll_run_lines',
  {
    id: id(),
    organizationId: organizationId(),
    runId: uuid().notNull(),
    employeeId: uuid().notNull(),
    fullName: text().notNull(),
    staffNumber: text().notNull(),
    jobTitle: text().notNull(),
    department: ledgerDepartmentEnum().notNull(),
    // The hotels their salary is booked to, oldest first (split equally, remainder to the first).
    hotelIds: jsonb().$type<string[]>().notNull(),
    stateOfResidence: text(),
    pfa: text(),
    bankName: text(),
    accountLast4: text(),
    // Brick 15: casual staff are paid their daily rate × days worked.
    engagement: employeeEngagementEnum().notNull().default('salaried'),
    dailyRate: amount(),
    // Days worked in the month (casuals and service charge sharers only), and where they came from.
    daysWorked: integer(),
    daysFrom: payrollDaysFromEnum(),
    // The service charge share: points × days worked of their hotel's pool (null when not eligible).
    serviceChargePoints: points(),
    serviceChargePropertyId: uuid(),
    serviceChargeShare: money(),
    // Brick 16: a salaried person's unpaid leave days taken off this run's gross (dates of this
    // month, and earlier ones no approved run took yet), and the pay taken off.
    unpaidLeaveDates: jsonb().$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    unpaidLeave: money(),
    days: integer().notNull(),
    daysInMonth: integer().notNull(),
    gross: money(),
    additions: money(),
    taxable: money(),
    pensionable: money(),
    basic: money(),
    paye: money(),
    pension: money(),
    nhf: money(),
    otherDeductions: money(),
    net: money(),
    pensionEmployer: money(),
    nsitf: money(),
    itf: money(),
    earnings: jsonb().$type<{ name: string; amount: string }[]>().notNull(),
    deductions: jsonb().$type<Record<string, unknown>[]>().notNull(),
    ytdGross: money(),
    ytdPaye: money(),
    ytdPension: money(),
    currency: currency(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.employeeId),
    unique('payroll_run_lines_organization_id_id_unique').on(t.organizationId, t.id),
    uniqueIndex('payroll_run_lines_unique').on(t.runId, t.employeeId),
    ofRun('payroll_run_lines_run_fk', t),
    ofEmployee('payroll_run_lines_employee_fk', t),
    ofHotel('payroll_run_lines_share_hotel_fk', t.organizationId, t.serviceChargePropertyId),
    check('payroll_run_lines_net', sql`${t.net} >= 0`),
    check('payroll_run_lines_unpaid_leave', sql`${t.unpaidLeave} >= 0`),
    check('payroll_run_lines_days', sql`${t.days} between 1 and ${t.daysInMonth}`),
    check(
      'payroll_run_lines_days_worked',
      sql`(${t.daysWorked} is null) = (${t.daysFrom} is null)
        and (${t.daysWorked} is null or ${t.daysWorked} between 0 and ${t.daysInMonth})`,
    ),
    check(
      'payroll_run_lines_casual',
      sql`(${t.engagement} = 'casual') = (${t.dailyRate} is not null)
        and (${t.engagement} = 'salaried' or ${t.daysWorked} is not null)`,
    ),
    check(
      'payroll_run_lines_share',
      sql`${t.serviceChargeShare} >= 0
        and (${t.serviceChargePoints} is not null or ${t.serviceChargePropertyId} is null)
        and (${t.serviceChargePropertyId} is not null or ${t.serviceChargeShare} = 0)
        and (${t.serviceChargePoints} is null or ${t.daysWorked} is not null)`,
    ),
  ],
)

// Days worked typed into a draft run for one person (brick 15), used when Rosters & attendance is
// off for the group. Changed only while the run is a draft; each change is audited.
export const payrollRunDays = pgTable(
  'payroll_run_days',
  {
    id: id(),
    organizationId: organizationId(),
    runId: uuid().notNull(),
    employeeId: uuid().notNull(),
    days: integer().notNull(),
    setByMemberId: uuid().notNull(),
    setByName: text().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.employeeId),
    uniqueIndex('payroll_run_days_unique').on(t.runId, t.employeeId),
    ofRun('payroll_run_days_run_fk', t),
    ofEmployee('payroll_run_days_employee_fk', t),
    check('payroll_run_days_days', sql`${t.days} between 0 and 31`),
  ],
)

// Each hotel's service charge pool on a run (brick 15), as worked out with its lines: the service
// charge payable posted to the ledger in the month (corrections included), the retained part, and
// what was shared among the eligible staff (points × days worked) or left in the payable.
export const payrollRunPools = pgTable(
  'payroll_run_pools',
  {
    id: id(),
    organizationId: organizationId(),
    runId: uuid().notNull(),
    propertyId: uuid().notNull(),
    collected: money(),
    retainedPercent: numeric({ precision: 5, scale: 2, mode: 'string' }).notNull(),
    retained: money(),
    shared: money(),
    // Points × days of everyone sharing it.
    units: numeric({ precision: 10, scale: 1, mode: 'string' }).notNull(),
    sharers: integer().notNull(),
    currency: currency(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId),
    uniqueIndex('payroll_run_pools_unique').on(t.runId, t.propertyId),
    ofRun('payroll_run_pools_run_fk', t),
    ofHotel('payroll_run_pools_hotel_fk', t.organizationId, t.propertyId),
    check(
      'payroll_run_pools_figures',
      sql`${t.retained} >= 0 and ${t.shared} >= 0 and ${t.retainedPercent} between 0 and 100`,
    ),
  ],
)

// A hotel's service charge setting (brick 15): the % kept back from the pool before sharing (for
// breakages, say). No row: 0%.
export const serviceChargeSettings = pgTable(
  'service_charge_settings',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    retainedPercent: numeric({ precision: 5, scale: 2, mode: 'string' }).notNull().default('0'),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    uniqueIndex('service_charge_settings_hotel_unique').on(t.propertyId),
    ofHotel('service_charge_settings_hotel_fk', t.organizationId, t.propertyId),
    check('service_charge_settings_retained', sql`${t.retainedPercent} between 0 and 100`),
  ],
)

// A one-off addition or deduction typed into a draft for one person on it, with its reason.
export const payrollRunAdjustments = pgTable(
  'payroll_run_adjustments',
  {
    id: id(),
    organizationId: organizationId(),
    runId: uuid().notNull(),
    employeeId: uuid().notNull(),
    kind: payrollAdjustmentKindEnum().notNull(),
    label: text().notNull(),
    amount: amount().notNull(),
    currency: currency(),
    taxable: boolean().notNull(),
    reason: text().notNull(),
    addedByMemberId: uuid().notNull(),
    addedByName: text().notNull(),
    idempotencyKey: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.runId),
    index().on(t.organizationId, t.employeeId),
    unique('payroll_run_adjustments_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    ofRun('payroll_run_adjustments_run_fk', t),
    ofEmployee('payroll_run_adjustments_employee_fk', t),
    check('payroll_run_adjustments_amount', sql`${t.amount} > 0`),
    check('payroll_run_adjustments_label', sql`char_length(${t.label}) between 2 and 60`),
    check('payroll_run_adjustments_taxable', sql`${t.kind} = 'addition' or not ${t.taxable}`),
  ],
)

// A payslip emailed on Mark as paid: one row per line with an email, sent by a pg-boss job with the
// row's id as Resend's idempotency key; the delivery log.
export const payslipEmails = pgTable(
  'payslip_emails',
  {
    id: id(),
    organizationId: organizationId(),
    runId: uuid().notNull(),
    lineId: uuid().notNull(),
    recipient: text().notNull(),
    status: payslipEmailStatusEnum().notNull().default('queued'),
    attempts: integer().notNull().default(0),
    // As on city_ledger_messages: set just before the provider call, cleared on every outcome.
    sendingAt: timestamptz(),
    providerMessageId: text(),
    sentAt: timestamptz(),
    failedAt: timestamptz(),
    reason: text(),
    ...timestamps,
  },
  (t) => [
    index().on(t.runId),
    index().on(t.organizationId, t.status),
    uniqueIndex('payslip_emails_line_unique').on(t.lineId),
    ofRun('payslip_emails_run_fk', t),
    foreignKey({
      name: 'payslip_emails_line_fk',
      columns: [t.organizationId, t.lineId],
      foreignColumns: [payrollRunLines.organizationId, payrollRunLines.id],
    }).onDelete('restrict'),
  ],
)
