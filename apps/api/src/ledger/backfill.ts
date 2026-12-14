// Backfill (spec: "Backfill"): every closed business date not yet in a ledger, oldest first, per
// hotel, each posted by postDay (so a date already posted is skipped and a locked month is named
// once). The `ledger.backfill` job runs it for a group when `finance` is switched on, for a company
// when the owner reopens one of its months, and for the demo; `ledger.post-day` runs it for one
// hotel up to the date just closed, so a date a failed job left behind is caught up the next night.
import { ledgerDateLabel } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import {
  financeOn,
  NIGHT_AUDIT_ACTOR,
  type PostDayResult,
  type PostOptions,
  postDay,
} from './post-day.ts'

export type BackfillScope = {
  organizationId: string
  entityId?: string | undefined
  propertyId?: string | undefined
  // The last business date to post (the date just closed, for ledger.post-day).
  through?: string | undefined
  // Only dates after this one (ledger.post-day's catch-up window; the backfill scans everything).
  after?: string | undefined
}

type Waiting = {
  entity_id: string
  entity_name: string
  property_id: string
  business_date: string
}

// Closed dates with no night audit journal in their company's ledger, after the company's opening
// balances, oldest first.
async function waiting(db: Database, scope: BackfillScope): Promise<Waiting[]> {
  const result = await db.execute<Waiting>(sql`
    select dc.entity_id, dc.entity_name, dc.property_id, dc.business_date::text as business_date
    from day_closes dc
    where dc.organization_id = ${scope.organizationId}::uuid
      ${scope.entityId ? sql`and dc.entity_id = ${scope.entityId}::uuid` : sql``}
      ${scope.propertyId ? sql`and dc.property_id = ${scope.propertyId}::uuid` : sql``}
      ${scope.through ? sql`and dc.business_date <= ${scope.through}::date` : sql``}
      ${scope.after ? sql`and dc.business_date > ${scope.after}::date` : sql``}
      -- Days the opening balances already hold are never posted.
      and not exists (
        select 1 from ledger_journals o
        where o.entity_id = dc.entity_id and o.source = 'opening' and o.status = 'posted'
          and o.date >= dc.business_date)
      and not exists (
        select 1 from ledger_journals j
        where j.entity_id = dc.entity_id and j.property_id = dc.property_id
          and j.business_date = dc.business_date and j.source = 'night_audit')
    order by dc.business_date, dc.property_id
  `)
  return result.rows
}

export type BackfillResult = { posted: number; blocked: number; results: PostDayResult[] }

export async function backfillLedger(
  db: Database,
  scope: BackfillScope,
  options: PostOptions & { record?: boolean } = {},
): Promise<BackfillResult> {
  if (!(await financeOn(db, scope.organizationId, options))) {
    return { posted: 0, blocked: 0, results: [] }
  }
  const results: PostDayResult[] = []
  const byCompany = new Map<string, { name: string; dates: string[] }>()
  for (const row of await waiting(db, scope)) {
    const result = await postDay(
      db,
      {
        organizationId: scope.organizationId,
        propertyId: row.property_id,
        businessDate: row.business_date,
      },
      options,
    )
    results.push(result)
    if (result.status !== 'posted') continue
    const company = byCompany.get(row.entity_id) ?? { name: row.entity_name, dates: [] }
    company.dates.push(row.business_date)
    byCompany.set(row.entity_id, company)
  }
  if (options.record ?? true) {
    for (const [entityId, company] of byCompany) {
      const dates = [...company.dates].sort()
      const from = dates[0] ?? ''
      const to = dates.at(-1) ?? ''
      await recordAudit(
        db,
        {
          organizationId: scope.organizationId,
          userId: '',
          memberId: '',
          userName: NIGHT_AUDIT_ACTOR,
        },
        {
          action: 'ledger.backfilled',
          entityType: 'entity',
          entityId,
          after: {
            entityId,
            companyName: company.name,
            from,
            to,
            fromLabel: ledgerDateLabel(from),
            toLabel: ledgerDateLabel(to),
            journals: dates.length,
          },
        },
      )
    }
  }
  return {
    posted: results.filter((r) => r.status === 'posted').length,
    blocked: results.filter((r) => r.status === 'blocked').length,
    results,
  }
}
