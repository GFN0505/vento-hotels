// Months (spec: "Months"): per company, `open → locked`; a month with no row is open. Finance locks
// (`period.lock`) after review; only the owner reopens, with a reason (exception `period_reopened`).
// Locks go in order: a month can't be locked while an earlier month with journals is open, or while
// a journal dated in it waits for approval; a month can't be reopened while a later one is locked.
// Nothing can be dated in or before the latest locked month (so a lock also closes the months before
// the ledger began).
import {
  addMonths,
  type MonthList,
  type MonthRow,
  monthFirstDay,
  monthLabel,
  monthLastDay,
  monthOf,
} from '@vento/shared'
import { and, desc, eq, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { ledgerPeriods } from '../db/schema/ledger.ts'
import type { Access } from '../tenancy/access.ts'
import { ensureChart } from './chart.ts'
import { holdLedger, loadCompany, type Reader, requireLedger, toIso } from './context.ts'
import {
  LOCK_ONLY,
  monthAlready,
  monthFuture,
  monthLocked,
  monthOrder,
  monthPending,
  ownerOnly,
} from './errors.ts'

// The latest locked month of a company (YYYY-MM), if any.
export async function lockedThrough(
  db: Pick<Database, 'select'>,
  entityId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ month: ledgerPeriods.month })
    .from(ledgerPeriods)
    .where(and(eq(ledgerPeriods.entityId, entityId), eq(ledgerPeriods.status, 'locked')))
    .orderBy(desc(ledgerPeriods.month))
    .limit(1)
  return row?.month ?? null
}

// A journal, reversal or opening balance dated `date` needs its month open (checked when drafted
// and again when posted, under the company's ledger lock).
export async function requireOpenDate(
  db: Pick<Database, 'select'>,
  entityId: string,
  date: string,
): Promise<void> {
  const through = await lockedThrough(db, entityId)
  if (through && monthOf(date) <= through) throw monthLocked(monthOf(date))
}

// Journals waiting for an approval that is still open (a lapsed one sends its journal back to draft).
export const WAITING = sql`j.status = 'pending_approval' and exists (
  select 1 from approvals a where a.id = j.approval_id and a.status = 'pending' and a.expires_at > now())`

type Activity = { month: string; journals: number; waiting: number }

async function activity(db: Reader, entityId: string): Promise<Activity[]> {
  const result = await db.execute<Activity>(sql`
    select to_char(j.date, 'YYYY-MM') as month,
      count(*) filter (where j.status = 'posted')::int as journals,
      count(*) filter (where ${WAITING})::int as waiting
    from ledger_journals j
    where j.entity_id = ${entityId}::uuid and j.status in ('posted', 'pending_approval')
    group by 1
  `)
  return result.rows
}

async function periodRows(db: Pick<Database, 'select'>, entityId: string) {
  return db.select().from(ledgerPeriods).where(eq(ledgerPeriods.entityId, entityId))
}

function rowOf(
  month: string,
  period: typeof ledgerPeriods.$inferSelect | undefined,
  act: Activity | undefined,
): MonthRow {
  return {
    month,
    status: period?.status ?? 'open',
    journals: act?.journals ?? 0,
    waiting: act?.waiting ?? 0,
    lockedByName: period?.status === 'locked' ? period.lockedByName : null,
    lockedAt: period?.status === 'locked' ? toIso(period.lockedAt) : null,
    reopenedByName: period?.reopenedByName ?? null,
    reopenedAt: toIso(period?.reopenedAt ?? null),
    reopenReason: period?.reopenReason ?? null,
  }
}

// The company's months, newest first: from the earliest with a journal or a row to the current one.
export async function listMonths(
  db: Database,
  access: Access,
  input: { entityId: string },
): Promise<MonthList> {
  requireLedger(access)
  const company = await loadCompany(db, access, input.entityId)
  await ensureChart(db, access.organizationId, company)
  const [periods, acts] = await Promise.all([periodRows(db, company.id), activity(db, company.id)])
  const current = monthOf(company.latestDate)
  const known = [...periods.map((p) => p.month), ...acts.map((a) => a.month), current].sort()
  const first = known[0] ?? current
  const last = known[known.length - 1] ?? current
  const items: MonthRow[] = []
  for (let m = last; m >= first; m = addMonths(m, -1)) {
    items.push(
      rowOf(
        m,
        periods.find((p) => p.month === m),
        acts.find((a) => a.month === m),
      ),
    )
  }
  return { items }
}

async function monthRow(db: Database, entityId: string, month: string): Promise<MonthRow> {
  const [period] = await db
    .select()
    .from(ledgerPeriods)
    .where(and(eq(ledgerPeriods.entityId, entityId), eq(ledgerPeriods.month, month)))
  const acts = await activity(db, entityId)
  return rowOf(
    month,
    period,
    acts.find((a) => a.month === month),
  )
}

export async function lockMonth(
  db: Database,
  access: Access,
  input: { entityId: string; month: string },
): Promise<MonthRow> {
  requireLedger(access, 'period.lock', LOCK_ONLY)
  const company = await loadCompany(db, access, input.entityId)
  await ensureChart(db, access.organizationId, company)
  const month = input.month
  if (month > monthOf(company.latestDate)) throw monthFuture(month)
  await db.transaction(async (tx) => {
    await holdLedger(tx, company.id)
    const periods = await periodRows(tx, company.id)
    const own = periods.find((p) => p.month === month)
    if (own?.status === 'locked') throw monthAlready(month, 'locked')
    const acts = await activity(tx, company.id)
    const locked = new Set(periods.filter((p) => p.status === 'locked').map((p) => p.month))
    // The earliest open month with journals before this one must be locked first.
    const openBefore = acts
      .filter((a) => a.month < month && a.journals + a.waiting > 0 && !locked.has(a.month))
      .map((a) => a.month)
      .sort()[0]
    if (openBefore) throw monthOrder(openBefore, 'lock')
    const waiting = acts.find((a) => a.month === month)?.waiting ?? 0
    if (waiting > 0) throw monthPending(month, waiting)
    const now = new Date()
    const values = {
      status: 'locked' as const,
      lockedAt: now,
      lockedByMemberId: access.memberId,
      lockedByName: access.userName,
      updatedAt: now,
    }
    if (own) {
      await tx.update(ledgerPeriods).set(values).where(eq(ledgerPeriods.id, own.id))
    } else {
      await tx.insert(ledgerPeriods).values({
        organizationId: access.organizationId,
        entityId: company.id,
        month,
        ...values,
      })
    }
    await recordAudit(tx, access, {
      action: 'period.locked',
      entityType: 'ledger_period',
      entityId: company.id,
      before: { month, status: 'open' },
      after: {
        entityId: company.id,
        companyName: company.name,
        month,
        monthLabel: monthLabel(month),
        status: 'locked',
        from: monthFirstDay(month),
        to: monthLastDay(month),
      },
    })
  })
  return monthRow(db, company.id, month)
}

export async function reopenMonth(
  db: Database,
  access: Access,
  input: { entityId: string; month: string; reason: string },
): Promise<MonthRow> {
  requireLedger(access, 'period.lock', LOCK_ONLY)
  // Reopening is the owner's alone (plan, "Controls this stage adds").
  if (access.role !== 'owner') throw ownerOnly()
  const company = await loadCompany(db, access, input.entityId)
  const month = input.month
  const reason = input.reason.trim()
  await db.transaction(async (tx) => {
    await holdLedger(tx, company.id)
    const periods = await periodRows(tx, company.id)
    const own = periods.find((p) => p.month === month)
    if (own?.status !== 'locked') throw monthAlready(month, 'open')
    const later = periods
      .filter((p) => p.status === 'locked' && p.month > month)
      .map((p) => p.month)
      .sort()
      .reverse()[0]
    if (later) throw monthOrder(later, 'reopen')
    const now = new Date()
    await tx
      .update(ledgerPeriods)
      .set({
        status: 'open',
        reopenedAt: now,
        reopenedByMemberId: access.memberId,
        reopenedByName: access.userName,
        reopenReason: reason,
        updatedAt: now,
      })
      .where(eq(ledgerPeriods.id, own.id))
    await recordAudit(tx, access, {
      action: 'period.reopened',
      entityType: 'ledger_period',
      entityId: company.id,
      reason,
      before: { month, status: 'locked', lockedByName: own.lockedByName },
      after: {
        // Company-only exception (plan ⚑ 3): the company section of the next owner's report.
        exception: 'period_reopened',
        entityId: company.id,
        companyName: company.name,
        month,
        monthLabel: monthLabel(month),
        status: 'open',
        lockedByName: own.lockedByName,
      },
    })
  })
  return monthRow(db, company.id, month)
}
