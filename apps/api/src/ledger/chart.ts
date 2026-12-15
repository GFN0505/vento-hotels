// The seeded chart (spec: "Seeded chart", plan ⚑ 1): the first time a company's ledger is opened
// with finance on (and for a company added later), Vento copies its hotel chart in and maps every
// item that exists then to the chart's account for it. Idempotent: under the company's ledger lock,
// a company that has any account is left as it is. One system event records it.
import {
  DEFAULT_CONTROL_ACCOUNTS,
  DEFAULT_PAYROLL_COST_ACCOUNTS,
  DEFAULT_PAYROLL_PAYABLE_ACCOUNTS,
  DEFAULT_STOCK_ACCOUNTS,
  HOTEL_CHART,
  PAYABLES_CONTROLS,
  PAYROLL_COST_KEYS,
  PAYROLL_PAYABLE_KEYS,
  STOCK_CATEGORIES,
} from '@vento/shared'
import { and, count, eq, isNull } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { auditEvents } from '../db/schema/governance.ts'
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

// Stage 5 brick 3 added WHT receivable as a mapping item. A chart seeded before it gets the item
// mapped to its 1240 WHT receivable once (one system event records it), so WHT doesn't land in
// Suspense for companies that never touched the account; a mapping someone later changes stays.
// Done here rather than in the migration because the enum value it needs is added in that same
// migration's transaction.
const WHT_MAPPED = 'ledger_mapping.wht_receivable_added'

// Companies already seen mapped (or audited as done) by this process: once true it stays true (the
// audit event is append-only), so the audit lookup runs once per company per process, not on every
// ledger read.
const whtDone = new Set<string>()

async function whtMapped(db: Pick<Database, 'select'>, entityId: string): Promise<boolean> {
  if (whtDone.has(entityId)) return true
  const found = await whtMappedNow(db, entityId)
  if (found) whtDone.add(entityId)
  return found
}

async function whtMappedNow(db: Pick<Database, 'select'>, entityId: string): Promise<boolean> {
  const [mapped] = await db
    .select({ id: ledgerMappings.id })
    .from(ledgerMappings)
    .where(and(eq(ledgerMappings.entityId, entityId), eq(ledgerMappings.kind, 'wht_receivable')))
    .limit(1)
  if (mapped) return true
  const [seen] = await db
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(and(eq(auditEvents.action, WHT_MAPPED), eq(auditEvents.entityId, entityId)))
    .limit(1)
  return Boolean(seen)
}

async function mapWhtInTx(tx: Tx, organizationId: string, company: Company) {
  await holdLedger(tx, company.id)
  if (await whtMapped(tx, company.id)) return
  const [account] = await tx
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(
      and(
        eq(ledgerAccounts.entityId, company.id),
        eq(ledgerAccounts.number, DEFAULT_CONTROL_ACCOUNTS.wht_receivable),
        eq(ledgerAccounts.type, 'asset'),
        isNull(ledgerAccounts.archivedAt),
      ),
    )
  if (account) {
    await tx.insert(ledgerMappings).values({
      organizationId,
      entityId: company.id,
      kind: 'wht_receivable',
      key: '',
      propertyId: null,
      accountId: account.id,
    })
  }
  await recordSystemAudit(
    tx,
    organizationId,
    {
      action: WHT_MAPPED,
      entityType: 'entity',
      entityId: company.id,
      after: { companyName: company.name, mapped: Boolean(account) },
    },
    'Vento',
  )
}

// Stage 5 brick 6 added the payables controls. A chart seeded before it gets, once, the two new
// accounts (6160 Cash over and short, 3030 Opening balance equity) where their numbers are free, and
// each control mapped to its default account where that account exists with the right type and
// nothing maps the control yet. One system event records it; a mapping someone later changes stays.
const PAYABLES_MAPPED = 'ledger_mapping.payables_added'
const payablesDone = new Set<string>()

async function payablesMapped(db: Pick<Database, 'select'>, entityId: string): Promise<boolean> {
  if (payablesDone.has(entityId)) return true
  const [seen] = await db
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(and(eq(auditEvents.action, PAYABLES_MAPPED), eq(auditEvents.entityId, entityId)))
    .limit(1)
  if (seen) payablesDone.add(entityId)
  return Boolean(seen)
}

export async function mapPayablesInTx(tx: Tx, organizationId: string, company: Company) {
  await holdLedger(tx, company.id)
  if (await payablesMapped(tx, company.id)) return
  const existing = await tx
    .select({
      id: ledgerAccounts.id,
      number: ledgerAccounts.number,
      type: ledgerAccounts.type,
      archivedAt: ledgerAccounts.archivedAt,
    })
    .from(ledgerAccounts)
    .where(eq(ledgerAccounts.entityId, company.id))
  const byNumber = new Map(existing.map((a) => [a.number, a]))
  const added: string[] = []
  for (const number of ['6160', '3030']) {
    const seeded = HOTEL_CHART.find((a) => a.number === number)
    if (!seeded || byNumber.has(number)) continue
    const [made] = await tx
      .insert(ledgerAccounts)
      .values({
        organizationId,
        entityId: company.id,
        number,
        name: seeded.name,
        type: seeded.type,
        department: seeded.department ?? null,
      })
      .onConflictDoNothing()
      .returning({
        id: ledgerAccounts.id,
        number: ledgerAccounts.number,
        type: ledgerAccounts.type,
      })
    if (made) {
      byNumber.set(number, { ...made, archivedAt: null })
      added.push(number)
    }
  }
  const mapped = await tx
    .select({ kind: ledgerMappings.kind })
    .from(ledgerMappings)
    .where(eq(ledgerMappings.entityId, company.id))
  const have = new Set(mapped.map((m) => m.kind))
  const rows = PAYABLES_CONTROLS.flatMap((kind) => {
    const account = byNumber.get(DEFAULT_CONTROL_ACCOUNTS[kind])
    const type = HOTEL_CHART.find((a) => a.number === DEFAULT_CONTROL_ACCOUNTS[kind])?.type
    if (have.has(kind) || !account || account.archivedAt || account.type !== type) return []
    return [
      {
        organizationId,
        entityId: company.id,
        kind,
        key: '',
        propertyId: null,
        accountId: account.id,
      },
    ]
  })
  if (rows.length) await tx.insert(ledgerMappings).values(rows)
  await recordSystemAudit(
    tx,
    organizationId,
    {
      action: PAYABLES_MAPPED,
      entityType: 'entity',
      entityId: company.id,
      after: { companyName: company.name, accountsAdded: added, mapped: rows.map((r) => r.kind) },
    },
    'Vento',
  )
}

// Stage 5 brick 9 added each stock category's stock and cost accounts as mapping items. A chart
// seeded before it gets, once, each one mapped to its default account where that account exists
// active with the right type and nothing maps the item yet. One system event records it; a mapping
// someone later changes stays.
const STOCK_MAPPED = 'ledger_mapping.stock_added'
const stockDone = new Set<string>()

async function stockMapped(db: Pick<Database, 'select'>, entityId: string): Promise<boolean> {
  if (stockDone.has(entityId)) return true
  const [seen] = await db
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(and(eq(auditEvents.action, STOCK_MAPPED), eq(auditEvents.entityId, entityId)))
    .limit(1)
  if (seen) stockDone.add(entityId)
  return Boolean(seen)
}

export async function mapStockInTx(tx: Tx, organizationId: string, company: Company) {
  await holdLedger(tx, company.id)
  if (await stockMapped(tx, company.id)) return
  const existing = await tx
    .select({
      id: ledgerAccounts.id,
      number: ledgerAccounts.number,
      type: ledgerAccounts.type,
      archivedAt: ledgerAccounts.archivedAt,
    })
    .from(ledgerAccounts)
    .where(eq(ledgerAccounts.entityId, company.id))
  const byNumber = new Map(existing.map((a) => [a.number, a]))
  const mapped = await tx
    .select({ kind: ledgerMappings.kind, key: ledgerMappings.key })
    .from(ledgerMappings)
    .where(eq(ledgerMappings.entityId, company.id))
  const have = new Set(mapped.map((m) => `${m.kind}|${m.key}`))
  const rows = STOCK_CATEGORIES.flatMap((category) =>
    (['stock', 'stock_cost'] as const).flatMap((kind) => {
      const number = DEFAULT_STOCK_ACCOUNTS[category][kind === 'stock' ? 'stock' : 'cost']
      const account = byNumber.get(number)
      const type = kind === 'stock' ? 'asset' : 'expense'
      if (have.has(`${kind}|${category}`) || !account || account.archivedAt) return []
      if (account.type !== type) return []
      return [
        {
          organizationId,
          entityId: company.id,
          kind,
          key: category,
          propertyId: null,
          accountId: account.id,
        },
      ]
    }),
  )
  if (rows.length) await tx.insert(ledgerMappings).values(rows)
  await recordSystemAudit(
    tx,
    organizationId,
    {
      action: STOCK_MAPPED,
      entityType: 'entity',
      entityId: company.id,
      after: { companyName: company.name, mapped: rows.map((r) => `${r.kind}:${r.key}`) },
    },
    'Vento',
  )
}

// Stage 5 brick 10 added goods received not invoiced. A chart seeded before it gets, once, 2030 Goods
// received not invoiced where the number is free, and the `grni` control mapped to it where nothing
// maps it yet. One system event records it; a mapping someone later changes stays.
const GRNI_MAPPED = 'ledger_mapping.grni_added'
const grniDone = new Set<string>()

async function grniMapped(db: Pick<Database, 'select'>, entityId: string): Promise<boolean> {
  if (grniDone.has(entityId)) return true
  const [seen] = await db
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(and(eq(auditEvents.action, GRNI_MAPPED), eq(auditEvents.entityId, entityId)))
    .limit(1)
  if (seen) grniDone.add(entityId)
  return Boolean(seen)
}

export async function mapGrniInTx(tx: Tx, organizationId: string, company: Company) {
  await holdLedger(tx, company.id)
  if (await grniMapped(tx, company.id)) return
  const number = DEFAULT_CONTROL_ACCOUNTS.grni
  const seeded = HOTEL_CHART.find((a) => a.number === number)
  let [account] = await tx
    .select({
      id: ledgerAccounts.id,
      type: ledgerAccounts.type,
      archivedAt: ledgerAccounts.archivedAt,
    })
    .from(ledgerAccounts)
    .where(and(eq(ledgerAccounts.entityId, company.id), eq(ledgerAccounts.number, number)))
  let added = false
  if (!account && seeded) {
    ;[account] = await tx
      .insert(ledgerAccounts)
      .values({
        organizationId,
        entityId: company.id,
        number,
        name: seeded.name,
        type: seeded.type,
        department: seeded.department ?? null,
      })
      .onConflictDoNothing()
      .returning({
        id: ledgerAccounts.id,
        type: ledgerAccounts.type,
        archivedAt: ledgerAccounts.archivedAt,
      })
    added = Boolean(account)
  }
  const [have] = await tx
    .select({ id: ledgerMappings.id })
    .from(ledgerMappings)
    .where(and(eq(ledgerMappings.entityId, company.id), eq(ledgerMappings.kind, 'grni')))
  const maps = !have && account && !account.archivedAt && account.type === seeded?.type
  if (maps && account) {
    await tx.insert(ledgerMappings).values({
      organizationId,
      entityId: company.id,
      kind: 'grni',
      key: '',
      propertyId: null,
      accountId: account.id,
    })
  }
  await recordSystemAudit(
    tx,
    organizationId,
    {
      action: GRNI_MAPPED,
      entityType: 'entity',
      entityId: company.id,
      after: { companyName: company.name, accountAdded: added, mapped: Boolean(maps) },
    },
    'Vento',
  )
}

// Stage 5 brick 13 added the payroll run's accounts. A chart seeded before it gets, once, 2150 NSITF
// payable, 2160 ITF payable, 2170 Net pay payable, 2180 Other payroll deductions and 6040 NSITF and
// ITF where their numbers are free, and each payroll cost and payable mapped to its default account
// where that account exists active with the right type and nothing maps the key yet. One system
// event records it; a mapping someone later changes stays.
const PAYROLL_MAPPED = 'ledger_mapping.payroll_added'
const PAYROLL_NEW_ACCOUNTS = ['2150', '2160', '2170', '2180', '6040'] as const
const payrollDone = new Set<string>()

async function payrollMapped(db: Pick<Database, 'select'>, entityId: string): Promise<boolean> {
  if (payrollDone.has(entityId)) return true
  const [seen] = await db
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(and(eq(auditEvents.action, PAYROLL_MAPPED), eq(auditEvents.entityId, entityId)))
    .limit(1)
  if (seen) payrollDone.add(entityId)
  return Boolean(seen)
}

export async function mapPayrollInTx(tx: Tx, organizationId: string, company: Company) {
  await holdLedger(tx, company.id)
  if (await payrollMapped(tx, company.id)) return
  const existing = await tx
    .select({
      id: ledgerAccounts.id,
      number: ledgerAccounts.number,
      type: ledgerAccounts.type,
      archivedAt: ledgerAccounts.archivedAt,
    })
    .from(ledgerAccounts)
    .where(eq(ledgerAccounts.entityId, company.id))
  const byNumber = new Map(existing.map((a) => [a.number, a]))
  const added: string[] = []
  for (const number of PAYROLL_NEW_ACCOUNTS) {
    const seeded = HOTEL_CHART.find((a) => a.number === number)
    if (!seeded || byNumber.has(number)) continue
    const [made] = await tx
      .insert(ledgerAccounts)
      .values({
        organizationId,
        entityId: company.id,
        number,
        name: seeded.name,
        type: seeded.type,
        department: seeded.department ?? null,
      })
      .onConflictDoNothing()
      .returning({
        id: ledgerAccounts.id,
        number: ledgerAccounts.number,
        type: ledgerAccounts.type,
      })
    if (made) {
      byNumber.set(number, { ...made, archivedAt: null })
      added.push(number)
    }
  }
  const mapped = await tx
    .select({ kind: ledgerMappings.kind, key: ledgerMappings.key })
    .from(ledgerMappings)
    .where(eq(ledgerMappings.entityId, company.id))
  const have = new Set(mapped.map((m) => `${m.kind}|${m.key}`))
  const wanted = [
    ...PAYROLL_COST_KEYS.map((key) => ({
      kind: 'payroll_cost' as const,
      key,
      number: DEFAULT_PAYROLL_COST_ACCOUNTS[key],
      type: 'expense',
    })),
    ...PAYROLL_PAYABLE_KEYS.map((key) => ({
      kind: 'payroll_payable' as const,
      key,
      number: DEFAULT_PAYROLL_PAYABLE_ACCOUNTS[key],
      type: 'liability',
    })),
  ]
  const rows = wanted.flatMap((w) => {
    const account = byNumber.get(w.number)
    if (have.has(`${w.kind}|${w.key}`) || !account || account.archivedAt) return []
    if (account.type !== w.type) return []
    return [
      {
        organizationId,
        entityId: company.id,
        kind: w.kind,
        key: w.key,
        propertyId: null,
        accountId: account.id,
      },
    ]
  })
  if (rows.length) await tx.insert(ledgerMappings).values(rows)
  await recordSystemAudit(
    tx,
    organizationId,
    {
      action: PAYROLL_MAPPED,
      entityType: 'entity',
      entityId: company.id,
      after: {
        companyName: company.name,
        accountsAdded: added,
        mapped: rows.map((r) => `${r.kind}:${r.key}`),
      },
    },
    'Vento',
  )
}

// Before any ledger read or write: the chart exists. Reads stay cheap once it does.
export async function ensureChart(
  db: Pick<Database, 'select' | 'transaction'>,
  organizationId: string,
  company: Company,
): Promise<void> {
  if (!(await hasChart(db, company.id))) {
    await db.transaction((tx) => seedChartInTx(tx, organizationId, company))
  }
  if (!(await whtMapped(db, company.id))) {
    await db.transaction((tx) => mapWhtInTx(tx, organizationId, company))
  }
  if (!(await payablesMapped(db, company.id))) {
    await db.transaction((tx) => mapPayablesInTx(tx, organizationId, company))
  }
  if (!(await stockMapped(db, company.id))) {
    await db.transaction((tx) => mapStockInTx(tx, organizationId, company))
  }
  if (!(await grniMapped(db, company.id))) {
    await db.transaction((tx) => mapGrniInTx(tx, organizationId, company))
  }
  if (!(await payrollMapped(db, company.id))) {
    await db.transaction((tx) => mapPayrollInTx(tx, organizationId, company))
  }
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
