// Stock in the ledger (spec: "Accounts", "Posting a count", "Opening stock"): each category's stock
// and cost account from the company's mapping (an unmapped or archived one goes to Suspense, as night
// audit does), the count's journal, and the Stores page's "Stores ₦… · ledger ₦…" per stock account.
import {
  dec,
  type LedgerDepartment,
  STOCK_CATEGORIES,
  STOCK_CATEGORY_DEPARTMENTS,
  STOCK_CATEGORY_LABELS,
  type StockCategory,
  type StoresLedgerLine,
  stockValue,
  toAmount,
} from '@vento/shared'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { ledgerAccounts, ledgerMappings } from '../db/schema/ledger.ts'
import { stockItems, storeItems, stores } from '../db/schema/stores.ts'
import { ensureChart } from '../ledger/chart.ts'
import { type Company, companyById, worksAtEvery } from '../ledger/context.ts'
import type { CleanLine } from '../ledger/journals.ts'
import { type Posted, postDocument } from '../payables/post.ts'
import type { Access } from '../tenancy/access.ts'
import { onHandOf, type Tx } from './context.ts'

type Target = { accountId: string; mapped: boolean }
export type StockAccounts = Record<StockCategory, { stock: Target; cost: Target }>

async function suspenseOf(db: Pick<Database, 'select'>, entityId: string): Promise<string> {
  const [row] = await db
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(and(eq(ledgerAccounts.entityId, entityId), eq(ledgerAccounts.role, 'suspense')))
  if (!row) throw new Error('A seeded chart always has Suspense')
  return row.id
}

export async function stockAccounts(
  db: Pick<Database, 'select'>,
  entityId: string,
): Promise<StockAccounts> {
  const rows = await db
    .select({ kind: ledgerMappings.kind, key: ledgerMappings.key, id: ledgerAccounts.id })
    .from(ledgerMappings)
    .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerMappings.accountId))
    .where(
      and(
        eq(ledgerMappings.entityId, entityId),
        inArray(ledgerMappings.kind, ['stock', 'stock_cost']),
        isNull(ledgerAccounts.archivedAt),
      ),
    )
  const suspense = await suspenseOf(db, entityId)
  const find = (kind: 'stock' | 'stock_cost', category: StockCategory): Target => {
    const found = rows.find((r) => r.kind === kind && r.key === category)
    return found ? { accountId: found.id, mapped: true } : { accountId: suspense, mapped: false }
  }
  return Object.fromEntries(
    STOCK_CATEGORIES.map((c) => [c, { stock: find('stock', c), cost: find('stock_cost', c) }]),
  ) as StockAccounts
}

export type CountValue = { category: StockCategory; value: string }

const side = (
  target: Target,
  category: StockCategory,
  kind: 'stock' | 'stock_cost',
  amount: { debit: string; credit: string },
  propertyId: string,
  department: LedgerDepartment,
): CleanLine & { unmappedKind: 'stock' | 'stock_cost' | null; unmappedKey: string | null } => ({
  accountId: target.accountId,
  propertyId,
  department,
  ...amount,
  memo: target.mapped
    ? null
    : `Not mapped: ${kind === 'stock' ? 'Stock' : 'Stock cost'} · ${STOCK_CATEGORY_LABELS[category].toLowerCase()}`,
  unmappedKind: target.mapped ? null : kind,
  unmappedKey: target.mapped ? null : category,
})

// The count's journal lines: per category, the net of its line values. Short (negative): Dr the
// cost account, Cr the stock account; over: Dr stock, Cr cost. By hotel and the category's
// department. Categories that net to zero post nothing.
export function countJournalLines(
  accounts: StockAccounts,
  values: readonly CountValue[],
  propertyId: string,
): ReturnType<typeof side>[] {
  const lines: ReturnType<typeof side>[] = []
  for (const category of STOCK_CATEGORIES) {
    const net = values
      .filter((v) => v.category === category)
      .reduce((sum, v) => sum.plus(v.value), dec('0'))
    if (net.isZero()) continue
    const amount = toAmount(net.abs())
    const department = STOCK_CATEGORY_DEPARTMENTS[category]
    const { stock, cost } = accounts[category]
    const debitStock = net.greaterThan(0)
    const dr = { debit: amount, credit: '0.00' }
    const cr = { debit: '0.00', credit: amount }
    lines.push(
      side(cost, category, 'stock_cost', debitStock ? cr : dr, propertyId, department),
      side(stock, category, 'stock', debitStock ? dr : cr, propertyId, department),
    )
  }
  return lines
}

// Posts a count's difference to the hotel's company's ledger, dated the business date. Nothing to
// post (every line nets to zero) returns null.
export async function postCountJournal(
  tx: Tx,
  access: Access,
  input: {
    entityId: string
    propertyId: string
    date: string
    memo: string
    values: readonly CountValue[]
    idempotencyKey: string
  },
): Promise<Posted | null> {
  const company = await companyById(tx, access.organizationId, input.entityId)
  if (!company) return null
  await ensureChart(tx as unknown as Database, access.organizationId, company)
  const accounts = await stockAccounts(tx, company.id)
  const lines = countJournalLines(accounts, input.values, input.propertyId)
  if (lines.length === 0) return null
  return postDocument(tx, access, company, {
    date: input.date,
    source: 'stock_count',
    memo: input.memo,
    lines,
    idempotencyKey: input.idempotencyKey,
  })
}

// Per mapped stock account of the company: what every store of its active hotels holds (quantity ×
// average cost) plus what was sent between its stores and not yet received (brick 11: a transfer
// on the way has left one store and not reached another, at its sent value), and the account's
// posted balance. Unmapped categories go to Suspense and aren't here.
export type StockPosition = {
  accountId: string
  number: string
  name: string
  // In the stores and on the way.
  stores: string
  onTheWay: string
  ledger: string
}

export async function stockPositions(
  db: Pick<Database, 'select' | 'execute'>,
  organizationId: string,
  company: Pick<Company, 'id' | 'hotels'>,
): Promise<StockPosition[]> {
  const accounts = await stockAccounts(db, company.id)
  const hotelIds = company.hotels.map((h) => h.id)
  const held = hotelIds.length
    ? await db
        .select({
          category: stockItems.category,
          onHand: onHandOf,
          averageCost: storeItems.averageCost,
        })
        .from(storeItems)
        .innerJoin(stockItems, eq(stockItems.id, storeItems.itemId))
        .innerJoin(stores, eq(stores.id, storeItems.storeId))
        .where(
          and(
            eq(storeItems.organizationId, organizationId),
            inArray(storeItems.propertyId, hotelIds),
          ),
        )
    : []
  const byAccount = new Map<string, ReturnType<typeof dec>>()
  for (const category of STOCK_CATEGORIES) {
    const target = accounts[category].stock
    if (target.mapped && !byAccount.has(target.accountId)) byAccount.set(target.accountId, dec('0'))
  }
  for (const row of held) {
    const target = accounts[row.category].stock
    if (!target.mapped) continue
    const before = byAccount.get(target.accountId) ?? dec('0')
    byAccount.set(target.accountId, before.plus(stockValue(row.onHand, row.averageCost)))
  }
  const travelling = await db.execute<{ category: StockCategory; v: string }>(sql`
    select l.category, sum(l.value)::text as v from stock_transfer_lines l
    join stock_transfers t on t.id = l.transfer_id
    where t.organization_id = ${organizationId}::uuid and t.entity_id = ${company.id}::uuid
      and t.status = 'sent'
    group by l.category
  `)
  const onTheWay = new Map<string, ReturnType<typeof dec>>()
  for (const row of travelling.rows) {
    const target = accounts[row.category].stock
    if (!target.mapped) continue
    onTheWay.set(target.accountId, (onTheWay.get(target.accountId) ?? dec('0')).plus(row.v))
  }
  if (byAccount.size === 0) return []
  const balances = await db.execute<{ id: string; number: string; name: string; v: string }>(sql`
    select a.id, a.number, a.name, coalesce((
      select sum(l.debit - l.credit) from ledger_journal_lines l
      join ledger_journals j on j.id = l.journal_id and j.status = 'posted'
      where l.account_id = a.id
    ), 0)::text as v
    from ledger_accounts a
    where a.entity_id = ${company.id}::uuid
      and a.id in (${sql.join(
        [...byAccount.keys()].map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
    order by a.number
  `)
  return balances.rows.map((row) => ({
    accountId: row.id,
    number: row.number,
    name: row.name,
    stores: toAmount((byAccount.get(row.id) ?? dec('0')).plus(onTheWay.get(row.id) ?? 0)),
    onTheWay: toAmount(onTheWay.get(row.id) ?? dec('0')),
    ledger: toAmount(row.v),
  }))
}

// "Stores ₦… (₦… on the way) · ledger ₦… · difference ₦…" per stock account of the hotel's company: every store of
// every hotel of the company, valued at quantity × average cost, against the account's balance in
// posted journals. Only for someone who reads that company's whole ledger.
export async function storesAgainstLedger(
  db: Pick<Database, 'select' | 'execute' | 'transaction'>,
  access: Access,
  entityId: string,
): Promise<StoresLedgerLine[] | null> {
  if (!access.features.includes('finance')) return null
  if (!access.rules['ledger.view'].allowed || access.deviceId) return null
  const company: Company | null = await companyById(db, access.organizationId, entityId)
  if (!company || !worksAtEvery(access, company)) return null
  await ensureChart(db, access.organizationId, company)
  const positions = await stockPositions(db, access.organizationId, company)
  return positions.map((p) => ({
    companyName: company.name,
    accountNumber: p.number,
    accountName: p.name,
    stores: toAmount(dec(p.stores).minus(p.onTheWay)),
    onTheWay: p.onTheWay,
    ledger: p.ledger,
    difference: toAmount(dec(p.stores).minus(p.ledger)),
  }))
}
