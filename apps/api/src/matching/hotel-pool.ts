// The queue at one hotel: its unmatched bank lines (on the accounts it uses; an unmatched line on a
// shared account shows at each hotel using it) and terminal lines (its terminals), and the desk
// payments they could match (transfers into those accounts at hotels the member can access, and
// the hotel's POS payments). Loaded whole: the queue is what's not tied together yet, which stays
// small; lists page it on the server.
import { sql } from 'drizzle-orm'
import type { Reader } from '../folios/context.ts'
import type { Access } from '../tenancy/access.ts'
import {
  type AccountUses,
  accountsAt,
  accountUses,
  loadHotel,
  type MatchingHotel,
  type Settings,
  settingsFor,
} from './context.ts'
import {
  idIn,
  loadLines,
  loadPayments,
  notMatched,
  type PoolLine,
  type PoolPayment,
} from './pool.ts'
import type { RuleContext } from './rules.ts'
import { type Suggestions, suggestions } from './suggest.ts'
import type { ViewContext } from './views.ts'

export type HotelPool = {
  hotel: MatchingHotel
  uses: AccountUses
  settings: Settings
  lines: PoolLine[]
  payments: PoolPayment[]
  // Desk payments of this hotel (the Desk payments segment).
  own: PoolPayment[]
  rules: RuleContext
  view: ViewContext
  suggest: Suggestions
}

export function accessibleHotels(access: Access) {
  return access.allProperties ? sql`true` : idIn('p.property_id', access.propertyIds)
}

export async function hotelPool(
  db: Reader,
  access: Access,
  propertyId: string,
): Promise<HotelPool> {
  const hotel = await loadHotel(db, access, propertyId)
  const uses = await accountUses(db, access.organizationId)
  const accounts = accountsAt(uses, hotel.id)
  // One after another: callers may run this inside their transaction (one client).
  const lines = await loadLines(
    db,
    access.organizationId,
    sql`l.status = 'unmatched' and l.direction = 'in' and ((l.kind = 'bank' and ${idIn('l.bank_account_id', accounts)})
        or (l.kind = 'terminal' and l.property_id = ${hotel.id}::uuid))`,
  )
  const payments = await loadPayments(
    db,
    access.organizationId,
    sql`${notMatched} and ((p.method = 'bank_transfer' and ${idIn('p.bank_account_id', accounts)}
        and ${accessibleHotels(access)}) or p.property_id = ${hotel.id}::uuid)`,
  )
  const settings = await settingsFor(db, [hotel.id, ...payments.map((p) => p.propertyId)])
  const own = settings.get(hotel.id)
  if (!own) throw new Error('matching settings missing')
  const rules: RuleContext = { settings, timeZone: hotel.timeZone }
  return {
    hotel,
    uses,
    settings: own,
    lines,
    payments,
    own: payments.filter((payment) => payment.propertyId === hotel.id),
    rules,
    view: {
      hotelId: hotel.id,
      businessDate: hotel.businessDate,
      flagAfterDays: own.flagAfterDays,
      uses,
    },
    suggest: suggestions(access, lines, payments, rules),
  }
}
