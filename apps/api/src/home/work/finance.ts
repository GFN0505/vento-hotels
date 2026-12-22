// Finance's morning: did yesterday close cleanly? Each hotel's night audit (last closed business
// date against yesterday), desk payments not matched to the bank and how old, cashier shifts with a
// difference in the last 7 days (the Shifts list's own segment), and bills to approve, overdue or due
// this week. Counts only; the money is on Finance.
import { addDays, BILL_READERS, type HomeWork } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { listShifts } from '../../cash/shifts/read.ts'
import { matchingSummary } from '../../matching/read.ts'
import { canRead as readsAudit } from '../../night-audit/context.ts'
import { lastCloseOf } from '../../night-audit/read.ts'
import type { Access } from '../../tenancy/access.ts'
import { canAny, type Db, isOn, orNull, type WorkHotel } from './gate.ts'

type FinanceWork = NonNullable<HomeWork['finance']>

async function billsAt(db: Db, access: Access, hotel: WorkHotel) {
  if (!isOn(access, 'finance') || !canAny(access, BILL_READERS)) return null
  const bd = hotel.businessDate
  const result = await db.execute<{ approve: number; overdue: number; week: number }>(
    sql`select count(*) filter (where status = 'pending_approval')::int as approve,
          count(*) filter (where status in ('approved', 'part_paid') and due_date < ${bd}::date)::int as overdue,
          count(*) filter (where status in ('approved', 'part_paid') and due_date >= ${bd}::date
            and due_date <= ${addDays(bd, 7)}::date)::int as week
        from bills where organization_id = ${access.organizationId}::uuid
          and property_id = ${hotel.id}::uuid and status in ('pending_approval', 'approved', 'part_paid')`,
  )
  return result.rows[0] ?? { approve: 0, overdue: 0, week: 0 }
}

export async function financeWork(
  db: Db,
  access: Access,
  hotel: WorkHotel,
): Promise<FinanceWork | null> {
  const audit = isOn(access, 'front_desk') && readsAudit(access)
  const [close, matching, shifts, bills] = await Promise.all([
    audit ? lastCloseOf(db, hotel.id) : null,
    orNull(() => matchingSummary(db, access, { propertyId: hotel.id })),
    orNull(() =>
      listShifts(db, access, { propertyId: hotel.id, segment: 'difference', page: 1, pageSize: 1 }),
    ),
    billsAt(db, access, hotel),
  ])
  if (!audit && !matching && !shifts && !bills) return null
  const lastClosed = close?.businessDate ?? null
  return {
    audits:
      audit && hotel.live
        ? [
            {
              hotelId: hotel.id,
              name: hotel.name,
              businessDate: hotel.businessDate,
              lastClosed,
              closed: lastClosed !== null && lastClosed >= addDays(hotel.businessDate, -1),
            },
          ]
        : [],
    paymentsNotMatched: matching?.paymentsNotMatched ?? null,
    oldestPaymentDays: matching?.oldestPaymentDays ?? null,
    overFlag: matching?.over ?? null,
    unbalancedShifts: shifts?.total ?? null,
    billsToApprove: bills?.approve ?? null,
    billsOverdue: bills?.overdue ?? null,
    billsDueThisWeek: bills?.week ?? null,
  }
}
