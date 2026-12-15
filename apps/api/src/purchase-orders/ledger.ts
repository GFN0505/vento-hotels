// A goods received note in the ledger (spec: "Receipt journal"): one journal of source
// `goods_receipt`, dated the hotel's business date: per line Dr the item category's stock account
// (brick 9 mapping; Suspense when unmapped, as counts) by hotel and the category's department, one
// Cr goods received not invoiced (GRNI) for the receipt's value, and any revaluation of stock issued
// below zero between the category's stock and cost accounts (R < 0: Dr cost, Cr stock; R > 0: the
// reverse), so the stores' value keeps equal to the ledger.
import {
  dec,
  STOCK_CATEGORY_DEPARTMENTS,
  STOCK_CATEGORY_LABELS,
  type StockCategory,
  toAmount,
} from '@vento/shared'
import type { Database } from '../db/client.ts'
import { ensureChart } from '../ledger/chart.ts'
import { companyById } from '../ledger/context.ts'
import type { CleanLine } from '../ledger/journals.ts'
import { controlAccount } from '../payables/context.ts'
import { type Posted, postDocument } from '../payables/post.ts'
import { stockAccounts } from '../stores/ledger.ts'
import type { Access } from '../tenancy/access.ts'
import type { Tx } from './context.ts'

export type ReceiptValue = {
  item: string
  category: StockCategory
  value: string
  revaluation: string
}

const unmapped = (kind: 'Stock' | 'Stock cost', category: StockCategory) =>
  `Not mapped: ${kind} · ${STOCK_CATEGORY_LABELS[category].toLowerCase()}`

// The journal's lines, before the GRNI credit. Zero lines are dropped by postDocument.
export function receiptJournalLines(
  accounts: Awaited<ReturnType<typeof stockAccounts>>,
  grniId: string,
  values: readonly ReceiptValue[],
  propertyId: string,
  memo: string,
): CleanLine[] {
  const lines: CleanLine[] = []
  for (const v of values) {
    const { stock, cost } = accounts[v.category]
    const department = STOCK_CATEGORY_DEPARTMENTS[v.category]
    lines.push({
      accountId: stock.accountId,
      propertyId,
      department,
      debit: toAmount(v.value),
      credit: '0.00',
      memo: stock.mapped ? v.item : unmapped('Stock', v.category),
    })
    const r = dec(v.revaluation)
    if (r.isZero()) continue
    const amount = toAmount(r.abs())
    // Stock issued below zero at the old cost is brought to the new one.
    const stockSide = r.isNegative()
      ? { debit: '0.00', credit: amount }
      : { debit: amount, credit: '0.00' }
    const costSide = r.isNegative()
      ? { debit: amount, credit: '0.00' }
      : { debit: '0.00', credit: amount }
    lines.push(
      {
        accountId: cost.accountId,
        propertyId,
        department,
        ...costSide,
        memo: cost.mapped ? `${v.item} · revalued` : unmapped('Stock cost', v.category),
      },
      {
        accountId: stock.accountId,
        propertyId,
        department,
        ...stockSide,
        memo: stock.mapped ? `${v.item} · revalued` : unmapped('Stock', v.category),
      },
    )
  }
  const total = values.reduce((sum, v) => sum.plus(v.value), dec('0'))
  lines.push({
    accountId: grniId,
    propertyId,
    department: null,
    debit: '0.00',
    credit: toAmount(total),
    memo,
  })
  return lines
}

// Posts a receipt to the hotel's company's ledger. Nothing to post (every value and revaluation
// zero: an order at price 0) returns null.
export async function postReceiptJournal(
  tx: Tx,
  access: Access,
  input: {
    entityId: string
    propertyId: string
    date: string
    memo: string
    values: readonly ReceiptValue[]
    idempotencyKey: string
  },
): Promise<Posted | null> {
  const company = await companyById(tx, access.organizationId, input.entityId)
  if (!company) return null
  const moves = input.values.some((v) => !dec(v.value).isZero() || !dec(v.revaluation).isZero())
  if (!moves) return null
  await ensureChart(tx as unknown as Database, access.organizationId, company)
  const accounts = await stockAccounts(tx, company.id)
  const grni = await controlAccount(tx, company.id, 'grni')
  return postDocument(tx, access, company, {
    date: input.date,
    source: 'goods_receipt',
    memo: input.memo,
    lines: receiptJournalLines(accounts, grni, input.values, input.propertyId, input.memo),
    idempotencyKey: input.idempotencyKey,
  })
}
