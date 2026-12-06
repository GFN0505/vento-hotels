// Minibar in the demo (Stage 2 brick 10, stage-2-minibar.md): Kora Victoria Island's price list,
// all-in, set by Grace through the real service, and one open late charge for the desk: Blessing
// counted 808's minibar this morning after its guest checked out yesterday with the folio settled.
// No new people. Also the "to try" line for brick 9's quick turn in Room 304.
import { instantAt, newId } from '@vento/shared'
import { and, desc, eq } from 'drizzle-orm'
import { stays } from '../db/schema/reservations.ts'
import { rooms } from '../db/schema/rooms.ts'
import { saveMinibarItem } from '../minibar/items.ts'
import { postMinibar } from '../minibar/post.ts'
import type { Tx } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'

// Victoria Island's list (spec, "Demo seed"): prices include taxes and service charge.
const PRICES = [
  { name: 'Water 75cl', price: '1000', taxCategory: 'beverage' },
  { name: 'Coca-Cola', price: '2500', taxCategory: 'beverage' },
  { name: 'Chapman can', price: '2500', taxCategory: 'beverage' },
  { name: 'Chivita juice', price: '3000', taxCategory: 'beverage' },
  { name: 'Roasted nuts', price: '2000', taxCategory: 'food' },
  { name: 'Cashew nuts', price: '5000', taxCategory: 'food' },
] as const

export async function seedMinibar(
  tx: Tx,
  context: {
    businessDate: string
    vi: string
    seedStartedAt: Date
    grace: Access
    blessing: Access
  },
): Promise<string[]> {
  const ids: Record<string, string> = {}
  for (const item of PRICES) {
    const saved = await saveMinibarItem(tx, context.grace, { propertyId: context.vi, ...item })
    ids[item.name] = saved.id
  }
  const [left] = await tx
    .select({ stayId: stays.id, roomId: rooms.id })
    .from(stays)
    .innerJoin(rooms, eq(rooms.id, stays.roomId))
    .where(
      and(
        eq(stays.propertyId, context.vi),
        eq(rooms.number, '808'),
        eq(stays.status, 'checked_out'),
      ),
    )
    .orderBy(desc(stays.checkedOutAt))
    .limit(1)
  if (!left) throw new Error('The demo needs 808’s guest checked out')
  // 08:20 this morning, or now when the seed runs earlier in the day.
  const at = Math.min(
    instantAt(context.businessDate, '08:20', 'Africa/Lagos').getTime(),
    context.seedStartedAt.getTime(),
  )
  const late = await postMinibar(tx, context.blessing, {
    idempotencyKey: newId(),
    propertyId: context.vi,
    roomId: left.roomId,
    stayId: left.stayId,
    occurredAt: new Date(at).toISOString(),
    lines: [
      { itemId: ids['Water 75cl'] ?? '', qty: 2 },
      { itemId: ids['Chapman can'] ?? '', qty: 1 },
    ],
  })
  if (late.outcome !== 'late_charge') throw new Error('808’s minibar should be a late charge')
  return [
    'Minibar: as Blessing Udo (PIN on HK-VI-07), open 405 in My rooms, tap + on Coca-Cola twice and + on Cashew nuts, then Post ₦10,000.00 to room 405; as Chiamaka, 405’s folio shows both lines with their taxes. Grace edits the prices in Settings › Housekeeping › Minibar',
    `Late charges: as Chiamaka, Front desk › Departures shows Room 808 · Minibar ₦4,500.00 · Blessing Udo; Resolve it as collected (receipt, RRN or folio number) or written off, with a note; a write-off is on Leakage for today once tonight's audit closes it (Adaeze)`,
    'Quick turns: sign in as Adaeze Okafor (owner) and open Leakage: last night’s report lists Room 304 under Quick turns (out 2 h 50 min after check-in); Add note asks Tunde about it',
  ]
}
