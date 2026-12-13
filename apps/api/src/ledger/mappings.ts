// Mapping (spec: "Mapping"): each item a company's hotels record, and the account it posts to.
// Prefilled from the seeded chart when the chart is made; an item with no mapping reads "Not mapped ·
// posts to Suspense" (brick 2 posts it there). A mapping points at an active account of the same
// company of the type the item needs (a tax to a liability, a payment to an asset).
import {
  ACCOUNT_TYPE_LABELS,
  MAPPING_ACCOUNT_TYPE,
  type MappingList,
  type MappingRow,
  type SetMappingInput,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { ledgerAccounts, ledgerMappings } from '../db/schema/ledger.ts'
import type { Access } from '../tenancy/access.ts'
import { accountLabel, loadAccount } from './accounts.ts'
import { ensureChart } from './chart.ts'
import { type Company, holdLedger, loadCompany, requireLedger } from './context.ts'
import {
  accountArchived,
  accountNotFound,
  mappingItemNotFound,
  mappingType,
  SETUP_ONLY,
} from './errors.ts'
import { type MappingItem, mappingItems } from './items.ts'

async function rowsFor(
  db: Pick<Database, 'select'>,
  organizationId: string,
  company: Company,
): Promise<MappingRow[]> {
  const [items, mapped] = await Promise.all([
    mappingItems(db, organizationId, company),
    db
      .select({
        kind: ledgerMappings.kind,
        key: ledgerMappings.key,
        id: ledgerAccounts.id,
        number: ledgerAccounts.number,
        name: ledgerAccounts.name,
        archivedAt: ledgerAccounts.archivedAt,
      })
      .from(ledgerMappings)
      .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerMappings.accountId))
      .where(eq(ledgerMappings.entityId, company.id)),
  ])
  const byItem = new Map(mapped.map((m) => [`${m.kind}|${m.key}`, m]))
  return items.map((item) => {
    const found = byItem.get(`${item.kind}|${item.key}`)
    return {
      kind: item.kind,
      key: item.key,
      label: item.label,
      hotelName: item.hotelName,
      account: found
        ? {
            id: found.id,
            number: found.number,
            name: found.name,
            archived: found.archivedAt !== null,
          }
        : null,
    }
  })
}

export const unmappedCount = (rows: MappingRow[]) =>
  rows.filter((row) => !row.account || row.account.archived).length

export async function listMappings(
  db: Database,
  access: Access,
  input: { entityId: string },
): Promise<MappingList> {
  requireLedger(access)
  const company = await loadCompany(db, access, input.entityId)
  await ensureChart(db, access.organizationId, company)
  const items = await rowsFor(db, access.organizationId, company)
  return { items, unmapped: unmappedCount(items) }
}

export async function companyUnmapped(
  db: Pick<Database, 'select'>,
  organizationId: string,
  company: Company,
): Promise<number> {
  return unmappedCount(await rowsFor(db, organizationId, company))
}

function findItem(items: MappingItem[], kind: string, key: string): MappingItem {
  const item = items.find((i) => i.kind === kind && i.key === key)
  if (!item) throw mappingItemNotFound()
  return item
}

export async function setMapping(
  db: Database,
  access: Access,
  input: SetMappingInput,
): Promise<MappingRow> {
  requireLedger(access, 'ledger.setup', SETUP_ONLY)
  const company = await loadCompany(db, access, input.entityId)
  await ensureChart(db, access.organizationId, company)
  const { row: account } = await loadAccount(db, access, input.accountId)
  if (account.entityId !== company.id) throw accountNotFound()
  if (account.archivedAt) throw accountArchived(accountLabel(account))
  const items = await mappingItems(db, access.organizationId, company)
  const item = findItem(items, input.kind, input.key)
  const needs = MAPPING_ACCOUNT_TYPE[item.kind]
  if (account.type !== needs) {
    throw mappingType(item.label, ACCOUNT_TYPE_LABELS[needs].toLowerCase())
  }
  await db.transaction(async (tx) => {
    await holdLedger(tx, company.id)
    const [before] = await tx
      .select({ accountId: ledgerMappings.accountId, number: ledgerAccounts.number })
      .from(ledgerMappings)
      .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerMappings.accountId))
      .where(
        and(
          eq(ledgerMappings.entityId, company.id),
          eq(ledgerMappings.kind, item.kind),
          eq(ledgerMappings.key, item.key),
        ),
      )
    if (before?.accountId === account.id) return
    await tx
      .insert(ledgerMappings)
      .values({
        organizationId: access.organizationId,
        entityId: company.id,
        kind: item.kind,
        key: item.key,
        propertyId: item.hotelId,
        accountId: account.id,
      })
      .onConflictDoUpdate({
        target: [ledgerMappings.entityId, ledgerMappings.kind, ledgerMappings.key],
        set: { accountId: account.id, updatedAt: new Date() },
      })
    await recordAudit(tx, access, {
      action: 'ledger_mapping.updated',
      entityType: 'ledger_mapping',
      entityId: company.id,
      before: { kind: item.kind, item: item.label, account: before?.number ?? null },
      after: {
        kind: item.kind,
        item: item.label,
        hotelName: item.hotelName,
        account: account.number,
        accountName: account.name,
        companyName: company.name,
      },
    })
  })
  const rows = await rowsFor(db, access.organizationId, company)
  return findRow(rows, item)
}

function findRow(rows: MappingRow[], item: MappingItem): MappingRow {
  const row = rows.find((r) => r.kind === item.kind && r.key === item.key)
  if (!row) throw mappingItemNotFound()
  return row
}
