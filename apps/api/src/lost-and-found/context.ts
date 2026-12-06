// What every lost and found procedure shares (spec: docs/specs/stage-2-lost-and-found.md): the
// housekeeping switch and the two permissions, the errors in the spec's words, and the row read or
// locked in scope (another group's or hotel's item is never revealed).
import { ORPCError } from '@orpc/server'
import { and, eq } from 'drizzle-orm'
import { lostItems } from '../db/schema/lost-and-found.ts'
import type { Reader, Tx } from '../reservations/context.ts'
import {
  type Access,
  can,
  requireFeature,
  requirePermission,
  scopeToProperties,
} from '../tenancy/access.ts'

export type LostItemRow = typeof lostItems.$inferSelect
export type Scope = { organizationId: string; propertyId: string }

export const LOG_ONLY = "You can't log found items here. Ask your GM."
export const MANAGE_ONLY =
  'Only housekeeping supervisors, the front desk and the GM manage lost and found. Ask your GM.'

export const canLog = (access: Access) => can(access, 'lost_found.log')
export const canManage = (access: Access) => can(access, 'lost_found.manage')

export function requireLog(access: Access): void {
  requireFeature(access, 'housekeeping')
  requirePermission(access, 'lost_found.log', LOG_ONLY)
}

// Reading the list: whoever logs or manages items.
export function requireRead(access: Access): void {
  requireFeature(access, 'housekeeping')
  if (!canLog(access) && !canManage(access)) {
    throw new ORPCError('FORBIDDEN', { message: LOG_ONLY, data: { code: 'FORBIDDEN' } })
  }
}

// A personal sign-in, never a shared device's PIN session.
export function requirePersonal(access: Access): void {
  if (access.deviceId) {
    throw new ORPCError('FORBIDDEN', {
      message:
        'Lost and found needs your own sign-in, not a shared device. Sign in with your password.',
      data: { code: 'PERSONAL_SIGN_IN_REQUIRED' },
    })
  }
}

// Managing an item: the permission and a personal sign-in.
export function requireManage(access: Access): void {
  requireFeature(access, 'housekeeping')
  requirePermission(access, 'lost_found.manage', MANAGE_ONLY)
  requirePersonal(access)
}

const make = (
  status: 'BAD_REQUEST' | 'CONFLICT' | 'NOT_FOUND' | 'PRECONDITION_FAILED',
  code: string,
  message: string,
) => new ORPCError(status, { message, data: { code } })

export const itemNotFound = () =>
  make('NOT_FOUND', 'LOST_ITEM_NOT_FOUND', "We couldn't find that item.")

export const roomNotFound = () =>
  make('NOT_FOUND', 'LOST_ITEM_ROOM_NOT_FOUND', "We couldn't find that room at this hotel.")

export const roomRemoved = (number: string) =>
  make(
    'CONFLICT',
    'LOST_ITEM_ROOM_REMOVED',
    `Room ${number} was removed from the hotel. Log the item again with the right room.`,
  )

export const keyUsed = () =>
  make('CONFLICT', 'IDEMPOTENCY_CONFLICT', 'This item was already logged.')

export const storageOff = () =>
  make('PRECONDITION_FAILED', 'STORAGE_OFF', "Photos aren't set up on this server yet. Ask Vento.")

// "Returned to Ada Obi by Grace Akpan already." A closed item takes no second action.
export const itemClosed = (row: LostItemRow) =>
  make(
    'CONFLICT',
    'LOST_ITEM_CLOSED',
    `${row.closedByName ?? 'Someone'} already ${row.status === 'returned' ? 'returned' : row.disposal === 'destroyed' ? 'destroyed' : 'disposed of'} this item.`,
  )

export const notDue = (keptUntilWords: string) =>
  make(
    'CONFLICT',
    'LOST_ITEM_NOT_DUE',
    `This item is kept until ${keptUntilWords}. Dispose of it after that, or return it to its owner.`,
  )

export const idDocumentsDestroyed = () =>
  make(
    'BAD_REQUEST',
    'LOST_ITEM_ID_DOCUMENTS',
    'ID documents are never disposed of as they are. Destroy them, or return them to their owner.',
  )

export const ownItem = () =>
  new ORPCError('FORBIDDEN', {
    message: 'You logged this item, so someone else disposes of it.',
    data: { code: 'OWN_LOST_ITEM' },
  })

const inScope = (access: Access, id: string) =>
  and(
    eq(lostItems.id, id),
    eq(lostItems.organizationId, access.organizationId),
    scopeToProperties(access, lostItems.propertyId),
  )

export async function findItem(db: Reader, access: Access, id: string): Promise<LostItemRow> {
  const [row] = await db.select().from(lostItems).where(inScope(access, id))
  if (!row) throw itemNotFound()
  return row
}

// Every change locks the item first, so two people acting at once are put in order (the second sees
// the first one's change and is refused LOST_ITEM_CLOSED).
export async function lockItem(tx: Tx, access: Access, id: string): Promise<LostItemRow> {
  const [row] = await tx.select().from(lostItems).where(inScope(access, id)).for('update')
  if (!row) throw itemNotFound()
  return row
}
