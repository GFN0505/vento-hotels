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
}

export function canImport(access: Access, kind: DataImportKind): boolean {
  return can(access, 'data.import') && can(access, DATA_IMPORT_KIND_INFO[kind].permission)
}

export function requireDataImport(access: Access, kind: DataImportKind): void {
  requireFeature(access, 'front_desk')
  if (!can(access, 'data.import')) {
    throw importForbidden('Only a GM, finance or the owner can import data. Ask your GM.')
  }
  if (!can(access, DATA_IMPORT_KIND_INFO[kind].permission)) throw importForbidden(KIND_ONLY[kind])
  if (access.deviceId) throw personalSignIn()
}

// Reading the Data import page: anyone who may import at least one kind.
export function requireDataImportRead(access: Access): void {
  requireFeature(access, 'front_desk')
  if (!DATA_IMPORT_KINDS.some((kind) => canImport(access, kind))) {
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
