// What a group's master folio holds for its rooms' cover (spec "The rules › Cover", decision 0037):
// received (confirmed transfers, cash, POS, verified Paystack) + Paystack waiting − the master
// folio's charges − the routed nights still to come of the group's other guests already in house.
// First come, first served, as a corporate account's credit is. Billed to a corporate account, the
// account's credit covers instead (brick 12), so this is read only for groups without one.
import { dec, toAmount } from '@vento/shared'
import { and, eq, gt, ne } from 'drizzle-orm'
import { folios } from '../../db/schema/folios.ts'
import { paymentRequests } from '../../db/schema/paystack.ts'
import { reservations, stays } from '../../db/schema/reservations.ts'
import type { Hotel } from '../../finance/context.ts'
import type { Reader, Tx } from '../../folios/context.ts'
import { priceNights, totalOf, unpostedNights } from '../../folios/room-nights.ts'
import type { Access } from '../../tenancy/access.ts'
import type { StoredTerms } from '../change/load.ts'
import { paymentsOf } from './payments.ts'

export type MasterCover = { folioId: string; name: string; holds: string }

export async function masterCover(
  db: Reader | Tx,
  access: Pick<Access, 'organizationId'>,
  hotel: Hotel,
  reservationId: string,
  // The stay being checked: its own nights are what is being covered, never "to come".
  stayId: string | null,
  options: { lock?: boolean; now?: Date } = {},
): Promise<MasterCover | null> {
  const [group] = await db
    .select({ masterFolio: reservations.masterFolio, name: reservations.groupName })
    .from(reservations)
    .where(
      and(
        eq(reservations.id, reservationId),
        eq(reservations.organizationId, access.organizationId),
      ),
    )
  if (!group?.masterFolio) return null
  const query = db
    .select({ id: folios.id, stayId: folios.stayId })
    .from(folios)
    .where(and(eq(folios.reservationId, reservationId), eq(folios.letter, 'M')))
  const [master] = options.lock ? await query.for('share') : await query
  if (!master) return null
  const money = await paymentsOf(db, master.stayId, [master.id], null)
  const waiting = await db
    .select({ applied: paymentRequests.applied })
    .from(paymentRequests)
    .where(
      and(
        eq(paymentRequests.folioId, master.id),
        eq(paymentRequests.status, 'waiting'),
        gt(paymentRequests.expiresAt, options.now ?? new Date()),
      ),
    )
  const others = await db
    .select({ id: stays.id, departure: stays.departure, terms: stays.terms })
    .from(stays)
    .where(
      and(
        eq(stays.reservationId, reservationId),
        eq(stays.status, 'checked_in'),
        ne(stays.routing, 'none'),
        ...(stayId ? [ne(stays.id, stayId)] : []),
      ),
    )
  let toCome = dec('0')
  for (const other of others) {
    const nights = (await unpostedNights(db, other.id, other.departure)).filter(
      (night) => night.date >= hotel.businessDate,
    )
    const priced = await priceNights(
      db,
      access,
      hotel,
      other.terms as Pick<StoredTerms, 'pricesIncludeTaxes'>,
      nights,
    )
    toCome = toCome.plus(totalOf(priced))
  }
  const held = waiting.reduce((sum, r) => sum.plus(r.applied), dec(money.received))
  return {
    folioId: master.id,
    name: group.name ?? 'Group',
    holds: toAmount(held.minus(money.charges).minus(toCome)),
  }
}
