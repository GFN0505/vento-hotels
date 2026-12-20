// HR's morning: is every shift staffed and is payroll on time? Staff at the hotel and those missing
// bank or pension details, today's attendance as the Attendance page sums it (Rosters & attendance
// switched on), leave waiting for a decision, and each company's payroll this month with the days
// left. Counts only; pay stays on Payroll.
import {
  daysFrom,
  EMPLOYEE_READERS,
  type HomeWork,
  LEAVE_READERS,
  monthLastDay,
  PAYROLL_READERS,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { leaveDepartments } from '../../leave/context.ts'
import { attendanceOf } from '../../rosters/attendance.ts'
import { type Access, can } from '../../tenancy/access.ts'
import { canAny, type Db, isOn, orNull, type WorkHotel } from './gate.ts'

type PeopleWork = NonNullable<HomeWork['people']>
type Payroll = NonNullable<PeopleWork['payroll']>[number]

async function staffAt(db: Db, access: Access, hotelIds: readonly string[]) {
  const result = await db.execute<{ staff: number; missing: number }>(
    sql`select count(*)::int as staff,
          count(*) filter (where e.engagement = 'salaried' and (e.account_number_cipher is null
            or (e.pension_and_nhf and e.pension_number_cipher is null)))::int as missing
        from employees e
        where e.organization_id = ${access.organizationId}::uuid and e.status = 'active'
          and e.archived_at is null
          and exists (select 1 from employee_hotels h where h.employee_id = e.id
            and h.property_id = any(${sql.param([...hotelIds])}::uuid[]))`,
  )
  return result.rows[0] ?? { staff: 0, missing: 0 }
}

async function leaveWaitingAt(db: Db, access: Access, hotelIds: readonly string[]) {
  if (!isOn(access, 'rosters_attendance') || !canAny(access, LEAVE_READERS)) return null
  const departments = leaveDepartments(access)
  if (departments && departments.length === 0) return null
  const only = departments
    ? sql`and e.department = any(${sql.param([...departments])}::ledger_department[])`
    : sql``
  const result = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from leave_requests r join employees e on e.id = r.employee_id
        where r.organization_id = ${access.organizationId}::uuid and r.status = 'pending'
          and exists (select 1 from employee_hotels h where h.employee_id = e.id
            and h.property_id = any(${sql.param([...hotelIds])}::uuid[])) ${only}`,
  )
  return result.rows[0]?.n ?? 0
}

// This month's run for the hotel's company: how many days until the month ends, and how far it is.
async function payrollAt(db: Db, access: Access, hotel: WorkHotel): Promise<Payroll[] | null> {
  if (!canAny(access, PAYROLL_READERS) || !can(access, 'employee.pay_view')) return null
  const month = hotel.businessDate.slice(0, 7)
  const periodEnd = monthLastDay(month)
  const result = await db.execute<{ entity: string; status: Payroll['status'] }>(
    sql`select n.name as entity,
          (select r.status from payroll_runs r where r.organization_id = n.organization_id
            and r.entity_id = n.id and r.month = ${month} and r.status <> 'discarded'
            order by r.created_at desc limit 1) as status
        from entities n where n.id = ${hotel.entityId}::uuid
          and n.organization_id = ${access.organizationId}::uuid`,
  )
  return result.rows.map((row) => ({
    entityName: row.entity,
    month,
    periodEnd,
    daysLeft: Math.max(0, daysFrom(hotel.businessDate, periodEnd)),
    status: row.status,
  }))
}

export async function peopleWork(
  db: Db,
  access: Access,
  hotel: WorkHotel,
): Promise<PeopleWork | null> {
  if (!isOn(access, 'hr_payroll') || !canAny(access, EMPLOYEE_READERS)) return null
  const [staff, attendance, leaveWaiting, payroll] = await Promise.all([
    staffAt(db, access, [hotel.id]),
    isOn(access, 'rosters_attendance')
      ? orNull(() =>
          attendanceOf(db, access, { propertyId: hotel.id, date: hotel.businessDate, pageSize: 1 }),
        )
      : null,
    leaveWaitingAt(db, access, [hotel.id]),
    payrollAt(db, access, hotel),
  ])
  const sum = attendance?.summary
  return {
    staff: staff.staff,
    missingDetails: staff.missing,
    attendance: sum
      ? {
          rostered: sum.rostered,
          onDuty: sum.onDuty,
          late: sum.late,
          absent: sum.absent,
          onLeave: sum.onLeave,
        }
      : null,
    leaveWaiting,
    payroll,
  }
}

// All hotels: someone who works at two of them is one person, so staff, missing details and leave
// waiting are counted once across the hotels rather than added up hotel by hotel.
export async function peopleAcross(db: Db, access: Access, hotels: readonly WorkHotel[]) {
  const ids = hotels.map((hotel) => hotel.id)
  const [staff, leaveWaiting] = await Promise.all([
    staffAt(db, access, ids),
    leaveWaitingAt(db, access, ids),
  ])
  return { staff: staff.staff, missingDetails: staff.missing, leaveWaiting }
}
