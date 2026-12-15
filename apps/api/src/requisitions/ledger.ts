// Issues and transfers in the ledger (spec: "Issue journal", "Transfer journals"), posted only when
// the `finance` switch is on too. Accounts come from the company's stock mapping (brick 9; an
// unmapped category goes to Suspense):
// - an issue: per line Dr the category's cost account, Cr its stock account, by hotel and the
//   requesting department's ledger department (kitchen → food, bar → beverage, …);
// - a transfer between hotels, on Send: per line Dr the category's stock account by the receiving
//   hotel, Cr the same account by the sending hotel; its cancel reverses it;
// - a shortfall on Receive: Dr cost, Cr stock by the receiving hotel and the category's department
//   (as a count shortage), with any revaluation of stock below zero (brick 10's rule).
import {
  dec,
  type LedgerDepartment,
  STOCK_CATEGORY_DEPARTMENTS,
  STOCK_CATEGORY_LABELS,
  type StockCategory,
  toAmount,
} from '@vento/shared'
import type { Database } from '../db/client.ts'
import { ensureChart } from '../ledger/chart.ts'
import { companyById } from '../ledger/context.ts'
import type { CleanLine } from '../ledger/journals.ts'
import { type Posted, postDocument } from '../payables/post.ts'
import { type StockAccounts, stockAccounts } from '../stores/ledger.ts'
import type { Access } from '../tenancy/access.ts'
import type { Tx } from './context.ts'

export type LineValue = { item: string; category: StockCategory; value: string }

const memoOf = (
  target: { mapped: boolean },
  kind: 'Stock' | 'Stock cost',
  category: StockCategory,
  item: string,
) =>
  target.mapped ? item : `Not mapped: ${kind} · ${STOCK_CATEGORY_LABELS[category].toLowerCase()}`

const dr = (amount: string) => ({ debit: amount, credit: '0.00' })
const cr = (amount: string) => ({ debit: '0.00', credit: amount })

// Per line: Dr cost, Cr stock, the line's value, by hotel and department. Zero lines are dropped.
export function costJournalLines(
  accounts: StockAccounts,
  values: readonly LineValue[],
  propertyId: string,
  department: (category: StockCategory) => LedgerDepartment,
): CleanLine[] {
  return values.flatMap((v) => {
    if (dec(v.value).isZero()) return []
    const amount = toAmount(v.value)
    const { stock, cost } = accounts[v.category]
    const d = department(v.category)
    return [
      {
        accountId: cost.accountId,
        propertyId,
        department: d,
        ...dr(amount),
        memo: memoOf(cost, 'Stock cost', v.category, v.item),
      },
      {
        accountId: stock.accountId,
        propertyId,
        department: d,
        ...cr(amount),
        memo: memoOf(stock, 'Stock', v.category, v.item),
      },
    ]
  })
}

// Per line: Dr stock by one hotel, Cr stock by the other (the value moves hotel, not account).
export function moveJournalLines(
  accounts: StockAccounts,
  values: readonly LineValue[],
  to: string,
  from: string,
): CleanLine[] {
  return values.flatMap((v) => {
    if (dec(v.value).isZero()) return []
    const amount = toAmount(v.value)
    const { stock } = accounts[v.category]
    const department = STOCK_CATEGORY_DEPARTMENTS[v.category]
    const memo = memoOf(stock, 'Stock', v.category, v.item)
    return [
      { accountId: stock.accountId, propertyId: to, department, ...dr(amount), memo },
      { accountId: stock.accountId, propertyId: from, department, ...cr(amount), memo },
    ]
  })
}

// A revaluation of stock already below zero at the receiving store (R < 0: Dr cost, Cr stock).
export function revaluationLines(
  accounts: StockAccounts,
  values: readonly (LineValue & { revaluation: string })[],
  propertyId: string,
): CleanLine[] {
  return values.flatMap((v) => {
    const r = dec(v.revaluation)
    if (r.isZero()) return []
    const amount = toAmount(r.abs())
    const { stock, cost } = accounts[v.category]
    const department = STOCK_CATEGORY_DEPARTMENTS[v.category]
    const memo = `${v.item} · revalued`
    return [
      {
        accountId: cost.accountId,
        propertyId,
        department,
        ...(r.isNegative() ? dr(amount) : cr(amount)),
        memo,
      },
      {
        accountId: stock.accountId,
        propertyId,
        department,
        ...(r.isNegative() ? cr(amount) : dr(amount)),
        memo,
      },
    ]
  })
}

type Post = {
  entityId: string
  date: string
  memo: string
  idempotencyKey: string
  source: 'stock_issue' | 'stock_transfer' | 'reversal'
  reversesId?: string
  reason?: string
  lines: (accounts: StockAccounts) => CleanLine[]
}

// Posts to the company's ledger; nothing to post (every value zero) returns null.
export async function postStockJournal(
  tx: Tx,
  access: Access,
  input: Post,
): Promise<Posted | null> {
  const company = await companyById(tx, access.organizationId, input.entityId)
  if (!company) return null
  await ensureChart(tx as unknown as Database, access.organizationId, company)
  const lines = input.lines(await stockAccounts(tx, company.id))
  if (lines.length === 0) return null
  return postDocument(tx, access, company, {
    date: input.date,
    source: input.source,
    memo: input.memo,
    lines,
    idempotencyKey: input.idempotencyKey,
    reversesId: input.reversesId ?? null,
    reason: input.reason ?? null,
  })
}
