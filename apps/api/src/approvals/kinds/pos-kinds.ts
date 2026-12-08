// Stage 3 brick 4's approval kinds (spec: docs/specs/stage-3-voids-and-comps.md): a POS item voided
// after it was sent (pos_void) or comped (pos_comp), by someone without pos.void_after_send. Bound to
// the check line, its price and the reason; the tablet sends only the ids and the reason. Shown in
// the inbox history through the folio subject's fields ("Pool bar · Table 3", "Check 12").
import { createHash } from 'node:crypto'
import { ORPCError } from '@orpc/server'
import {
  COMP_LABELS,
  type CompReason,
  type FolioApprovalSubject,
  type PosApprovalTarget,
  reasonWords,
  roleLabel,
  toAmount,
  VOID_SENT_LABELS,
  type VoidSentReason,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { Database } from '../../db/client.ts'
import { posCheckLines, posChecks, posOutlets, posTables } from '../../db/schema/pos.ts'
import { lineNotFound, requireOrder } from '../../pos/context.ts'
import { readBookingHotel } from '../../reservations/context.ts'
import { type Access, can } from '../../tenancy/access.ts'

type Reader = Pick<Database, 'select'>
export type PosKind = 'pos_void' | 'pos_comp'
export const POS_PERMISSION = 'pos.void_after_send' as const

const hash = (parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')

// The same on asking, giving and using: the kind, the line, its menu price and the reason.
export const posBinding = (
  kind: PosKind,
  line: { id: string; value: string },
  reason: string,
  note: string | undefined | null,
) => hash([kind, line.id, toAmount(line.value), reason, note?.trim() || null])

export async function findPosLine(
  db: Reader,
  access: Access,
  target: { propertyId: string; checkId: string; lineId: string },
) {
  const [row] = await db
    .select({
      line: posCheckLines,
      checkNumber: posChecks.number,
      table: posTables.name,
      room: posChecks.roomNumber,
      outlet: posOutlets.name,
    })
    .from(posCheckLines)
    .innerJoin(posChecks, eq(posChecks.id, posCheckLines.checkId))
    // A room-service order (brick 6b) has a room instead of a table.
    .leftJoin(posTables, eq(posTables.id, posChecks.tableId))
    .innerJoin(posOutlets, eq(posOutlets.id, posChecks.outletId))
    .where(
      and(
        eq(posCheckLines.id, target.lineId),
        eq(posCheckLines.checkId, target.checkId),
        eq(posCheckLines.organizationId, access.organizationId),
        eq(posCheckLines.propertyId, target.propertyId),
      ),
    )
  if (!row) throw lineNotFound()
  return { ...row, place: row.room ? `Room ${row.room}` : `Table ${row.table ?? ''}` }
}

// What the line is worth: its total at the menu price (a comped line keeps it as its value).
export const lineValue = (line: { lineTotal: string; compValue: string | null }) =>
  line.compValue ?? line.lineTotal

export const cantCorrect = (message: string) =>
  new ORPCError('CONFLICT', { message, data: { code: 'POS_CANT_CORRECT' } })

// The line can still be voided after send or comped.
export function requireCorrectable(kind: PosKind, line: typeof posCheckLines.$inferSelect) {
  if (line.status === 'voided') throw cantCorrect(`${line.name} was already voided.`)
  if (kind === 'pos_void' && line.status !== 'sent') {
    throw cantCorrect(`${line.name} isn't sent yet. Remove it without a manager.`)
  }
  if (kind === 'pos_comp' && line.compedAt) throw cantCorrect(`${line.name} is already comped.`)
}

export async function evaluatePos(
  db: Reader,
  access: Access,
  kind: PosKind,
  target: PosApprovalTarget,
  context: { deviceName: string | null },
) {
  requireOrder(access)
  const hotel = await readBookingHotel(db, access, target.propertyId)
  const found = await findPosLine(db, access, target)
  requireCorrectable(kind, found.line)
  const value = lineValue(found.line)
  const subject: FolioApprovalSubject = {
    folioAction: kind,
    hotelName: hotel.name,
    guestName: `${found.outlet} · ${found.place}`,
    reservationNumber: `Check ${found.checkNumber}`,
    roomNumber: null,
    folioLabel: found.outlet,
    amount: value,
    what: `${found.line.quantity} × ${found.line.name}`,
    detail: kind === 'pos_void' ? 'Void after send' : 'Comp',
    correction: false,
    reason: reasonWords(
      kind === 'pos_void'
        ? (VOID_SENT_LABELS[target.reason as VoidSentReason] ?? target.reason)
        : (COMP_LABELS[target.reason as CompReason] ?? target.reason),
      target.note,
    ),
    requesterName: access.userName,
    requesterRole: roleLabel(access.role).toLowerCase(),
    requesterLimit: null,
    deviceName: context.deviceName,
  }
  return {
    kind,
    permission: POS_PERMISSION,
    hotel,
    value,
    bindingHash: posBinding(kind, { id: found.line.id, value }, target.reason, target.note),
    subject,
    actionKey: found.line.id,
    requesterLimit: null,
    order: 'pos' as const,
    excluded: null,
  }
}

export const posApprovalNeeded = (access: Access) => !can(access, POS_PERMISSION)
