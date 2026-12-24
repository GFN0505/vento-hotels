// Reading employees (spec: "User flow" 1 and 3): the list for the hotel switch with its filters, the
// missing-bank count and headcount by hotel; one employee's profile; and the form's options. Pay,
// bank details and statutory numbers are in the answer only for `employee.pay_view`: everyone else
// gets the bank's name and last 4 digits and whether the numbers are on file, never the values.
import {
  calendarDateIn,
  DEFAULT_TIME_ZONE,
  type EmployeeDetail,
  type EmployeeList,
  type EmployeeOptions,
  type EmployeePay,
  type ListEmployeesInput,
  listEmployeesSchema,
  maskPhone,
  nextStaffNumber,
  pageOffset,
  staffPrefix,
  toPage,
} from '@vento/shared'
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
import { members, organizations, users } from '../db/schema/auth.ts'
import {
  employeeHotels,
  employeePay,
  employees,
  employeeYtd,
  payComponents,
} from '../db/schema/employees.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { phoneMatch } from '../privacy/phone-search.ts'
import { type Access, can, requireListableHotel } from '../tenancy/access.ts'
import {
  type Db,
  type EmployeeRow,
  findEmployee,
  type Reader,
  requireManage,
  requireRead,
  seesPay,
  worksAt,
} from './context.ts'
import { maskedCipher } from './sealed.ts'
import { componentsOf, ensurePayrollSetup } from './setup.ts'

const likeOf = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
const today = () => calendarDateIn(DEFAULT_TIME_ZONE)

// Employees with at least one hotel the member works at (and, given one, at that hotel).
function hotelScope(access: Access, propertyId?: string): SQL {
  const own = access.allProperties
    ? sql`true`
    : access.propertyIds.length
      ? inArray(employeeHotels.propertyId, access.propertyIds)
      : sql`false`
  return sql`exists (select 1 from ${employeeHotels} where ${employeeHotels.employeeId} = ${employees.id}
    and ${own} ${propertyId ? sql`and ${employeeHotels.propertyId} = ${propertyId}::uuid` : sql``})`
}

function showOf(show: ListEmployeesInput['show']): SQL | undefined {
  if (show === 'archived') return isNotNull(employees.archivedAt)
  if (show === 'left') return and(eq(employees.status, 'left'), isNull(employees.archivedAt))
  return and(eq(employees.status, 'active'), isNull(employees.archivedAt))
}

async function hotelNamesOf(db: Reader, ids: string[]) {
  if (ids.length === 0) return new Map<string, { id: string; name: string }[]>()
  const rows = await db
    .select({ employeeId: employeeHotels.employeeId, id: properties.id, name: properties.name })
    .from(employeeHotels)
    .innerJoin(properties, eq(properties.id, employeeHotels.propertyId))
    .where(inArray(employeeHotels.employeeId, ids))
    .orderBy(asc(properties.name))
  const byEmployee = new Map<string, { id: string; name: string }[]>()
  for (const r of rows) {
    byEmployee.set(r.employeeId, [
      ...(byEmployee.get(r.employeeId) ?? []),
      { id: r.id, name: r.name },
    ])
  }
  return byEmployee
}

export async function listEmployees(
  db: Db,
  access: Access,
  raw: ListEmployeesInput,
): Promise<EmployeeList> {
  requireRead(access)
  const input = listEmployeesSchema.parse(raw)
  if (input.propertyId) await requireListableHotel(db, access, input.propertyId)
  const base = and(
    eq(employees.organizationId, access.organizationId),
    hotelScope(access, input.propertyId),
    input.department ? eq(employees.department, input.department) : undefined,
    input.entityId ? eq(employees.entityId, input.entityId) : undefined,
    input.search
      ? or(
          ilike(employees.fullName, likeOf(input.search)),
          ilike(employees.staffNumber, likeOf(input.search)),
          ilike(employees.jobTitle, likeOf(input.search)),
          // The whole number or its last 7+ digits only: the phone is masked (privacy gaps).
          phoneMatch(employees.phone, input.search),
        )
      : undefined,
  )
  const where = and(
    base,
    showOf(input.show),
    input.missingBank ? isNull(employees.bankName) : undefined,
  )
  const [rows, [total], [missing], [any]] = await Promise.all([
    db
      .select({
        id: employees.id,
        staffNumber: employees.staffNumber,
        fullName: employees.fullName,
        jobTitle: employees.jobTitle,
        department: employees.department,
        entityName: entities.name,
        startDate: employees.startDate,
        status: employees.status,
        leftOn: employees.leftOn,
        archivedAt: employees.archivedAt,
        engagement: employees.engagement,
        bankName: employees.bankName,
      })
      .from(employees)
      .innerJoin(entities, eq(entities.id, employees.entityId))
      .where(where)
      .orderBy(asc(sql`lower(${employees.fullName})`), asc(employees.id))
      .limit(input.pageSize)
      .offset(pageOffset(input)),
    db.select({ n: count() }).from(employees).where(where),
    db
      .select({ n: count() })
      .from(employees)
      .where(and(base, showOf('active'), isNull(employees.bankName))),
    db
      .select({ id: employees.id })
      .from(employees)
      .where(eq(employees.organizationId, access.organizationId))
      .limit(1),
  ])
  const hotels = await hotelNamesOf(
    db,
    rows.map((r) => r.id),
  )
  const headcount = await headcountOf(db, access, input)
  return {
    ...toPage(
      rows.map((r) => ({
        id: r.id,
        staffNumber: r.staffNumber,
        fullName: r.fullName,
        jobTitle: r.jobTitle,
        department: r.department,
        entityName: r.entityName,
        hotels: (hotels.get(r.id) ?? []).map((h) => h.name),
        startDate: r.startDate,
        status: r.status,
        leftOn: r.leftOn,
        archived: r.archivedAt !== null,
        engagement: r.engagement,
        missingBank: r.bankName === null,
      })),
      total?.n ?? 0,
      input,
    ),
    missingBank: missing?.n ?? 0,
    headcount,
    none: !any,
    can: { manage: can(access, 'employee.manage'), payView: seesPay(access) },
  }
}

// Active employees per hotel the member works at, under the company and department filters.
async function headcountOf(
  db: Reader,
  access: Access,
  input: ReturnType<typeof listEmployeesSchema.parse>,
) {
  const rows = await db
    .select({
      propertyId: properties.id,
      name: properties.name,
      count: sql<number>`count(${employees.id})::int`,
    })
    .from(employeeHotels)
    .innerJoin(employees, eq(employees.id, employeeHotels.employeeId))
    .innerJoin(properties, eq(properties.id, employeeHotels.propertyId))
    .where(
      and(
        eq(employeeHotels.organizationId, access.organizationId),
        access.allProperties
          ? undefined
          : access.propertyIds.length
            ? inArray(employeeHotels.propertyId, access.propertyIds)
            : sql`false`,
        showOf('active'),
        input.department ? eq(employees.department, input.department) : undefined,
        input.entityId ? eq(employees.entityId, input.entityId) : undefined,
      ),
    )
    .groupBy(properties.id, properties.name)
    .orderBy(desc(sql`count(${employees.id})`), asc(properties.name))
  return rows.map((r) => ({ propertyId: r.propertyId, name: r.name, count: Number(r.count) }))
}

// The amounts in force on a date: per component, the latest row from on or before it (the latest
// written wins on the same date); a stopped component (null) is left out.
export async function payInForce(
  db: Reader,
  employeeId: string,
  on: string,
): Promise<{ componentId: string; amount: string; effectiveFrom: string }[]> {
  const rows = await db.execute<{
    component_id: string
    amount: string | null
    effective_from: string
  }>(sql`
    select distinct on (component_id) component_id, amount::text as amount, effective_from::text
    from employee_pay
    where employee_id = ${employeeId}::uuid and effective_from <= ${on}::date
    order by component_id, effective_from desc, created_at desc, id desc`)
  return rows.rows
    .filter((r) => r.amount !== null)
    .map((r) => ({
      componentId: r.component_id,
      amount: r.amount as string,
      effectiveFrom: r.effective_from,
    }))
}

async function payOf(db: Reader, row: EmployeeRow): Promise<EmployeePay> {
  const [components, current, history, ytd] = await Promise.all([
    componentsOf(db, row.organizationId),
    payInForce(db, row.id, today()),
    db
      .select({
        effectiveFrom: employeePay.effectiveFrom,
        name: payComponents.name,
        amount: employeePay.amount,
        byName: employeePay.setByName,
      })
      .from(employeePay)
      .innerJoin(payComponents, eq(payComponents.id, employeePay.componentId))
      .where(eq(employeePay.employeeId, row.id))
      .orderBy(
        desc(employeePay.effectiveFrom),
        desc(employeePay.createdAt),
        asc(payComponents.name),
      )
      .limit(60),
    db
      .select()
      .from(employeeYtd)
      .where(eq(employeeYtd.employeeId, row.id))
      .orderBy(desc(employeeYtd.taxYear)),
  ])
  const byId = new Map(components.map((c) => [c.id, c]))
  return {
    dailyRate: row.dailyRate,
    components: current.flatMap((line) => {
      const c = byId.get(line.componentId)
      return c ? [{ ...line, name: c.name, taxable: c.taxable, pensionable: c.pensionable }] : []
    }),
    history,
    ytd: ytd.map((y) => ({
      taxYear: y.taxYear,
      gross: y.gross,
      paye: y.paye,
      pension: y.pension,
      months: y.months,
      setByName: y.setByName,
    })),
    bank:
      row.bankName && row.accountNumberCipher && row.accountName
        ? {
            bankName: row.bankName,
            last4: row.accountLast4 ?? '',
            accountName: row.accountName,
          }
        : null,
    // Last 4 only (privacy gaps): employees.reveal shows each in full, audited.
    maskedTaxId: maskedCipher(row.taxIdCipher),
    pfa: row.pfa,
    maskedPensionNumber: maskedCipher(row.pensionNumberCipher),
    maskedNhfNumber: maskedCipher(row.nhfNumberCipher),
  }
}

export async function detailOf(
  db: Reader,
  access: Access,
  row: EmployeeRow,
): Promise<EmployeeDetail> {
  const [[entity], hotels, [member], pay] = await Promise.all([
    db
      .select({ id: entities.id, name: entities.name })
      .from(entities)
      .where(eq(entities.id, row.entityId)),
    hotelNamesOf(db, [row.id]),
    row.memberId
      ? db
          .select({ id: members.id, name: users.name })
          .from(members)
          .innerJoin(users, eq(users.id, members.userId))
          .where(and(eq(members.id, row.memberId), eq(members.organizationId, row.organizationId)))
      : Promise.resolve([]),
    seesPay(access) ? payOf(db, row) : Promise.resolve(null),
  ])
  return {
    id: row.id,
    staffNumber: row.staffNumber,
    fullName: row.fullName,
    maskedPhone: maskPhone(row.phone),
    email: row.email,
    entity: entity ?? { id: row.entityId, name: '' },
    hotels: hotels.get(row.id) ?? [],
    department: row.department,
    jobTitle: row.jobTitle,
    startDate: row.startDate,
    engagement: row.engagement,
    stateOfResidence: row.stateOfResidence,
    status: row.status,
    leftOn: row.leftOn,
    leftReason: row.leftReason,
    archived: row.archivedAt !== null,
    archiveReason: row.archiveReason,
    member: member ?? null,
    version: row.version,
    bankMasked:
      row.bankName && row.accountLast4 ? { bankName: row.bankName, last4: row.accountLast4 } : null,
    shareTerms: {
      serviceChargeEligible: row.serviceChargeEligible,
      serviceChargePoints: row.serviceChargePoints,
      pensionAndNhf: row.pensionAndNhf,
    },
    onFile: {
      taxId: row.taxIdCipher !== null,
      pension: row.pensionNumberCipher !== null,
      nhf: row.nhfNumberCipher !== null,
    },
    pay,
    can: { manage: can(access, 'employee.manage'), payView: seesPay(access) },
  }
}

export async function employeeView(
  db: Db,
  access: Access,
  employeeId: string,
): Promise<EmployeeDetail> {
  requireRead(access)
  const { row } = await findEmployee(db, access, employeeId)
  return detailOf(db, access, row)
}

export async function employeeOptions(
  db: Db,
  access: Access,
  input: { employeeId?: string | undefined },
): Promise<EmployeeOptions> {
  requireManage(access)
  await ensurePayrollSetup(db, access.organizationId)
  const [hotels, components, people, numbers, [org]] = await Promise.all([
    db
      .select({
        id: properties.id,
        name: properties.name,
        entityId: entities.id,
        entityName: entities.name,
      })
      .from(properties)
      .innerJoin(entities, eq(entities.id, properties.entityId))
      .where(
        and(eq(properties.organizationId, access.organizationId), isNull(properties.archivedAt)),
      )
      .orderBy(asc(entities.name), asc(properties.name)),
    componentsOf(db, access.organizationId),
    db
      .select({ id: members.id, name: users.name, linkedTo: employees.id })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .leftJoin(
        employees,
        and(
          eq(employees.memberId, members.id),
          eq(employees.organizationId, members.organizationId),
        ),
      )
      .where(eq(members.organizationId, access.organizationId))
      .orderBy(asc(users.name)),
    db
      .select({ staffNumber: employees.staffNumber })
      .from(employees)
      .where(eq(employees.organizationId, access.organizationId)),
    db
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, access.organizationId)),
  ])
  const companies = new Map<string, EmployeeOptions['companies'][number]>()
  for (const h of hotels) {
    if (!worksAt(access, h.id)) continue
    const company = companies.get(h.entityId) ?? { id: h.entityId, name: h.entityName, hotels: [] }
    company.hotels.push({ id: h.id, name: h.name })
    companies.set(h.entityId, company)
  }
  return {
    companies: [...companies.values()],
    components: components.map((c) => ({
      id: c.id,
      name: c.name,
      taxable: c.taxable,
      pensionable: c.pensionable,
    })),
    members: people.map((p) => ({
      id: p.id,
      name: p.name,
      linked: p.linkedTo !== null && p.linkedTo !== input.employeeId,
    })),
    nextStaffNumber: nextStaffNumber(
      staffPrefix(org?.name ?? ''),
      numbers.map((n) => n.staffNumber),
    ),
  }
}
