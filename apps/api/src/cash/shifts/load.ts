// Finding a shift: in the caller's organization and hotels, else "not found" (another group's
// shift id looks exactly like an unknown one).
import { and, eq } from 'drizzle-orm'
import { cashierShifts } from '../../db/schema/cash.ts'
import { type Access, can, scopeToProperties } from '../../tenancy/access.ts'
import type { Reader, Tx } from '../context.ts'
import { closeOtherReasonRequired, notYourShift, ownShift, shiftNotFound } from '../errors.ts'
import type { ShiftRow } from './views.ts'

const inScope = (access: Access, id: string) =>
  and(
    eq(cashierShifts.id, id),
    eq(cashierShifts.organizationId, access.organizationId),
    scopeToProperties(access, cashierShifts.propertyId),
  )

export async function findShift(db: Reader, access: Access, id: string): Promise<ShiftRow> {
  const [row] = await db.select().from(cashierShifts).where(inScope(access, id))
  if (!row) throw shiftNotFound()
  return row
}

// The shift row FOR UPDATE: submit and close (and from brick 10, payments FOR SHARE) meet here.
export async function lockShift(tx: Tx, access: Access, id: string): Promise<ShiftRow> {
  const [row] = await tx.select().from(cashierShifts).where(inScope(access, id)).for('update')
  if (!row) throw shiftNotFound()
  return row
}

// Only the shift's own person counts and closes it, whatever their role, except an absent
// cashier's shift closed by someone with `cashier_shift.close_other` and a reason (brick 13). Returns
// the reason when closing for someone else, null for one's own shift.
export function requireOwn(
  access: Access,
  row: ShiftRow,
  closeOtherReason?: string | null,
): string | null {
  if (row.memberId === access.memberId) {
    if (closeOtherReason) throw ownShift()
    return null
  }
  if (!can(access, 'cashier_shift.close_other')) throw notYourShift(row.memberName)
  // A count already made for someone else carries its reason on to the close.
  const reason = closeOtherReason?.trim() || row.closeOtherReason
  if (!reason) throw closeOtherReasonRequired(row.memberName)
  return reason
}

// Who may see and count a shift not their own: the reader of every shift, or a closer for someone
// else while the shift isn't closed.
export const mayCloseFor = (access: Access, row: ShiftRow) =>
  row.status !== 'closed' && can(access, 'cashier_shift.close_other')
