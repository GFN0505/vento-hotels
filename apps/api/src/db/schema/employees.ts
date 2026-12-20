// Employees (spec: docs/specs/stage-5-employees.md). An employee belongs to one company (entity) of
// the group and works at one or more of its hotels; most never sign in, so a member link is
// optional (one each way). Pay is dated: each change of a component's monthly amount is a new row
// from its effective date, kept, so payroll (brick 13) reads what was in force for a month. Year to
// date is one row per employee and tax year. Pay components and statutory pay rules are group-wide;
// rules are dated versions, To verify until someone with `payroll.setup` marks them checked.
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
import { members, organizations } from './auth.ts'
import { ledgerDepartmentEnum } from './ledger.ts'
import { importJobs } from './matching.ts'
import { entities, properties } from './tenancy.ts'

export const employeeStatusEnum = pgEnum('employee_status', ['active', 'left'])
export const employeeEngagementEnum = pgEnum('employee_engagement', ['salaried', 'casual'])
export const payrollRuleKindEnum = pgEnum('payroll_rule_kind', [
  'paye_bands',
  'paye_reliefs',
  'pension',
  'nhf',
  'nsitf',
  'itf',
  // Stage 5 brick 15: whether the service charge share is taxed as pay.
  'service_charge',
  // Stage 5 brick 16: the Labour Act's minimum days of each paid leave type.
  'leave_minimums',
])

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })
const ofEmployee = (name: string, t: { organizationId: AnyPgColumn; employeeId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.employeeId],
    foreignColumns: [employees.organizationId, employees.id],
  }).onDelete('restrict')

export const employees = pgTable(
  'employees',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    staffNumber: text().notNull(),
    fullName: text().notNull(),
    phone: text().notNull(),
    email: text(),
    department: ledgerDepartmentEnum().notNull(),
    jobTitle: text().notNull(),
    startDate: calendarDate().notNull(),
    engagement: employeeEngagementEnum().notNull(),
    // Casual staff only: naira a day.
    dailyRate: amount(),
    currency: currency(),
    // Stage 5 brick 15: a share of their hotel's service charge pool, points × days worked; and
    // whether pension and NHF apply to them (their engagement terms: off for casuals by default).
    serviceChargeEligible: boolean().notNull().default(false),
    serviceChargePoints: numeric({ precision: 4, scale: 1, mode: 'string' }).notNull().default('1'),
    pensionAndNhf: boolean().notNull().default(true),
    stateOfResidence: text(),
    // Statutory numbers and the account number are encrypted at rest like guest ID numbers
    // (decision 0031, employees/sealed.ts): shown whole only with employee.pay_view, masked in
    // audit events. The account's last 4 digits stay readable for the list and the masked bank.
    taxIdCipher: text(),
    pfa: text(),
    pensionNumberCipher: text(),
    nhfNumberCipher: text(),
    bankName: text(),
    accountNumberCipher: text(),
    accountLast4: text(),
    accountName: text(),
    // The member they sign in as, if any. A member with a linked employee is unlinked before being
    // removed from the group (team/members.ts).
    memberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    status: employeeStatusEnum().notNull().default('active'),
    leftOn: calendarDate(),
    leftReason: text(),
    archivedAt: timestamptz(),
    archiveReason: text(),
    importJobId: uuid().references(() => importJobs.id, { onDelete: 'restrict' }),
    version: integer().notNull().default(1),
    idempotencyKey: uuid(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.status),
    index().on(t.entityId),
    index().on(t.importJobId),
    unique('employees_organization_id_id_unique').on(t.organizationId, t.id),
    unique('employees_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    uniqueIndex('employees_staff_number_unique').on(t.organizationId, sql`upper(${t.staffNumber})`),
    uniqueIndex('employees_member_unique')
      .on(t.organizationId, t.memberId)
      .where(sql`${t.memberId} is not null`),
    foreignKey({
      name: 'employees_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }).onDelete('restrict'),
    check('employees_name', sql`char_length(${t.fullName}) between 2 and 120`),
    check(
      'employees_account_last4',
      sql`${t.accountLast4} is null or ${t.accountLast4} ~ '^[0-9]{4}$'`,
    ),
    // Bank, account number (sealed, with its last 4) and account name come together.
    check(
      'employees_bank_complete',
      sql`(${t.bankName} is null) = (${t.accountNumberCipher} is null)
        and (${t.accountNumberCipher} is null) = (${t.accountLast4} is null)
        and (${t.accountNumberCipher} is null) = (${t.accountName} is null)`,
    ),
    check(
      'employees_daily_rate',
      sql`(${t.engagement} = 'casual') = (${t.dailyRate} is not null)
        and (${t.dailyRate} is null or ${t.dailyRate} > 0)`,
    ),
    check('employees_service_charge_points', sql`${t.serviceChargePoints} between 0.5 and 10`),
    check(
      'employees_left',
      sql`(${t.status} = 'left') = (${t.leftOn} is not null and ${t.leftReason} is not null)
        and (${t.leftOn} is null or ${t.leftOn} >= ${t.startDate})`,
    ),
    check(
      'employees_archived',
      sql`${t.archivedAt} is null or (${t.status} = 'left' and ${t.archiveReason} is not null)`,
    ),
  ],
)

// The hotels an employee works at: hotels of their company.
export const employeeHotels = pgTable(
  'employee_hotels',
  {
    id: id(),
    organizationId: organizationId(),
    employeeId: uuid().notNull(),
    propertyId: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId),
    uniqueIndex('employee_hotels_unique').on(t.employeeId, t.propertyId),
    ofEmployee('employee_hotels_employee_fk', t),
    foreignKey({
      name: 'employee_hotels_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
  ],
)

export const payComponents = pgTable(
  'pay_components',
  {
    id: id(),
    organizationId: organizationId(),
    name: text().notNull(),
    taxable: boolean().notNull(),
    pensionable: boolean().notNull(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    unique('pay_components_organization_id_id_unique').on(t.organizationId, t.id),
    uniqueIndex('pay_components_name_unique').on(t.organizationId, sql`lower(${t.name})`),
    check('pay_components_name', sql`char_length(${t.name}) between 2 and 40`),
  ],
)

// A component's monthly amount from a date; null stops it. Never changed: a correction is a new row
// (the latest written wins on the same date).
export const employeePay = pgTable(
  'employee_pay',
  {
    id: id(),
    organizationId: organizationId(),
    employeeId: uuid().notNull(),
    componentId: uuid().notNull(),
    amount: amount(),
    currency: currency(),
    effectiveFrom: calendarDate().notNull(),
    setByName: text().notNull(),
    importJobId: uuid().references(() => importJobs.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.employeeId, t.componentId, t.effectiveFrom),
    index().on(t.importJobId),
    ofEmployee('employee_pay_employee_fk', t),
    foreignKey({
      name: 'employee_pay_component_fk',
      columns: [t.organizationId, t.componentId],
      foreignColumns: [payComponents.organizationId, payComponents.id],
    }).onDelete('restrict'),
    check('employee_pay_amount', sql`${t.amount} is null or ${t.amount} > 0`),
  ],
)

// Pay and tax so far in a tax year (calendar year), from the import or typed by HR; payroll runs
// (brick 13) add on top.
export const employeeYtd = pgTable(
  'employee_ytd',
  {
    id: id(),
    organizationId: organizationId(),
    employeeId: uuid().notNull(),
    taxYear: integer().notNull(),
    gross: amount().notNull(),
    paye: amount().notNull(),
    pension: amount().notNull(),
    currency: currency(),
    months: integer().notNull(),
    setByName: text().notNull(),
    importJobId: uuid().references(() => importJobs.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    index().on(t.importJobId),
    uniqueIndex('employee_ytd_unique').on(t.employeeId, t.taxYear),
    ofEmployee('employee_ytd_employee_fk', t),
    check(
      'employee_ytd_figures',
      sql`${t.gross} >= 0 and ${t.paye} >= 0 and ${t.pension} >= 0 and ${t.months} between 0 and 12`,
    ),
  ],
)

// One dated version of a statutory pay rule; `state` only where a state's law differs.
export const payrollRules = pgTable(
  'payroll_rules',
  {
    id: id(),
    organizationId: organizationId(),
    kind: payrollRuleKindEnum().notNull(),
    state: text(),
    effectiveFrom: calendarDate().notNull(),
    values: jsonb().$type<Record<string, unknown>>().notNull(),
    source: text().notNull(),
    addedByName: text().notNull(),
    verifiedByMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    verifiedByName: text(),
    verifiedAt: timestamptz(),
    verifiedSource: text(),
    ...timestamps,
  },
  (t) => [
    unique('payroll_rules_organization_id_id_unique').on(t.organizationId, t.id),
    uniqueIndex('payroll_rules_version_unique').on(
      t.organizationId,
      t.kind,
      sql`coalesce(${t.state}, '')`,
      t.effectiveFrom,
    ),
    check(
      'payroll_rules_verified',
      sql`(${t.verifiedByName} is null) = (${t.verifiedAt} is null)
        and (${t.verifiedAt} is null) = (${t.verifiedSource} is null)`,
    ),
  ],
)
