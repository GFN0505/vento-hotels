// SQL pieces shared by the bill list, the supplier list and What we owe.
import { sql } from 'drizzle-orm'
import { billPayments, bills } from '../db/schema/payables.ts'

// What has been paid on a bill (gross): its payments less their reversals.
export const paidOf = sql<string>`coalesce((
  select sum(case when bp.reverses_id is null then bp.gross else -bp.gross end)
  from ${billPayments} bp where bp.bill_id = ${bills.id}
), 0)`

// What is still owed on an approved bill: its total less what has been paid.
export const openOf = sql<string>`(${bills.total} - ${paidOf})`
