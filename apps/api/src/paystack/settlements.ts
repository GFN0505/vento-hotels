// Paystack's settlements (spec: "Matching and settlements"): `paystack.settlements.sync` fetches each
// active connection's payouts daily at 06:00, and before matching runs for an account a connection
// pays into; they're stored once per Paystack settlement id. Matching (brick 11) then sets aside a
// bank line on the pays-into account equal to a settlement's net total, dated 0 to window days
// after it, as a Paystack settlement (paystackDays feeds brick 11's settlement rule).
import { addDays, calendarDateIn } from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import {
  type ConnectionRow,
  paymentProviderConnections,
  providerSettlements,
} from '../db/schema/paystack.ts'
import { properties } from '../db/schema/tenancy.ts'
import type { Reader } from '../folios/context.ts'
import { settingsFor } from '../matching/context.ts'
import type { TerminalDay } from '../matching/rules.ts'
import { logger } from '../observability/log.ts'
import { type PaystackDeps, providerFor } from './context.ts'

const LOOK_BACK_DAYS = 14

export async function syncConnection(deps: PaystackDeps, connection: ConnectionRow) {
  const since = addDays(calendarDateIn('Africa/Lagos'), -LOOK_BACK_DAYS)
  const list = await providerFor(deps.payments, connection).listSettlements(since)
  for (const s of list) {
    await deps.db
      .insert(providerSettlements)
      .values({
        organizationId: connection.organizationId,
        connectionId: connection.id,
        providerSettlementId: s.id,
        settledOn: s.settledOn,
        netTotal: s.netTotal,
        status: s.status,
      })
      .onConflictDoUpdate({
        target: [providerSettlements.connectionId, providerSettlements.providerSettlementId],
        set: { status: s.status, netTotal: s.netTotal, settledOn: s.settledOn },
      })
  }
  return list.length
}

// Every active connection (the daily job), or those paying into these accounts (before matching).
export async function syncSettlements(
  deps: PaystackDeps,
  scope: { organizationId: string; accountIds?: readonly string[] } | null = null,
) {
  const rows = await deps.db
    .select()
    .from(paymentProviderConnections)
    .where(
      and(
        eq(paymentProviderConnections.status, 'active'),
        scope ? eq(paymentProviderConnections.organizationId, scope.organizationId) : undefined,
        scope?.accountIds?.length
          ? inArray(paymentProviderConnections.paysIntoBankAccountId, [...scope.accountIds])
          : undefined,
      ),
    )
  let count = 0
  for (const connection of rows) {
    try {
      count += await syncConnection(deps, connection)
    } catch (error) {
      // Paystack down: the next run (or the next import) fetches them.
      logger.warn({ err: error, connectionId: connection.id }, 'Paystack settlements not fetched')
    }
  }
  return count
}

// Settlements on these accounts not yet set aside, as brick 11's settlement days.
export async function paystackDays(
  db: Reader,
  organizationId: string,
  accountIds: readonly string[],
): Promise<TerminalDay[]> {
  if (accountIds.length === 0) return []
  const rows = await db
    .select({
      id: providerSettlements.id,
      settledOn: providerSettlements.settledOn,
      netTotal: providerSettlements.netTotal,
      bankAccountId: paymentProviderConnections.paysIntoBankAccountId,
      propertyId: sql<string>`(select p.id from ${properties} p where p.entity_id = ${paymentProviderConnections.entityId} and p.archived_at is null order by p.name limit 1)`,
    })
    .from(providerSettlements)
    .innerJoin(
      paymentProviderConnections,
      eq(paymentProviderConnections.id, providerSettlements.connectionId),
    )
    .where(
      and(
        eq(providerSettlements.organizationId, organizationId),
        inArray(paymentProviderConnections.paysIntoBankAccountId, [...accountIds]),
        sql`not exists (select 1 from statement_line_set_asides s
          where s.provider_settlement_id = ${providerSettlements.id} and s.released_at is null)`,
      ),
    )
  const live = rows.filter((row) => row.propertyId)
  const settings = await settingsFor(
    db,
    live.map((row) => row.propertyId),
  )
  return live.map((row) => ({
    posTerminalId: row.id,
    bankAccountId: row.bankAccountId,
    propertyId: row.propertyId,
    label: 'Paystack settlement',
    date: row.settledOn,
    total: row.netTotal,
    windowDays: settings.get(row.propertyId)?.dateWindowDays ?? 2,
  }))
}

// Before a statement import: a quick refresh, at most once every 5 minutes per group and never more
// than 3 seconds of the import's time (a slow Paystack carries on in the background; the daily
// sync and the next import catch up).
const recentSync = new Map<string, number>()
const SYNC_EVERY_MS = 5 * 60 * 1000
const SYNC_WAIT_MS = 3000

export async function syncBeforeImport(deps: PaystackDeps, organizationId: string) {
  const last = recentSync.get(organizationId) ?? 0
  if (Date.now() - last < SYNC_EVERY_MS) return
  recentSync.set(organizationId, Date.now())
  const sync = syncSettlements(deps, { organizationId }).catch(() => 0)
  await Promise.race([sync, new Promise((resolve) => setTimeout(resolve, SYNC_WAIT_MS))])
}
