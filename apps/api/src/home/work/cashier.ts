// The cashier's Home: their shift (open since when, or open at another hotel), restaurant bills still
// to settle at the hotel, and payments taken on the shift by method, by count. Never the expected
// drawer total: the count at close is blind (docs/DOMAIN.md).
import type { HomeWork } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { myOpenShift } from '../../cash/shifts/open.ts'
import { type Access, can } from '../../tenancy/access.ts'
import { type Db, isOn, type WorkHotel } from './gate.ts'

type CashierWork = NonNullable<HomeWork['cashier']>

export async function cashierWork(
  db: Db,
  access: Access,
  hotel: WorkHotel,
): Promise<CashierWork | null> {
  if (!isOn(access, 'front_desk') || !can(access, 'cashier_shift.operate')) return null
  const org = access.organizationId
  const [mine, bills] = await Promise.all([
    myOpenShift(db, access),
    isOn(access, 'restaurant_pos') && can(access, 'pos.order')
      ? db.execute<{ n: number }>(
          sql`select count(*)::int as n from pos_checks where organization_id = ${org}::uuid
              and property_id = ${hotel.id}::uuid and status in ('open', 'billed')`,
        )
      : null,
  ])
  const billsToSettle = bills ? (bills.rows[0]?.n ?? 0) : null
  if (!mine) return { shift: { state: 'none' }, billsToSettle, payments: [] }
  if (mine.propertyId !== hotel.id) {
    return {
      shift: { state: 'elsewhere', number: mine.number, hotelName: mine.hotelName },
      billsToSettle,
      payments: [],
    }
  }
  const [opened, payments] = await Promise.all([
    db.execute<{ opened_at: Date }>(
      sql`select opened_at from cashier_shifts where id = ${mine.id}::uuid`,
    ),
    db.execute<{ method: string; n: number }>(
      sql`select method, count(*)::int as n from payments
          where organization_id = ${org}::uuid and shift_id = ${mine.id}::uuid
            and direction = 'in' and reverses_id is null
            and not exists (select 1 from payments r where r.reverses_id = payments.id)
          group by method order by count(*) desc, method`,
    ),
  ])
  const openedAt = opened.rows[0]?.opened_at
  return {
    shift: {
      state: 'open',
      number: mine.number,
      drawerName: mine.drawerName,
      openedAt: (openedAt ? new Date(openedAt) : new Date()).toISOString(),
    },
    billsToSettle,
    payments: payments.rows.map((row) => ({ method: row.method, count: row.n })),
  }
}
