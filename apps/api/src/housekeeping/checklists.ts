// Checklists per room type and kind of clean (spec: docs/specs/stage-2-attendant-rooms.md, plan
// ⚑ 6). A room type without its own list uses the standard one in @vento/shared. Edited in
// Housekeeping settings with housekeeping.assign; read by the attendant's rooms.
import { ORPCError } from '@orpc/server'
import {
  type ChecklistKind,
  type SetChecklistInput,
  STANDARD_CHECKLISTS,
  setChecklistInputSchema,
} from '@vento/shared'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { housekeepingChecklists } from '../db/schema/housekeeping.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import { holdBookingHotel, type Reader } from '../reservations/context.ts'
import { type Access, requireFeature, requirePermission } from '../tenancy/access.ts'
import { ASSIGN_ONLY } from './assign.ts'

export type RoomTypeChecklists = {
  departure: string[]
  stayover: string[]
  standard: Record<ChecklistKind, boolean>
}

const standardFor = (): RoomTypeChecklists => ({
  departure: [...STANDARD_CHECKLISTS.departure],
  stayover: [...STANDARD_CHECKLISTS.stayover],
  standard: { departure: true, stayover: true },
})

// Each room type's lists, its own where saved; the standard ones otherwise.
export async function checklistsFor(
  db: Reader,
  scope: { organizationId: string; propertyId: string },
  roomTypeIds: readonly string[],
): Promise<Map<string, RoomTypeChecklists>> {
  const result = new Map(roomTypeIds.map((id) => [id, standardFor()]))
  if (!roomTypeIds.length) return result
  const rows = await db
    .select({
      roomTypeId: housekeepingChecklists.roomTypeId,
      kind: housekeepingChecklists.kind,
      items: housekeepingChecklists.items,
    })
    .from(housekeepingChecklists)
    .where(
      and(
        eq(housekeepingChecklists.organizationId, scope.organizationId),
        eq(housekeepingChecklists.propertyId, scope.propertyId),
        inArray(housekeepingChecklists.roomTypeId, [...roomTypeIds]),
      ),
    )
  for (const row of rows) {
    const lists = result.get(row.roomTypeId)
    if (!lists) continue
    lists[row.kind] = row.items
    lists.standard[row.kind] = false
  }
  return result
}

export async function setChecklist(
  db: Pick<Database, 'transaction'>,
  access: Access,
  input: SetChecklistInput,
): Promise<{ roomTypeId: string; kind: ChecklistKind; items: string[] }> {
  requireFeature(access, 'housekeeping')
  requirePermission(access, 'housekeeping.assign', ASSIGN_ONLY)
  // A setting, so it needs a personal sign-in, like room credits.
  if (access.deviceId) {
    throw new ORPCError('FORBIDDEN', {
      message: 'Checklists need your own sign-in, not a shared device. Sign in with your password.',
      data: { code: 'PERSONAL_SIGN_IN_REQUIRED' },
    })
  }
  const ask = setChecklistInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    const [type] = await tx
      .select({ id: roomTypes.id, name: roomTypes.name })
      .from(roomTypes)
      .where(
        and(
          eq(roomTypes.id, ask.roomTypeId),
          eq(roomTypes.organizationId, access.organizationId),
          eq(roomTypes.propertyId, hotel.id),
          isNull(roomTypes.archivedAt),
        ),
      )
    if (!type) throw new ORPCError('NOT_FOUND', { message: "We couldn't find that room type." })
    const scope = { organizationId: access.organizationId, propertyId: hotel.id }
    const before = (await checklistsFor(tx, scope, [type.id])).get(type.id)?.[ask.kind] ?? []
    if (before.join('\n') === ask.items.join('\n')) {
      return { roomTypeId: type.id, kind: ask.kind, items: ask.items }
    }
    await tx
      .insert(housekeepingChecklists)
      .values({
        ...scope,
        roomTypeId: type.id,
        kind: ask.kind,
        items: ask.items,
        itemCount: ask.items.length,
      })
      .onConflictDoUpdate({
        target: [housekeepingChecklists.roomTypeId, housekeepingChecklists.kind],
        set: { items: ask.items, itemCount: ask.items.length, updatedAt: new Date() },
      })
    await recordAudit(tx, access, {
      action: 'room_type.checklist_changed',
      entityType: 'room_type',
      entityId: type.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      before: { name: type.name, kind: ask.kind, items: before },
      after: { name: type.name, kind: ask.kind, items: ask.items },
    })
    return { roomTypeId: type.id, kind: ask.kind, items: ask.items }
  })
}
