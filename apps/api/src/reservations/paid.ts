// What a booking has been paid: payments less refunds over every folio of the reservation
// (postings without a charge code), derived and never stored. A deposit is met once this reaches
// it (DOMAIN "Deposit due"), so the list, the tape chart and the page stop calling it due.
import { sql } from 'drizzle-orm'
import { folioPostings, folios } from '../db/schema/folios.ts'
// Written with the table's own name: Drizzle prints a bare column inside a subquery, which is
// ambiguous next to the folio tables. Every caller selects from reservations.

export const paidSql = sql<string>`(select coalesce(-sum(fp.gross), 0)::numeric(14,2)::text
  from ${folioPostings} fp join ${folios} f on f.id = fp.folio_id
  where f.reservation_id = "reservations"."id" and f.organization_id = "reservations"."organization_id"
    and fp.organization_id = "reservations"."organization_id" and fp.charge_code is null)`

// The deposit still to pay (null once met): due less paid, as text.
export const depositLeftSql = sql<
  string | null
>`case when "reservations"."deposit_due" is null then null
  when "reservations"."deposit_due" - ${paidSql}::numeric > 0
  then ("reservations"."deposit_due" - ${paidSql}::numeric)::numeric(14,2)::text end`
