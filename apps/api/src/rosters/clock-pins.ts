// Clock-in PINs (plan ⚑ 11): HR (`employee.manage`) gives each employee 4 digits that work only on
// the hotel's registered devices and only to clock in and out. Stored hashed like sign-in PINs, with
// the offline key a device checks against with no connection; setting one again clears a lockout.
// The PIN itself is never in an audit event or a log.
import {
  type ClockPinStatus,
  employeeRefSchema,
  type SetClockPinInput,
  setClockPinSchema,
} from '@vento/shared'
import { hashPassword } from 'better-auth/crypto'
import { and, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { members, users } from '../db/schema/auth.ts'
import { clockPins } from '../db/schema/rosters.ts'
import { makeOfflineKey } from '../devices/offline-key.ts'
import { PIN_LOCKS_BEFORE_RESET, pinBlocked } from '../devices/pin-counter.ts'
import { findEmployee, lockEmployee } from '../employees/context.ts'
import { notActive } from '../employees/errors.ts'
import type { Access } from '../tenancy/access.ts'
import type { Db, Reader } from './context.ts'
import { requirePinSetter } from './context.ts'

async function statusOf(db: Reader, access: Access, employeeId: string): Promise<ClockPinStatus> {
  const [row] = await db
    .select({
      lockedUntil: clockPins.lockedUntil,
      lockCount: clockPins.lockCount,
      updatedAt: clockPins.updatedAt,
      setByName: users.name,
    })
    .from(clockPins)
    .leftJoin(members, eq(members.id, clockPins.setByMemberId))
    .leftJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(clockPins.organizationId, access.organizationId),
        eq(clockPins.employeeId, employeeId),
      ),
    )
  const blocked = row ? pinBlocked(row) : undefined
  return {
    set: Boolean(row),
    locked: Boolean(blocked),
    needsReset: (row?.lockCount ?? 0) >= PIN_LOCKS_BEFORE_RESET,
    setAt: row?.updatedAt.toISOString() ?? null,
    setByName: row?.setByName ?? null,
    canSet: !access.deviceId,
  }
}

export async function getClockPin(
  db: Reader,
  access: Access,
  raw: { employeeId: string },
): Promise<ClockPinStatus> {
  requirePinSetter(access)
  const input = employeeRefSchema.parse(raw)
  const { row } = await findEmployee(db, access, input.employeeId)
  return statusOf(db, access, row.id)
}

export async function setClockPin(
  db: Db,
  access: Access,
  raw: SetClockPinInput,
): Promise<ClockPinStatus> {
  requirePinSetter(access)
  const input = setClockPinSchema.parse(raw)
  // Slow hashes, worked out before the transaction holds any row.
  const [pinHash, offlineKey] = await Promise.all([
    hashPassword(input.pin),
    makeOfflineKey(input.pin),
  ])
  await db.transaction(async (tx) => {
    const { row } = await lockEmployee(tx, access, input.employeeId)
    if (row.status !== 'active' || row.archivedAt) throw notActive(row.fullName)
    const [before] = await tx
      .select({ id: clockPins.id, lockCount: clockPins.lockCount })
      .from(clockPins)
      .where(
        and(eq(clockPins.organizationId, access.organizationId), eq(clockPins.employeeId, row.id)),
      )
    const values = {
      pinHash,
      offlineKey,
      failedAttempts: 0,
      lockedUntil: null,
      lockCount: 0,
      setByMemberId: access.memberId,
      updatedAt: new Date(),
    }
    if (before) await tx.update(clockPins).set(values).where(eq(clockPins.id, before.id))
    else
      await tx
        .insert(clockPins)
        .values({ organizationId: access.organizationId, employeeId: row.id, ...values })
    await recordAudit(tx, access, {
      action: 'employee.clock_pin_set',
      entityType: 'employee',
      entityId: row.id,
      before: {
        set: Boolean(before),
        wasLocked: (before?.lockCount ?? 0) >= PIN_LOCKS_BEFORE_RESET,
      },
      after: { employeeName: row.fullName, staffNumber: row.staffNumber },
    })
  })
  return statusOf(db, access, input.employeeId)
}
