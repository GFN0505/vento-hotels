// The demo's leave (spec: stage-5-leave.md, "Demo seed"), all made up, through the services the
// Leave page uses: Grace (housekeeping supervisor) enters three days of annual leave for Chiamaka at
// the start of next week and Yetunde (HR) approves it, so next week's Rooms roster shows her On
// leave; Yetunde enters one unpaid day yesterday for Tolu (sales) and Tunde (GM) approves it, so
// yesterday's Attendance lists him On leave and this month's payroll run takes the day off his pay
// as "Unpaid leave · 1 day". Kora Hospitality keeps Vento's default entitlements.
import { addDays, leaveSpanWords, newId, weekStartOf } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { employees } from '../db/schema/employees.ts'
import type { Db } from '../leave/context.ts'
import { approveLeave, enterLeave } from '../leave/requests.ts'
import type { Access } from '../tenancy/access.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

export type LeaveSeedContext = {
  vi: string
  grace: Access
  yetunde: Access
  tunde: Access
  businessDate: string
}

export async function seedLeave(tx: Tx, context: LeaveSeedContext): Promise<string[]> {
  const { vi, grace, yetunde, tunde, businessDate } = context
  const db = tx as unknown as Db
  const idOf = async (name: string) => {
    const [found] = await tx
      .select({ id: employees.id })
      .from(employees)
      .where(
        and(eq(employees.organizationId, yetunde.organizationId), eq(employees.fullName, name)),
      )
    if (!found) throw new Error(`The leave demo needs ${name}`)
    return found.id
  }
  // Monday to Wednesday of next week, kept inside the year.
  const first = addDays(weekStartOf(businessDate), 7)
  const third = addDays(first, 2)
  const last = third.slice(0, 4) === first.slice(0, 4) ? third : `${first.slice(0, 4)}-12-31`
  const annual = await enterLeave(db, grace, {
    propertyId: vi,
    employeeId: await idOf('Chiamaka Eze'),
    type: 'annual',
    firstDay: first,
    lastDay: last,
    note: 'Family visit in Enugu',
    idempotencyKey: newId(),
  })
  await approveLeave(db, yetunde, { requestId: annual.id, version: annual.version })

  const yesterday = addDays(businessDate, -1)
  const unpaid = await enterLeave(db, yetunde, {
    propertyId: vi,
    employeeId: await idOf('Tolu Bankole'),
    type: 'unpaid',
    firstDay: yesterday,
    lastDay: yesterday,
    note: 'Personal matter; asked for the day without pay',
    idempotencyKey: newId(),
  })
  await approveLeave(db, tunde, { requestId: unpaid.id, version: unpaid.version })
  return [
    `Leave (sidebar): Chiamaka's annual leave ${leaveSpanWords(first, last)}, entered by Grace and approved by Yetunde; next week's Rooms roster shows her On leave`,
    `Tolu's unpaid day yesterday, entered by Yetunde and approved by Tunde: Attendance shows him On leave, and Employees › Payroll › Prepare this month shows "Unpaid leave · 1 day" on his line`,
  ]
}
