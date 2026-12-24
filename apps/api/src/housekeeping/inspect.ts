// housekeeping.inspect (spec: docs/specs/stage-2-inspections.md): a supervisor or GM passes a room an
// attendant marked done (the room inspected, the assignment inspected) or sends it back with what
// failed (the room dirty, the assignment reclean, on top of her list). From the phone or its outbox
// (decision 0009): idempotent, with its receipt beside Start, Done and DND. One transaction holding
// the hotel and the same advisory lock as assigning (hk-assign:<hotel>:<shift>); the room's status
// goes through the Stage 1 service, where the device's time decides against a later change.
import { ORPCError } from '@orpc/server'
import {
  clockAt,
  type InspectInput,
  type InspectResult,
  inspectInputSchema,
  inspectionChange,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import {
  ownerSelfApproves,
  recordSelfApproval,
  selfApprovedMark,
} from '../approvals/owner-self-approval.ts'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { members, users } from '../db/schema/auth.ts'
import { assignmentCommands, assignments } from '../db/schema/housekeeping.ts'
import { rooms } from '../db/schema/rooms.ts'
import { notifyInEvent } from '../notifications/notify.ts'
import { holdBookingHotel, type Reader, type Tx } from '../reservations/context.ts'
import { setInTx } from '../rooms/status/set-status.ts'
import {
  type Access,
  requireFeature,
  requirePermission,
  scopeToProperties,
} from '../tenancy/access.ts'
import { refuseShift } from './progress.ts'

type Ask = ReturnType<typeof inspectInputSchema.parse>

export const INSPECT_ONLY =
  'Only housekeeping supervisors and GMs inspect rooms. Ask your supervisor.'

const SKEW_MS = 5 * 60 * 1000
const KEY_CONSTRAINT = 'assignment_commands_organization_id_idempotency_key_unique'

async function current(db: Reader, assignmentId: string) {
  const [row] = await db
    .select({ status: assignments.status, number: rooms.number })
    .from(assignments)
    .innerJoin(rooms, eq(rooms.id, assignments.roomId))
    .where(eq(assignments.id, assignmentId))
  return row
}

async function replay(db: Reader, access: Access, ask: Ask): Promise<InspectResult | null> {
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
        eq(assignmentCommands.propertyId, ask.propertyId),
        scopeToProperties(access, assignmentCommands.propertyId),
      ),
    )
  if (!receipt) return null
  if (receipt.assignmentId !== ask.assignmentId || receipt.step !== ask.result) {
    throw new ORPCError('CONFLICT', {
      message: 'This change was already saved.',
      data: { code: 'IDEMPOTENCY_CONFLICT' },
    })
  }
  const now = await current(db, receipt.assignmentId)
  return {
    assignmentId: receipt.assignmentId,
    number: now?.number ?? '',
    outcome: receipt.outcome,
    status: now?.status ?? 'done',
    message: receipt.message,
  }
}

const attendant = alias(members, 'attendant')
const attendantUser = alias(users, 'attendant_user')

async function inspectInTx(tx: Tx, access: Access, ask: Ask): Promise<InspectResult> {
  // Two sends of one key wait for each other (the same lock name as progress: one key space).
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
      message: "We couldn't find that room to inspect. Refresh Inspections.",
    })
  }
  // The same lock as assigning, Start and Done, so nothing moves the room while it is inspected.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`hk-assign:${hotel.id}:${shift.businessDate}`}, 0))`,
  )
  const [row] = await tx
    .select({
      id: assignments.id,
      roomId: assignments.roomId,
      status: assignments.status,
      attendantId: assignments.attendantMemberId,
      attendantName: attendantUser.name,
      number: rooms.number,
      doneAt: assignments.doneAt,
      failCount: assignments.failCount,
    })
    .from(assignments)
    .innerJoin(rooms, eq(rooms.id, assignments.roomId))
    .innerJoin(attendant, eq(attendant.id, assignments.attendantMemberId))
    .innerJoin(attendantUser, eq(attendantUser.id, attendant.userId))
    .where(where)
    .for('update', { of: assignments })
  if (!row) throw new ORPCError('NOT_FOUND', { message: "We couldn't find that room." })
  // Nobody passes their own work, except the owner (D41: the owner never waits for a second
  // person); theirs is marked self-approved and listed on the owner's report.
  const ownWork = row.attendantId === access.memberId
  const ownerOwn = ownWork && ownerSelfApproves(access)
  if (ownWork && !ownerOwn) {
    throw new ORPCError('FORBIDDEN', {
      message: `You cleaned ${row.number}. Another supervisor or the GM inspects it.`,
      data: { code: 'OWN_ROOM' },
    })
  }

  const now = new Date()
  const sent = new Date(ask.occurredAt)
  // Not in the future, and not before the room was done (a phone clock far behind).
  const at =
    sent.getTime() > now.getTime() + SKEW_MS
      ? now
      : row.doneAt && sent.getTime() < row.doneAt.getTime()
        ? row.doneAt
        : sent
  let change = inspectionChange(row.status, ask.result)
  if (change !== 'apply' && change !== 'unchanged') throw refuseShift(row.number, change)
  let outcome: InspectResult['outcome'] = change === 'unchanged' ? 'unchanged' : 'applied'
  let message: string | null = null
  // A result from the outbox made before the attendant's latest Done was about an earlier clean
  // (sent back and done again meanwhile): recorded, never applied to work nobody looked at.
  if (change === 'apply' && row.doneAt && sent.getTime() < row.doneAt.getTime() - SKEW_MS) {
    change = 'unchanged'
    outcome = 'superseded'
    message = `${row.number} was cleaned again at ${clockAt(row.doneAt, hotel.timeZone)}, after your inspection. Inspect it again.`
  }
  // A second send-back by someone else: their items and note aren't added, so say so.
  if (change === 'unchanged' && ask.result === 'fail' && row.status === 'reclean') {
    outcome = 'superseded'
    message = `${row.number} was already sent back. Your notes weren't added.`
  }
  if (change === 'apply') {
    const pass = ask.result === 'pass'
    await tx
      .update(assignments)
      .set(
        pass
          ? {
              status: 'inspected',
              inspectedAt: at,
              inspectedByMemberId: access.memberId,
              failItems: null,
              failNote: null,
              updatedAt: now,
            }
          : {
              status: 'reclean',
              inspectedAt: at,
              inspectedByMemberId: access.memberId,
              failCount: row.failCount + 1,
              failItems: ask.failedItems,
              failNote: ask.note || null,
              // Done again later; the next Start sets its own time.
              doneAt: null,
              updatedAt: now,
            },
      )
      .where(eq(assignments.id, row.id))
    const status = await setInTx(tx, access, {
      idempotencyKey: ask.idempotencyKey,
      propertyId: hotel.id,
      roomId: row.roomId,
      status: pass ? 'inspected' : 'dirty',
      occurredAt: at.toISOString(),
      source: 'inspection',
    })
    if (status.outcome === 'superseded') {
      outcome = 'superseded'
      message = status.message
    }
    // From the outbox: it happened a while before it reached the server.
    const late = now.getTime() - at.getTime() > 60_000
    await recordAudit(tx, access, {
      action: pass ? 'room.inspection_passed' : 'room.inspection_failed',
      entityType: 'room',
      entityId: row.roomId,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      before: { number: row.number, assignmentStatus: row.status, fails: row.failCount },
      after: {
        number: row.number,
        attendantName: row.attendantName,
        assignmentStatus: pass ? 'inspected' : 'reclean',
        occurredAt: at.toISOString(),
        syncedAt: late ? now.toISOString() : null,
        ...(ownerOwn ? selfApprovedMark : {}),
        ...(pass
          ? {}
          : {
              failedItems: ask.failedItems,
              note: ask.note || null,
              fails: row.failCount + 1,
            }),
      },
    })
    if (ownerOwn) {
      await recordSelfApproval(tx, access, {
        kind: 'room_inspection',
        kindLabel: 'Room inspection',
        entityType: 'room',
        entityId: row.roomId,
        reference: `Room ${row.number}`,
        amount: null,
        hotel: {
          id: hotel.id,
          name: hotel.name,
          businessDate: hotel.businessDate,
          live: hotel.live,
        },
      })
    }
    // Stage 2 brick 6: the attendant sees it in her bell, once per send-back.
    if (!pass && !ownWork) {
      await notifyInEvent(tx, {
        organizationId: access.organizationId,
        propertyId: hotel.id,
        eventKey: `${row.id}:${row.failCount + 1}`,
        memberIds: [row.attendantId],
        subject: {
          kind: 'room_sent_back',
          roomId: row.roomId,
          roomNumber: row.number,
          byName: access.userName,
          note: ask.note || null,
        },
      })
    }
  }
  await tx.insert(assignmentCommands).values({
    organizationId: access.organizationId,
    propertyId: hotel.id,
    assignmentId: row.id,
    idempotencyKey: ask.idempotencyKey,
    step: ask.result,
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

export async function inspectRoom(
  db: Pick<Database, 'transaction' | 'select'>,
  access: Access,
  input: InspectInput,
): Promise<InspectResult> {
  requireFeature(access, 'housekeeping')
  requirePermission(access, 'housekeeping.inspect', INSPECT_ONLY)
  const ask = inspectInputSchema.parse(input)
  try {
    return await db.transaction((tx) => inspectInTx(tx, access, ask))
  } catch (error) {
    // The same key sent twice at once from two places: the first one's answer.
    if (isUniqueViolation(error) && violatedConstraint(error) === KEY_CONSTRAINT) {
      const replayed = await replay(db, access, ask)
      if (replayed) return replayed
    }
    throw error
  }
}
