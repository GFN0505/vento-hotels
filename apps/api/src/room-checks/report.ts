// The owner's report lists a room discrepancy on the business date it was found, open or resolved
// (spec rule 8): its line says how it was resolved, read from the discrepancy now.
import { sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'

type Row = { id: string; after: Record<string, unknown> }

// "Resolved by Tunde Bello: Guest's friend stayed; one night charged", per audit event id.
export async function resolutionsOf(
  db: Pick<Database, 'execute'>,
  organizationId: string,
  rows: readonly Row[],
): Promise<Map<string, string>> {
  const ids = rows
    .map((row) => ({ event: row.id, id: row.after.discrepancyId }))
    .filter((r): r is { event: string; id: string } => typeof r.id === 'string')
  if (!ids.length) return new Map()
  const result = await db.execute<{ id: string; by: string | null; resolution: string | null }>(sql`
    select id, resolved_by_name as by, resolution from room_discrepancies
    where organization_id = ${organizationId}::uuid and status = 'resolved'
      and id in (${sql.join(
        ids.map((r) => sql`${r.id}::uuid`),
        sql`, `,
      )})
  `)
  const byId = new Map(result.rows.map((r) => [r.id, `Resolved by ${r.by}: ${r.resolution}`]))
  const out = new Map<string, string>()
  for (const r of ids) {
    const words = byId.get(r.id)
    if (words) out.set(r.event, words)
  }
  return out
}
