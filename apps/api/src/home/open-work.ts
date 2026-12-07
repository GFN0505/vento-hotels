// What housekeeping and maintenance hold open at a hotel, for the GM's Home (spec:
// docs/specs/stage-2-housekeeping-homes.md): open room discrepancies as Leakage reads them, and
// urgent work orders as the maintenance board counts them. Null for people who can't read them.
import type { Database } from '../db/client.ts'
import { getWorkOrderBoard } from '../maintenance/read.ts'
import { openAt } from '../room-checks/discrepancies.ts'
import { type Access, can } from '../tenancy/access.ts'

type Db = Pick<Database, 'select'>
type Scope = { organizationId: string; propertyId: string }

// Open discrepancies are read on Leakage (room-checks/context.ts requireDiscrepancyRead).
const readsDiscrepancies = (access: Access) =>
  access.features.includes('housekeeping') &&
  access.features.includes('front_desk') &&
  (can(access, 'leakage.view') || can(access, 'room_discrepancy.resolve'))

const readsWorkOrders = (access: Access) =>
  access.features.includes('housekeeping') && can(access, 'work_order.manage')

export async function openDiscrepancies(db: Db, access: Access, scope: Scope) {
  if (!readsDiscrepancies(access)) return null
  return (await openAt(db, scope)).length
}

export async function urgentWorkOrders(db: Db, access: Access, propertyId: string) {
  if (!readsWorkOrders(access)) return null
  return (await getWorkOrderBoard(db, access, { propertyId })).counts.urgent
}
