// A petty cash float's balance: the sum of its signed entries (top-ups and reversed bill payments
// in, expenses and bill payments out, count differences either way).
import { toAmount } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { pettyCashEntries } from '../db/schema/payables.ts'

export async function pettyBalance(db: Pick<Database, 'select'>, pettyCashId: string) {
  const [row] = await db
    .select({ balance: sql<string>`coalesce(sum(${pettyCashEntries.amount}), 0)::text` })
    .from(pettyCashEntries)
    .where(eq(pettyCashEntries.pettyCashId, pettyCashId))
  return toAmount(row?.balance ?? '0')
}
