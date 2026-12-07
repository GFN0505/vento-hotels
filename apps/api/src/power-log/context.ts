// What every power log procedure shares (spec: docs/specs/stage-2-power-log.md): the housekeeping
// switch (like work orders), the three permissions, and the errors in the spec's words.
import { ORPCError } from '@orpc/server'
import { formatQuantity, formatRateDate } from '@vento/shared'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { powerGenerators } from '../db/schema/power-log.ts'
import type { Reader } from '../reservations/context.ts'
import { type Access, can, requireFeature, requirePermission } from '../tenancy/access.ts'

export type Scope = { organizationId: string; propertyId: string }

export const MANAGE_ONLY = 'Only maintenance and the GM log power and diesel. Ask your GM.'
export const VIEW_ONLY = 'Only maintenance, the GM and the owner see the power log. Ask your GM.'
export const TARGET_ONLY = 'Only the GM or the owner sets the diesel target. Ask your GM.'

export const canManage = (access: Access) => can(access, 'power_log.manage')
export const canSetTarget = (access: Access) => can(access, 'power_log.target')

export function requireManage(access: Access): void {
  requireFeature(access, 'housekeeping')
  requirePermission(access, 'power_log.manage', MANAGE_ONLY)
}

export function requireRead(access: Access): void {
  requireFeature(access, 'housekeeping')
  if (!can(access, 'power_log.view') && !canManage(access)) {
    throw new ORPCError('FORBIDDEN', { message: VIEW_ONLY })
  }
}

export function requireTarget(access: Access): void {
  requireFeature(access, 'housekeeping')
  requirePermission(access, 'power_log.target', TARGET_ONLY)
}

const make = (status: 'BAD_REQUEST' | 'CONFLICT' | 'NOT_FOUND', code: string, message: string) =>
  new ORPCError(status, { message, data: { code } })

// "Readings for 18 Nov can't change now: the log takes 19 Nov to 25 Nov."
export const dateClosed = (date: string, from: string, to: string) =>
  make(
    'CONFLICT',
    'POWER_LOG_DATE_CLOSED',
    `Readings for ${formatRateDate(date, false)} can't change now: the log takes ${formatRateDate(from, false)} to ${formatRateDate(to, false)}.`,
  )

export const futureDate = () =>
  make('BAD_REQUEST', 'POWER_LOG_FUTURE_DATE', "That day hasn't started yet. Pick today or before.")

export const tooManyHours = (generators: number) =>
  make(
    'BAD_REQUEST',
    'POWER_LOG_GENERATOR_HOURS',
    generators === 0
      ? 'Add a generator first, or leave generator hours at 0.'
      : `Generator hours can't be more than ${24 * generators} with ${generators === 1 ? '1 generator' : `${generators} generators`}.`,
  )

export const noGenerator = () =>
  make('BAD_REQUEST', 'POWER_LOG_NO_GENERATOR', 'Add a generator first, then log its diesel.')

// "The tanks hold 30,000 L in all."
export const dipOverTanks = (capacity: number) =>
  make(
    'BAD_REQUEST',
    'POWER_LOG_DIP',
    `The tanks hold ${formatQuantity(String(capacity))} L in all. Check the dip.`,
  )

export const reasonNeeded = () =>
  make(
    'BAD_REQUEST',
    'POWER_LOG_REASON_REQUIRED',
    'Night audit has closed this day. Say why its diesel changes.',
  )

export const generatorNotFound = () =>
  make('NOT_FOUND', 'GENERATOR_NOT_FOUND', "We couldn't find that generator.")

export const keyUsed = () =>
  make('CONFLICT', 'IDEMPOTENCY_CONFLICT', 'These readings were already saved.')

// The hotel's active generators, oldest first.
export function activeGenerators(db: Reader, scope: Scope) {
  return db
    .select({
      id: powerGenerators.id,
      name: powerGenerators.name,
      tankLitres: powerGenerators.tankLitres,
    })
    .from(powerGenerators)
    .where(
      and(
        eq(powerGenerators.organizationId, scope.organizationId),
        eq(powerGenerators.propertyId, scope.propertyId),
        isNull(powerGenerators.archivedAt),
      ),
    )
    .orderBy(asc(powerGenerators.createdAt), asc(powerGenerators.name))
}
