// The owner's report rows for followed-up exceptions (spec: stage-2-quick-turns.md): one per
// exception with a follow-up, read with the report (kept apart from follow-up.ts, which reads the
// report's exceptions, so neither imports the other).
import type { FollowUpSummary } from '@vento/shared'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { exceptionFollowUps, exceptionNotes } from '../db/schema/exceptions.ts'

// The report's rows: reviewed; else asked (the last note sent to the GM stays until it is reviewed,
// replies count in `notes`); else the last note.
export async function followUpSummaries(
  db: Pick<Database, 'select'>,
  organizationId: string,
  propertyId: string,
  exceptionIds: readonly string[],
): Promise<FollowUpSummary[]> {
  if (exceptionIds.length === 0) return []
  const rows = await db
    .select()
    .from(exceptionFollowUps)
    .where(
      and(
        eq(exceptionFollowUps.organizationId, organizationId),
        eq(exceptionFollowUps.propertyId, propertyId),
        inArray(exceptionFollowUps.exceptionId, [...exceptionIds]),
      ),
    )
  if (rows.length === 0) return []
  const notes = await db
    .select()
    .from(exceptionNotes)
    .where(
      inArray(
        exceptionNotes.followUpId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(exceptionNotes.createdAt))
  return rows.flatMap((row): FollowUpSummary[] => {
    const own = notes.filter((n) => n.followUpId === row.id)
    const asked = own.filter((n) => n.toName).at(-1)
    const last = own.at(-1)
    const base = { exceptionId: row.exceptionId, notes: own.length }
    if (row.reviewedAt && row.reviewedByName) {
      return [
        {
          ...base,
          state: 'reviewed',
          name: row.reviewedByName,
          at: row.reviewedAt.toISOString(),
        },
      ]
    }
    if (asked?.toName) {
      return [{ ...base, state: 'asked', name: asked.toName, at: asked.createdAt.toISOString() }]
    }
    if (!last) return []
    return [{ ...base, state: 'noted', name: last.byName, at: last.createdAt.toISOString() }]
  })
}
