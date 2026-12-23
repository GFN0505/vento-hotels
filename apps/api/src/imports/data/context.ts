// What every data import procedure shares (spec: "Kinds", "Permissions"): the front desk module,
// Import data plus the kind's own permission, a personal sign-in, and the job in the member's
// organization and hotels. Statement imports (brick 11) keep their own rules in matching/context.ts.
import { DATA_IMPORT_KIND_INFO, DATA_IMPORT_KINDS, type DataImportKind } from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { importJobs } from '../../db/schema/matching.ts'
import type { Reader } from '../../folios/context.ts'
import { canAccess } from '../../matching/context.ts'
import { type Access, can, requireFeature } from '../../tenancy/access.ts'
import { dataImportNotFound, importForbidden, personalSignIn } from './errors.ts'

export type DataJob = typeof importJobs.$inferSelect & { kind: DataImportKind }

const KIND_ONLY: Record<DataImportKind, string> = {
  rooms: 'Importing rooms needs the right to set up rooms.',
  guests: 'Importing guests needs the right to make reservations.',
  companies: 'Importing companies needs the right to manage corporate accounts.',
  reservations: 'Importing reservations needs the right to make reservations.',
  opening_balances: 'Importing opening balances needs the right to set credit limits.',
  ledger_opening_balances:
    'Importing ledger opening balances needs the right to set up the ledger.',
  suppliers: 'Importing suppliers needs the right to keep suppliers.',
  stock_items: 'Importing stock items needs the right to set up stores.',
  employees: 'Importing employees needs the rights to manage employees and see their pay.',
  past_figures: 'Only a GM, finance or the owner can import data. Ask your GM.',
}

// A kind may need a second right: employees bring pay and bank details (`employee.pay_view`).
function hasKindRights(access: Access, kind: DataImportKind): boolean {
  const info = DATA_IMPORT_KIND_INFO[kind]
  return can(access, info.permission) && (!info.alsoNeeds || can(access, info.alsoNeeds))
}

export function canImport(access: Access, kind: DataImportKind): boolean {
  return can(access, 'data.import') && hasKindRights(access, kind)
}

export function requireDataImport(access: Access, kind: DataImportKind): void {
  // Each kind is behind its module (decision 0021): ledger opening balances behind finance.
  requireFeature(access, DATA_IMPORT_KIND_INFO[kind].feature)
  if (!can(access, 'data.import')) {
    throw importForbidden('Only a GM, finance or the owner can import data. Ask your GM.')
  }
  if (!hasKindRights(access, kind)) throw importForbidden(KIND_ONLY[kind])
  if (access.deviceId) throw personalSignIn()
}

// Reading the Data import page: anyone who may import at least one kind.
export function requireDataImportRead(access: Access): void {
  const on = DATA_IMPORT_KINDS.filter((kind) =>
    access.features.includes(DATA_IMPORT_KIND_INFO[kind].feature),
  )
  // Front desk off and finance off: the page is off, as before (the switch's own error).
  if (on.length === 0) requireFeature(access, 'front_desk')
  if (!on.some((kind) => canImport(access, kind))) {
    throw importForbidden('Only a GM, finance or the owner can import data. Ask your GM.')
  }
}

export async function loadDataJob(db: Reader, access: Access, jobId: string): Promise<DataJob> {
  const [job] = await db
    .select()
    .from(importJobs)
    .where(
      and(
        eq(importJobs.id, jobId),
        eq(importJobs.organizationId, access.organizationId),
        inArray(importJobs.kind, [...DATA_IMPORT_KINDS]),
      ),
    )
  if (!job || !canAccess(access, job.propertyId)) throw dataImportNotFound()
  return job as DataJob
}
