// The ledger's jobs (spec: "Behind the scenes"). `ledger.post-day` posts one hotel's closed date,
// first catching up its unposted closed dates of the week before (oldest first);
// failures throw so pg-boss retries with backoff. Queueing is after the roll's commit and only with
// `finance` on, and never fails the audit (a queue problem is reported, not raised).
import { addDays } from '@vento/shared'
import type { Database } from '../db/client.ts'
import type { JobQueue } from '../jobs/queue.ts'
import { reportError } from '../observability/errors.ts'
import { backfillLedger } from './backfill.ts'
import type { Day } from './day-rows.ts'
import { financeOn, type PostOptions } from './post-day.ts'

// How far back a night's job looks for its hotel's unposted dates: a failed job's date is caught up
// the next night without rescanning since go-live. Older gaps (a month locked longer, a missing
// invoice prefix) post through ledger.backfill, which runs when a month reopens or finance is
// switched on.
export const CATCH_UP_DAYS = 7

export async function postDayJob(db: Database, day: Day, options: PostOptions = {}) {
  return backfillLedger(
    db,
    {
      organizationId: day.organizationId,
      propertyId: day.propertyId,
      through: day.businessDate,
      after: addDays(day.businessDate, -CATCH_UP_DAYS),
    },
    { ...options, record: false },
  )
}

export async function queuePostDay(
  db: Pick<Database, 'select'>,
  queue: JobQueue | undefined,
  day: Day,
  options: PostOptions = {},
): Promise<boolean> {
  if (!queue) return false
  try {
    if (!(await financeOn(db, day.organizationId, options))) return false
    await queue.send('ledger.post-day', day)
    return true
  } catch (error) {
    reportError(error, 'ledger.post-day.queue')
    return false
  }
}

export async function queueBackfill(
  queue: JobQueue | undefined,
  scope: { organizationId: string; entityId?: string },
): Promise<void> {
  await queue?.send('ledger.backfill', scope).catch((error: unknown) => {
    reportError(error, 'ledger.backfill.queue')
  })
}
