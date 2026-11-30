// The folio a stay's room nights post to (night audit and check-out): the group's master folio when
// its reservation has one and the stay routes them (brick 14, decision 0038); Folio B, the company
// folio, made for a stay billed to an account (brick 12); otherwise Folio A. The caller holds the
// reservation (2b) and the stay's folios (2d); the master folio is locked here, under the same
// reservation lock.
import { routedLetter } from '@vento/shared'
import { ensureCompanyFolio } from '../city-ledger/settle.ts'
import type { Access } from '../tenancy/access.ts'
import { ensureFolio, type FolioRow, type MoneyStay, masterFolioOf, type Tx } from './context.ts'
import { stayNotOpen } from './errors.ts'

export async function roomNightsFolio(
  tx: Tx,
  access: Access,
  money: MoneyStay,
  locked: readonly FolioRow[],
): Promise<FolioRow> {
  const { stay, loaded } = money
  const letter = routedLetter(stay.routing, loaded.reservation.masterFolio)
  if (letter === 'M') {
    const master = await masterFolioOf(tx, loaded.reservation.id)
    // Never onto a settled master folio: the night would be billed after the group's bill closed.
    if (master && master.status !== 'open') {
      throw stayNotOpen("The group's master folio is settled. Reopen the group's bill first.")
    }
    if (master) return master
  }
  if (letter === 'B') {
    const b = locked.find((f) => f.letter === 'B') ?? (await ensureCompanyFolio(tx, access, money))
    if (b) return b
  }
  return (
    locked.find((f) => f.letter === 'A') ??
    ensureFolio(tx, access, { stay, number: loaded.reservation.number }, 'A')
  )
}
