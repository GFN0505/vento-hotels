// The seeded chart (spec: "Seeded chart", plan ⚑ 1): the first time a company's ledger is opened
// with finance on (and for a company added later), Vento copies its hotel chart in and maps every
// item that exists then to the chart's account for it. Idempotent: under the company's ledger lock,
// a company that has any account is left as it is. One system event records it.
import { HOTEL_CHART } from '@vento/shared'
import { and, count, eq } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { ledgerAccounts, ledgerMappings } from '../db/schema/ledger.ts'
import { type Company, holdLedger, type Tx } from './context.ts'
import { mappingItems } from './items.ts'

async function hasChart(db: Pick<Database, 'select'>, entityId: string): Promise<boolean> {
  const [row] = await db
    .select({ n: count() })
    .from(ledgerAccounts)
    .where(eq(ledgerAccounts.entityId, entityId))
  return (row?.n ?? 0) > 0
}

export async function seedChartInTx(tx: Tx, organizationId: string, company: Company) {
  await holdLedger(tx, company.id)
  if (await hasChart(tx, company.id)) return false
  const made = await tx
    .insert(ledgerAccounts)
    .values(
      HOTEL_CHART.map((account) => ({
        organizationId,
        entityId: company.id,
        number: account.number,
        name: account.name,
        type: account.type,
        department: account.department ?? null,
        role: account.role ?? null,
      })),
    )
    .returning({ id: ledgerAccounts.id, number: ledgerAccounts.number })
  const byNumber = new Map(made.map((row) => [row.number, row.id]))
  const items = await mappingItems(tx, organizationId, company)
  const rows = items.flatMap((item) => {
    const accountId = byNumber.get(item.defaultNumber)
    return accountId
      ? [
          {
            organizationId,
            entityId: company.id,
            kind: item.kind,
            key: item.key,
            propertyId: item.hotelId,
            accountId,
          },
        ]
      : []
  })
  if (rows.length) await tx.insert(ledgerMappings).values(rows)
  await recordSystemAudit(
    tx,
    organizationId,
    {
      action: 'ledger_chart.seeded',
      entityType: 'entity',
      entityId: company.id,
      after: { companyName: company.name, accounts: made.length, mapped: rows.length },
    },
    'Vento',
  )
  return true
}

// Before any ledger read or write: the chart exists. Reads stay cheap once it does.
export async function ensureChart(
  db: Pick<Database, 'select' | 'transaction'>,
  organizationId: string,
  company: Company,
): Promise<void> {
  if (await hasChart(db, company.id)) return
  await db.transaction((tx) => seedChartInTx(tx, organizationId, company))
}

export async function accountByNumber(
  db: Pick<Database, 'select'>,
  entityId: string,
  number: string,
) {
  const [row] = await db
    .select()
    .from(ledgerAccounts)
    .where(and(eq(ledgerAccounts.entityId, entityId), eq(ledgerAccounts.number, number)))
  return row
}
