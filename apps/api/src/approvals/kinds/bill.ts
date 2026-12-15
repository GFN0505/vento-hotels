// Stage 5 brick 6's approval kind `bill` (spec: "Approval", plan ⚑ 10): a supplier bill over its
// enterer's `bill.approve` limit (or entered by someone without one, like the storekeeper) is asked
// of one approver whose limit covers the total at the bill's hotel, never the enterer. Asked by
// Submit for approval, answered in the approver's inbox with their PIN; the yes posts the bill's
// journal in the approver's transaction (payables/bills.ts). It waits JOURNAL_APPROVAL_DAYS like a
// journal, not a desk's 30 minutes or the business date.
import {
  aboveReceivedWords,
  type FolioApprovalSubject,
  type Permission,
  roleLabel,
  toAmount,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import type { Database } from '../../db/client.ts'
import { suppliers } from '../../db/schema/payables.ts'
import { properties } from '../../db/schema/tenancy.ts'
import {
  approveLimitOf,
  billBinding,
  billDateWords,
  findBill,
  linesInWords,
  linesOf,
  requireEnter,
} from '../../payables/bills.ts'
import { billChanged, billNotFound } from '../../payables/errors.ts'
import { billOverOrder } from '../../payables/receipt-bills.ts'
import type { Access } from '../../tenancy/access.ts'
import { journalExpiry } from './manual-journal.ts'

type Reader = Pick<Database, 'select' | 'execute'>
type Context = { now: Date; deviceName: string | null }

export const BILL = {
  kind: 'bill',
  permission: 'bill.approve' as Permission,
  valueKind: 'amount_ngn',
} as const

export type EvaluatedBill = {
  kind: 'bill'
  permission: Permission
  hotel: { id: string; name: string; businessDate: string; timeZone: string }
  value: string
  bindingHash: string
  subject: FolioApprovalSubject
  actionKey: string
  requesterLimit: string | null
  order: 'limit'
  excluded: string | null
  expiresAt: Date
  // Above what its goods received note holds at the ordered price (brick 10): asked even within
  // the enterer's own limit.
  over: boolean
}

export async function evaluateBill(
  db: Reader,
  access: Access,
  target: { billId: string },
  context: Context,
): Promise<EvaluatedBill> {
  requireEnter(access)
  const bill = await findBill(db, access, target.billId)
  // Asked once per submit: Submit marks it waiting in the same transaction, before asking.
  if (bill.status !== 'pending_approval' || bill.approvalId) throw billChanged()
  const [about] = await db
    .select({
      supplierName: suppliers.name,
      hotelId: properties.id,
      hotelName: properties.name,
      businessDate: properties.businessDate,
      timeZone: properties.timeZone,
    })
    .from(suppliers)
    .innerJoin(properties, eq(properties.id, bill.propertyId))
    .where(eq(suppliers.id, bill.supplierId))
  if (!about) throw billNotFound()
  const lines = await linesOf(db, bill.id)
  const total = toAmount(bill.total)
  const limit = approveLimitOf(access)
  const over = await billOverOrder(db, bill)
  return {
    kind: 'bill',
    permission: BILL.permission,
    hotel: {
      id: about.hotelId,
      name: about.hotelName,
      businessDate: about.businessDate,
      timeZone: about.timeZone,
    },
    value: total,
    bindingHash: billBinding(bill, lines),
    subject: {
      folioAction: 'bill',
      hotelName: about.hotelName,
      guestName: about.supplierName,
      reservationNumber: bill.supplierInvoiceNumber,
      roomNumber: null,
      folioLabel: billDateWords(bill.billDate),
      amount: total,
      what: lines[0]?.description ?? 'Supplier bill',
      detail: linesInWords(lines),
      correction: false,
      reason: over ? aboveReceivedWords(over) : null,
      requesterName: access.userName,
      requesterRole: roleLabel(access.role).toLowerCase(),
      requesterLimit: limit,
      deviceName: context.deviceName,
    },
    actionKey: bill.id,
    requesterLimit: limit,
    order: 'limit',
    excluded: bill.enteredByMemberId,
    expiresAt: journalExpiry(context.now),
    over: over !== null,
  }
}
