// Taking an approved bill out of the ledger when it is voided (the bills page or the suppliers
// import's undo). A bill with a journal has it reversed. An opening bill without one is the detail
// behind the trial balance's accounts payable (ledger/opening.ts): once the company's opening
// balances are posted they hold it, so its void corrects them, Dr accounts payable, Cr opening
// balance equity; before then there is nothing in the ledger to take out.
import { newId } from '@vento/shared'
import type { bills } from '../db/schema/payables.ts'
import { type Company, holdLedger } from '../ledger/context.ts'
import { openingJournalOf } from '../ledger/opening.ts'
import type { Access } from '../tenancy/access.ts'
import { controlAccount, type Tx } from './context.ts'
import { postDocument, reverseDocument } from './post.ts'

type Bill = typeof bills.$inferSelect

// The void's journal id, or null when nothing was in the ledger.
export async function takeOutOpeningBill(
  tx: Tx,
  access: Access,
  company: Company,
  bill: Bill,
  input: { date: string; reason: string },
): Promise<string | null> {
  // The ledger lock before reading whether the opening balances are posted (lock order bill →
  // ledger, as postDocument): a trial balance applied at the same moment reads the bills under the
  // same lock, so it either counts this bill and the void then posts the correction, or sees it
  // void (committed with this lock) and doesn't count it.
  await holdLedger(tx, company.id)
  if (bill.journalId) {
    const reversed = await reverseDocument(tx, access, company, {
      journalId: bill.journalId,
      date: input.date,
      reason: input.reason,
      idempotencyKey: newId(),
    })
    return reversed.id
  }
  if (!bill.opening) throw new Error(`Bill ${bill.id} is approved without a journal`)
  if (!(await openingJournalOf(tx, company.id))) return null
  const payable = await controlAccount(tx, company.id, 'accounts_payable')
  const equity = await controlAccount(tx, company.id, 'opening_equity')
  const amount = bill.total
  const posted = await postDocument(tx, access, company, {
    date: input.date,
    source: 'bill',
    memo: `Opening balance taken out · bill ${bill.supplierInvoiceNumber}`.slice(0, 200),
    idempotencyKey: newId(),
    reason: input.reason,
    lines: [
      {
        accountId: payable,
        propertyId: bill.propertyId,
        department: null,
        debit: amount,
        credit: '0.00',
        memo: 'Opening balance',
      },
      {
        accountId: equity,
        propertyId: bill.propertyId,
        department: null,
        debit: '0.00',
        credit: amount,
        memo: 'Opening balance',
      },
    ],
  })
  return posted.id
}
