// The money already on a booking's folios, for the cancel and no-show dialogs (bug report P2-12):
// what was received (payments less refunds), what is already charged, and how much of it is a
// transfer not yet confirmed in the bank. Ending a booking moves none of it: a penalty posts as a
// charge (deposits/penalties.ts) and the credit left waits in Deposits held to be refunded or
// forfeited (deposits/list.ts). Figures come from the postings, never from a stored balance.
import { dec, type EndQuote, roomNightsLetter, toAmount } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { Database } from '../../db/client.ts'
import { folios } from '../../db/schema/folios.ts'
import { folioSummaries } from '../../folios/views.ts'
import type { Access } from '../../tenancy/access.ts'
import type { Loaded } from './load.ts'

export async function endMoney(
  db: Database,
  access: Access,
  loaded: Loaded,
  // One room of a group: its money is on the group's master folio, shared with the other rooms.
  groupRoom: string | undefined,
): Promise<EndQuote['money']> {
  if (groupRoom) return null
  const rows = await db
    .select()
    .from(folios)
    .where(
      and(
        eq(folios.organizationId, access.organizationId),
        eq(folios.reservationId, loaded.reservation.id),
      ),
    )
  const summaries = [...(await folioSummaries(db, rows)).values()]
  const sum = (pick: (s: (typeof summaries)[number]) => string[]) =>
    toAmount(summaries.flatMap(pick).reduce((total, amount) => total.plus(amount), dec('0')))
  // The penalty goes where deposits/penalties.ts sends it: a stay billed to a company charges it
  // to the company's Folio B, so the guest's money doesn't pay it.
  const first = loaded.stays[0]
  const billedToCompany = Boolean(
    first?.billToAccountId &&
      !(loaded.reservation.masterFolio && first.routing !== 'none') &&
      (rows.some((row) => row.letter === 'B') || roomNightsLetter(first.routing) === 'B'),
  )
  return {
    received: sum((s) => [s.payments]),
    charges: sum((s) => [s.charges]),
    unconfirmed: sum((s) => s.unconfirmed.map((u) => u.amount)),
    penaltyFromCredit: !billedToCompany,
  }
}
