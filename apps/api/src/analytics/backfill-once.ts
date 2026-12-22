// Once, after deploying Stage 6 brick 1: brings every version 1 day close to version 2 (room revenue
// and channels; on the books stays null), in every group:
//   node --env-file=../../.env src/analytics/backfill-once.ts   (from apps/api)
// Safe to run twice and in production: it reads dated rows and only rewrites version 1 closes.
import { createDatabase } from '../db/client.ts'
import { backfillFiguresV2 } from './backfill.ts'

async function main() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set. Run with --env-file=../../.env')
  const { db, close } = createDatabase(url, { max: 1 })
  try {
    const groups = await backfillFiguresV2(db)
    for (const { organizationId, count } of groups) {
      console.log(
        `✓ ${organizationId}: ${count} day close${count === 1 ? '' : 's'} to figures version 2`,
      )
    }
    if (groups.length === 0) console.log('✓ No version 1 day closes: nothing to do')
  } finally {
    await close()
  }
}

await main()
