// Whether the database has every migration this code was built with. Migrations run as a release
// step, never on start (db/migrate.ts), so code can run ahead of its database; when it does, queries
// fail one by one with "column does not exist". Health says so, and the API logs it on start.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import pg from 'pg'
import { migrationsFolder } from '../db/migrate.ts'
import type { CheckResult } from '../infra/checks.ts'

type Journal = { entries: { tag: string; when: number }[] }

function journal(): Journal['entries'] {
  const file = readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')
  return (JSON.parse(file) as Journal).entries
}

// Drizzle applies every migration newer than the last one it recorded, by the journal's `when`.
// A database ahead of the code (another branch's migration, locally) is fine.
export function pendingMigrations(lastApplied: number | null, entries = journal()): string[] {
  return entries
    .filter((entry) => lastApplied === null || entry.when > lastApplied)
    .map((e) => e.tag)
}

export async function checkMigrations(databaseUrl: string): Promise<CheckResult> {
  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 3000 })
  try {
    await client.connect()
    const found = await client.query<{ at: string | null }>(
      "select to_regclass('drizzle.__drizzle_migrations')::text as at",
    )
    let last: number | null = null
    if (found.rows[0]?.at) {
      const result = await client.query<{ last: string | null }>(
        'select max(created_at)::text as last from drizzle.__drizzle_migrations',
      )
      last = result.rows[0]?.last ? Number(result.rows[0].last) : null
    }
    const pending = pendingMigrations(last)
    if (pending.length === 0) return { ok: true, detail: 'Up to date' }
    const first = pending[0] ?? ''
    return {
      ok: false,
      error: `${pending.length} migration${pending.length === 1 ? '' : 's'} not applied (from ${first}). Run pnpm db:migrate.`,
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  } finally {
    await client.end().catch(() => undefined)
  }
}
