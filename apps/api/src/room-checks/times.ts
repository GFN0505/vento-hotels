// Room check times per hotel (spec rule 1, plan ⚑ 9): Settings › Housekeeping. Read by whoever reads
// housekeeping settings or does room checks; changed by the GM (property.operating_times, a
// personal sign-in), with an audit event.
import { ORPCError } from '@orpc/server'
import {
  type BoardInput,
  boardInputSchema,
  type CheckTimesView,
  type SetCheckTimesInput,
  setCheckTimesInputSchema,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { properties } from '../db/schema/tenancy.ts'
import { holdBookingHotel, loadBookingHotel, type Reader } from '../reservations/context.ts'
import { type Access, can, requireFeature, requirePermission } from '../tenancy/access.ts'
import { checkTimesOf, TIMES_ONLY } from './context.ts'

const READERS = [
  'housekeeping.assign',
  'rooms.setup',
  'property.operating_times',
  'room_check.do',
] as const

const canEdit = (access: Access) => can(access, 'property.operating_times') && !access.deviceId

export async function getCheckTimes(
  db: Reader,
  access: Access,
  input: BoardInput,
): Promise<CheckTimesView> {
  requireFeature(access, 'housekeeping')
  if (!READERS.some((permission) => can(access, permission))) {
    throw new ORPCError('FORBIDDEN', { message: TIMES_ONLY })
  }
  const ask = boardInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const times = await checkTimesOf(db, {
    organizationId: access.organizationId,
    propertyId: hotel.id,
  })
  return { times, canEdit: canEdit(access) }
}

export async function setCheckTimes(
  db: Pick<Database, 'transaction'>,
  access: Access,
  input: SetCheckTimesInput,
): Promise<CheckTimesView> {
  requireFeature(access, 'housekeeping')
  requirePermission(access, 'property.operating_times', TIMES_ONLY)
  if (access.deviceId) {
    throw new ORPCError('FORBIDDEN', {
      message:
        'Check times need your own sign-in, not a shared device. Sign in with your password.',
      data: { code: 'PERSONAL_SIGN_IN_REQUIRED' },
    })
  }
  const ask = setCheckTimesInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    const scope = { organizationId: access.organizationId, propertyId: hotel.id }
    const before = await checkTimesOf(tx, scope)
    if (before.join() !== ask.times.join()) {
      await tx
        .update(properties)
        .set({ roomCheckTimes: ask.times, updatedAt: new Date() })
        .where(
          and(eq(properties.id, hotel.id), eq(properties.organizationId, scope.organizationId)),
        )
      await recordAudit(tx, access, {
        action: 'property.room_check_times_changed',
        entityType: 'property',
        entityId: hotel.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        before: { roomCheckTimes: before },
        after: { roomCheckTimes: ask.times },
      })
    }
    return { times: ask.times, canEdit: true }
  })
}
