// The `night_audit.run` job (one per run): post, then roll. The run is the server's from the moment
// it starts: closing the browser or a power cut on the desk PC changes nothing. pg-boss retries it
// (10 s, 30 s, 90 s); on the last failure, a reconciliation failure, or a worker that stopped (the
// run seen idle for 10 minutes), the run is `interrupted` and anyone with night_audit.run resumes it.
// Without a queue (tests, a server with jobs off) the run is worked inline.
import { and, eq, inArray } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { members, users } from '../db/schema/auth.ts'
import { nightAuditRuns } from '../db/schema/night-audit.ts'
import { hotelBrand } from '../email/brand.ts'
import { nightAuditStoppedEmail } from '../email/hotel-ops.ts'
import type { JobQueue } from '../jobs/queue.ts'
import { queuePostDay } from '../ledger/jobs.ts'
import { notifyInEvent } from '../notifications/notify.ts'
import { reportError } from '../observability/errors.ts'
import type { EmailProvider } from '../providers/email.ts'
import { fromHotel, hotelSender } from '../tenancy/email-sender.ts'
import { type AuditDb, type RunRow, starterAccess } from './context.ts'
import { STALE_MS } from './guard.ts'
import { postPass } from './post.ts'
import { roll, StillToPost } from './roll.ts'

export type AuditDeps = {
  db: AuditDb
  queue?: JobQueue | undefined
  email?: EmailProvider | undefined
  // NIGHT_AUDIT_ANY_TIME: development and browser tests only (refused in production).
  anyTime?: boolean | undefined
  // VENTO_ALL_FEATURES: whether `finance` is on reads the modules as the API does.
  allFeatures?: boolean | undefined
  // For the link in "night audit stopped" emails.
  webOrigin?: string | undefined
}

export const isStale = (run: Pick<RunRow, 'status' | 'updatedAt'>, now = new Date()) =>
  run.status === 'posting' && now.getTime() - run.updatedAt.getTime() > STALE_MS

const errorCodeOf = (error: unknown) => {
  const data = (error as { data?: { code?: unknown } }).data
  return typeof data?.code === 'string' ? data.code : 'JOB_FAILED'
}

export async function markInterrupted(db: AuditDb, run: RunRow, code: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(nightAuditRuns)
      .where(eq(nightAuditRuns.id, run.id))
      .for('update')
    if (!row || row.status === 'completed') return
    await tx
      .update(nightAuditRuns)
      .set({
        status: 'interrupted',
        errorCode: code,
        version: row.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(nightAuditRuns.id, run.id))
    await recordAudit(tx, await starterAccess(tx, row), {
      action: 'night_audit.interrupted',
      entityType: 'night_audit_run',
      entityId: row.id,
      propertyId: row.propertyId,
      businessDate: row.businessDate,
      after: {
        step: row.step,
        staysDone: row.staysDone,
        staysTotal: row.staysTotal,
        errorCode: code,
        via: 'night_audit_job',
      },
    })
    // Stage 2 brick 6: the GM and owner see it in the bell, whoever started the run (once, even if
    // a stopped run is marked again).
    if (row.status === 'interrupted') return
    await notifyInEvent(tx, {
      organizationId: row.organizationId,
      propertyId: row.propertyId,
      eventKey: `${row.id}:${row.version + 1}`,
      subject: {
        kind: 'night_audit_stopped',
        businessDate: row.businessDate,
        reason: code === 'DAY_CLOSE_NOT_BALANCED' ? 'not_balanced' : 'failed',
      },
    })
  })
}

// The hotel's finance members and owners, told when the day's figures don't reconcile.
async function tellFinance(deps: AuditDeps, run: RunRow, message: string) {
  if (!deps.email) return
  const people = await deps.db
    .select({ email: users.email })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(members.organizationId, run.organizationId),
        inArray(members.role, ['finance', 'owner']),
      ),
    )
  // About one hotel, so from its name and own address (decision 0049), in its look.
  const hotel = await hotelSender(deps.db, run.organizationId, run.propertyId)
  const brand = await hotelBrand(deps.db, run.organizationId, run.propertyId)
  const email = nightAuditStoppedEmail({
    brand,
    hotelName: hotel?.name ?? 'your hotel',
    businessDate: run.businessDate,
    message,
    link: deps.webOrigin ? `${deps.webOrigin}/night-audit?hotel=${run.propertyId}` : null,
  })
  for (const person of people) {
    await deps.email.send({ to: person.email, ...email, ...(hotel ? fromHotel(hotel) : {}) })
  }
}

export async function runNightAudit(
  deps: AuditDeps,
  runId: string,
  options: { final?: boolean; now?: Date } = {},
): Promise<void> {
  const [run] = await deps.db.select().from(nightAuditRuns).where(eq(nightAuditRuns.id, runId))
  if (!run || run.status === 'completed') return
  const access = await starterAccess(deps.db, run)
  try {
    for (let attempt = 0; ; attempt++) {
      await postPass(deps.db, access, run)
      await deps.db
        .update(nightAuditRuns)
        .set({ step: 'closing', updatedAt: new Date() })
        .where(eq(nightAuditRuns.id, run.id))
      try {
        const closed = await roll(deps.db, access, run, options.now)
        if (closed) {
          await queueOwnerReport(deps, closed.dayCloseId)
          // Stage 5 brick 2: the day's journal, after the roll committed (decision 0040).
          await queuePostDay(
            deps.db,
            deps.queue,
            {
              organizationId: run.organizationId,
              propertyId: run.propertyId,
              businessDate: run.businessDate,
            },
            { allFeatures: deps.allFeatures },
          )
        }
        return
      } catch (error) {
        // A walk-in or check-in that slipped in before the run: post it, then roll again.
        if (!(error instanceof StillToPost) || attempt >= 2) throw error
      }
    }
  } catch (error) {
    const code = errorCodeOf(error)
    if (code === 'DAY_CLOSE_NOT_BALANCED') {
      await markInterrupted(deps.db, run, code)
      await tellFinance(deps, run, (error as Error).message).catch((e: unknown) =>
        reportError(e, 'night_audit.email'),
      )
      return
    }
    reportError(error, `night_audit.run ${run.organizationId} ${run.propertyId} ${run.id}`)
    if (options.final ?? true) await markInterrupted(deps.db, run, code)
    throw error
  }
}

// Brick 16: the owner's daily report, once the day close has committed. Queued only: a report
// problem never touches the close (without a queue, as in tests, nothing is sent). If queueing
// fails, the owner_report.sweep job finds the close unsent and queues it.
async function queueOwnerReport(deps: AuditDeps, dayCloseId: string) {
  await deps.queue
    ?.send('owner_report.send', { dayCloseId })
    .catch((error: unknown) => reportError(error, 'owner_report.queue'))
}

// Queues the run's job, or works it inline without a queue (its failure is already recorded).
export async function kickRun(deps: AuditDeps, runId: string) {
  if (deps.queue) {
    await deps.queue.send('night_audit.run', { runId })
    return
  }
  await runNightAudit(deps, runId).catch(() => undefined)
}
