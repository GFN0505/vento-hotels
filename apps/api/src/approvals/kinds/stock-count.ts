// Stage 5 brick 9's approval kind `stock_count` (spec: "Count"): a count whose difference is above
// the hotel's count approval limit is asked of one approver at the hotel with `stock.approve_count`
// covering the difference (the GM first, then finance), never the counter. Asked by Submit count in
// the same transaction, answered in the approver's inbox with their PIN; the yes posts the count in
// the approver's transaction (stores/count.ts). It waits JOURNAL_APPROVAL_DAYS, like a bill.
import {
  countDateWords,
  dec,
  type FolioApprovalSubject,
  type Permission,
  roleLabel,
  stockDifferenceWords,
  toAmount,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import type { Database } from '../../db/client.ts'
import { stores } from '../../db/schema/stores.ts'
import { properties } from '../../db/schema/tenancy.ts'
import { requireCount } from '../../stores/context.ts'
import {
  countBinding,
  countLinesInWords,
  findCount,
  STOCK_COUNT_PERMISSION,
} from '../../stores/count.ts'
import { countNotFound, countNotWaiting } from '../../stores/errors.ts'
import type { Access } from '../../tenancy/access.ts'
import { journalExpiry } from './manual-journal.ts'

type Reader = Pick<Database, 'select' | 'execute'>
type Context = { now: Date; deviceName: string | null }

export const STOCK_COUNT = {
  kind: 'stock_count',
  permission: STOCK_COUNT_PERMISSION as Permission,
  valueKind: 'amount_ngn',
} as const

export type EvaluatedStockCount = {
  kind: 'stock_count'
  permission: Permission
  hotel: { id: string; name: string; businessDate: string; timeZone: string }
  value: string
  bindingHash: string
  subject: FolioApprovalSubject
  actionKey: string
  requesterLimit: string | null
  order: 'credit'
  excluded: string | null
  expiresAt: Date
}

export async function evaluateStockCount(
  db: Reader,
  access: Access,
  target: { countId: string },
  context: Context,
): Promise<EvaluatedStockCount> {
  requireCount(access)
  const { count, lines } = await findCount(db, access, target.countId)
  // Asked once per submit, by the counter, before the request is recorded on the count.
  if (count.status !== 'pending_approval' || count.approvalId) throw countNotWaiting()
  if (count.submittedByMemberId !== access.memberId) throw countNotFound()
  const [about] = await db
    .select({
      storeName: stores.name,
      hotelId: properties.id,
      hotelName: properties.name,
      businessDate: properties.businessDate,
      timeZone: properties.timeZone,
    })
    .from(stores)
    .innerJoin(properties, eq(properties.id, stores.propertyId))
    .where(eq(stores.id, count.storeId))
  if (!about) throw countNotFound()
  const total = toAmount(count.total)
  const size = toAmount(dec(total).abs())
  return {
    kind: 'stock_count',
    permission: STOCK_COUNT.permission,
    hotel: {
      id: about.hotelId,
      name: about.hotelName,
      businessDate: about.businessDate,
      timeZone: about.timeZone,
    },
    value: size,
    bindingHash: countBinding(count, lines),
    subject: {
      folioAction: 'stock_count',
      hotelName: about.hotelName,
      guestName: about.storeName,
      reservationNumber: 'Stock count',
      roomNumber: null,
      folioLabel: countDateWords(count.businessDate),
      amount: size,
      what: stockDifferenceWords(total),
      detail: countLinesInWords(lines) || null,
      correction: false,
      reason: null,
      requesterName: access.userName,
      requesterRole: roleLabel(access.role).toLowerCase(),
      requesterLimit: null,
      deviceName: context.deviceName,
    },
    actionKey: count.id,
    requesterLimit: null,
    order: 'credit',
    excluded: count.submittedByMemberId,
    expiresAt: journalExpiry(context.now),
  }
}
