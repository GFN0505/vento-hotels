// The match state of a payment, read from payment_matches (never stored on payments).
import { sql } from 'drizzle-orm'
import type { Reader } from '../folios/context.ts'

export async function isMatched(db: Reader, paymentId: string): Promise<boolean> {
  const rows = await db.execute<{ matched: boolean }>(
    sql`select exists (select 1 from payment_matches where payment_id = ${paymentId}::uuid and unmatched_at is null) as matched`,
  )
  return rows.rows[0]?.matched ?? false
}
