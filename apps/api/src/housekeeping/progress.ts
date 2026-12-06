// housekeeping.progress (spec: docs/specs/stage-2-attendant-rooms.md): Start, Done or Do not
// disturb on one of the caller's rooms, from the phone or its outbox (decision 0009). Idempotent: the
// phone makes the key and a resend returns the first answer. One transaction holding the hotel and
// the same advisory lock as housekeeping.assign (hk-assign:<hotel>:<shift>), so a supervisor can't
// move the room while it starts. Done marks the room clean through the Stage 1 status service, where
// the phone's time decides against any later change (an older Done is recorded, not applied).
import { ORPCError } from '@orpc/server'
import {
  type AssignmentStatus,
  type ProgressInput,
  type ProgressResult,
  progressChange,
  progressInputSchema,
  type ShiftRefusal,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { type AuditEvent, recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { members, users } from '../db/schema/auth.ts'
import { assignmentCommands, assignments } from '../db/schema/housekeeping.ts'
import { rooms } from '../db/schema/rooms.ts'
import { holdBookingHotel, type Reader, type Tx } from '../reservations/context.ts'
import { setInTx } from '../rooms/status/set-status.ts'
import {
  type Access,
  requireFeature,
  requirePermission,
  scopeToProperties,
} from '../tenancy/access.ts'
import { shortName } from './assign.ts'
import { CLEAN_ONLY } from './my-rooms.ts'

type Ask = ReturnType<typeof progressInputSchema.parse>
type Outcome = ProgressResult['outcome']

// A phone clock running ahead can't push a change into the future (as for room status).
const SKEW_MS = 5 * 60 * 1000
const KEY_CONSTRAINT = 'assignment_commands_organization_id_idempotency_key_unique'

const refuse = (message: string, code: string) =>
  new ORPCError('CONFLICT', { message, data: { code } })

async function current(db: Reader, assignmentId: string) {
  const [row] = await db
    .select({ status: assignments.status, number: rooms.number })
    .from(assignments)
    .innerJoin(rooms, eq(rooms.id, assignments.roomId))
    .where(eq(assignments.id, assignmentId))
  return row
}

async function replay(db: Reader, access: Access, ask: Ask): Promise<ProgressResult | null> {
  const [receipt] = await db
    .select({
      assignmentId: assignmentCommands.assignmentId,
      step: assignmentCommands.step,
      outcome: assignmentCommands.outcome,
      message: assignmentCommands.message,
    })
    .from(assignmentCommands)
    .where(
      and(
        eq(assignmentCommands.organizationId, access.organizationId),
        eq(assignmentCommands.idempotencyKey, ask.idempotencyKey),
        scopeToProperties(access, assignmentCommands.propertyId),
      ),
    )
  if (!receipt) return null
  if (receipt.assignmentId !== ask.assignmentId || receipt.step !== ask.step) {
    throw refuse('This change was already saved.', 'IDEMPOTENCY_CONFLICT')
  }
  const now = await current(db, receipt.assignmentId)
  return {
    assignmentId: receipt.assignmentId,
    number: now?.number ?? '',
    outcome: receipt.outcome,
    status: now?.status ?? 'pending',
    message: receipt.message,
  }
}

type Row = {
  id: string
  roomId: string
  status: AssignmentStatus
  attendantId: string
  attendantName: string
  number: string
  startedAt: Date | null
  dndAt: Date | null
  assignedAt: Date
}

// What the step does to the assignment as it is now: the new fields, nothing (it already was), or a
// refusal in plain words. The rule is progressChange in @vento/shared, which the phone runs too.
function transition(
  row: Row,
  ask: Ask,
  at: Date,
): Partial<typeof assignments.$inferInsert> | 'unchanged' {
  const change = progressChange(row, ask.step)
  if (change === 'unchanged') return 'unchanged'
  if (change !== 'apply') throw refuseShift(row.number, change)
  if (ask.step === 'start') return { status: 'in_progress', startedAt: at, dndAt: null }
  if (ask.step === 'done') return { status: 'done', doneAt: at, dndAt: null }
  return { dndAt: at }
}

// A refusal from progressChange or inspectionChange, said for the room.
export function refuseShift(number: string, why: ShiftRefusal) {
  const words: Record<ShiftRefusal, string> = {
    ALREADY_DONE: `${number} is already done.`,
    ALREADY_INSPECTED: `${number} is already inspected.`,
    STARTED: `${number} is already started: Do not disturb is for a room not started yet.`,
    NOT_DONE: `${number} isn't done yet. Inspect it once the attendant taps Done.`,
    SENT_BACK: `${number} was sent back and needs cleaning again before it can pass.`,
  }
  return refuse(words[why], why)
}

async function progressInTx(tx: Tx, access: Access, ask: Ask): Promise<ProgressResult> {
  // Two sends of one key wait for each other, so the second finds the first one's receipt.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`hk-progress:${access.organizationId}:${ask.idempotencyKey}`}, 0))`,
  )
  const replayed = await replay(tx, access, ask)
  if (replayed) return replayed
  const hotel = await holdBookingHotel(tx, access, ask.propertyId)
  const where = and(
    eq(assignments.id, ask.assignmentId),
    eq(assignments.organizationId, access.organizationId),
    eq(assignments.propertyId, hotel.id),
  )
  const [shift] = await tx
    .select({ businessDate: assignments.businessDate })
    .from(assignments)
    .where(where)
  if (!shift) {
    throw new ORPCError('NOT_FOUND', {
      message: "We couldn't find that room on your list. Refresh My rooms.",
    })
  }
  // The same lock as assigning, so a supervisor can't move this room while it changes.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`hk-assign:${hotel.id}:${shift.businessDate}`}, 0))`,
  )
  const [row] = await tx
    .select({
      id: assignments.id,
      roomId: assignments.roomId,
      status: assignments.status,
      attendantId: assignments.attendantMemberId,
      attendantName: users.name,
      number: rooms.number,
      startedAt: assignments.startedAt,
      dndAt: assignments.dndAt,
      assignedAt: assignments.assignedAt,
    })
    .from(assignments)
    .innerJoin(rooms, eq(rooms.id, assignments.roomId))
    .innerJoin(members, eq(members.id, assignments.attendantMemberId))
    .innerJoin(users, eq(users.id, members.userId))
    .where(where)
    .for('update', { of: assignments })
  if (!row) throw new ORPCError('NOT_FOUND', { message: "We couldn't find that room." })
  if (row.attendantId !== access.memberId) {
    throw new ORPCError('FORBIDDEN', {
      message: `${row.number} is ${shortName(row.attendantName)}'s room today. Ask your supervisor.`,
      data: { code: 'NOT_YOUR_ROOM' },
    })
  }

  const now = new Date()
  const sent = new Date(ask.occurredAt)
  // Not in the future, and not before the room was given to her (a phone clock far behind).
  const at =
    sent.getTime() > now.getTime() + SKEW_MS
      ? now
      : sent.getTime() < row.assignedAt.getTime()
        ? row.assignedAt
        : sent
  const change = transition(row, ask, at)
  let outcome: Outcome = change === 'unchanged' ? 'unchanged' : 'applied'
  let message: string | null = null
  if (change !== 'unchanged') {
    await tx
      .update(assignments)
      .set({ ...change, updatedAt: now })
      .where(eq(assignments.id, row.id))
    if (ask.step === 'done') {
      const status = await setInTx(tx, access, {
        idempotencyKey: ask.idempotencyKey,
        propertyId: hotel.id,
        roomId: row.roomId,
        status: 'clean',
        occurredAt: at.toISOString(),
        source: 'attendant',
      })
      if (status.outcome === 'superseded') {
        outcome = 'superseded'
        message = status.message
      }
    }
    await recordAudit(tx, access, auditOf(row, ask, at, now, hotel))
  }
  await tx.insert(assignmentCommands).values({
    organizationId: access.organizationId,
    propertyId: hotel.id,
    assignmentId: row.id,
    idempotencyKey: ask.idempotencyKey,
    step: ask.step,
    occurredAt: at,
    appliedAt: now,
    outcome,
    message,
    byMemberId: access.memberId,
    deviceId: access.deviceId,
  })
  const after = await current(tx, row.id)
  return {
    assignmentId: row.id,
    number: row.number,
    outcome,
    status: after?.status ?? row.status,
    message,
  }
}

const ACTIONS = {
  start: 'room.cleaning_started',
  done: 'room.cleaning_done',
  dnd: 'room.do_not_disturb',
} as const

function auditOf(
  row: Row,
  ask: Ask,
  at: Date,
  now: Date,
  hotel: { id: string; businessDate: string },
): AuditEvent {
  // From the outbox: it happened a while before it reached the server.
  const late = now.getTime() - at.getTime() > 60_000
  const minutes =
    ask.step === 'done' && row.startedAt
      ? Math.max(0, Math.round((at.getTime() - row.startedAt.getTime()) / 60_000))
      : null
  return {
    action: ACTIONS[ask.step],
    entityType: 'room',
    entityId: row.roomId,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    before: { number: row.number, assignmentStatus: row.status },
    after: {
      number: row.number,
      attendantName: row.attendantName,
      assignmentStatus:
        ask.step === 'start' ? 'in_progress' : ask.step === 'done' ? 'done' : row.status,
      occurredAt: at.toISOString(),
      syncedAt: late ? now.toISOString() : null,
      ...(ask.step === 'start' && ask.guestMayBeIn ? { guestMayBeIn: true } : {}),
      ...(ask.step === 'done' ? { minutes, checklist: ask.checklist ?? null } : {}),
    },
  }
}

export async function progressRoom(
  db: Pick<Database, 'transaction' | 'select'>,
  access: Access,
  input: ProgressInput,
): Promise<ProgressResult> {
  requireFeature(access, 'housekeeping')
  requirePermission(access, 'housekeeping.clean', CLEAN_ONLY)
  const ask = progressInputSchema.parse(input)
  try {
    return await db.transaction((tx) => progressInTx(tx, access, ask))
  } catch (error) {
    // The same key sent twice at once from two places: the first one's answer.
    if (isUniqueViolation(error) && violatedConstraint(error) === KEY_CONSTRAINT) {
      const replayed = await replay(db, access, ask)
      if (replayed) return replayed
    }
    throw error
  }
}
