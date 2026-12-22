// Step 5 (spec: "Step 5: roll the business date"): one transaction, the hotel row FOR UPDATE, which
// waits for in-flight desk transactions (they hold it FOR SHARE) and keeps anything new off the date
// after it. Re-checks that no in-house night on or before D is uncharged, expires the date's
// approvals, closes settled folios, sets rooms back in service and occupied rooms to dirty, applies a scheduled owning
// company or VAT change, writes the day close with its reconciliation, moves the date one day on
// (and marks the hotel live on its first audit), and completes the run.
import { addDays, dec, toAmount } from '@vento/shared'
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm'
import { recordAudit, recordAuditMany } from '../audit/record.ts'
import { approvals } from '../db/schema/approvals.ts'
import { folios } from '../db/schema/folios.ts'
import { dayCloses, nightAuditRuns } from '../db/schema/night-audit.ts'
import { stays } from '../db/schema/reservations.ts'
import { roomOutOfOrder, rooms } from '../db/schema/rooms.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { loadHotel } from '../finance/context.ts'
import type { Tx } from '../folios/context.ts'
import { notifyInEvent, settleAlerts } from '../notifications/notify.ts'
import { setStatusInTx } from '../rooms/status/set-status.ts'
import type { Access } from '../tenancy/access.ts'
import { applyScheduledEntityChange, applyScheduledVatChange } from '../tenancy/scheduled-entity.ts'
import { type AuditDb, lockHotel, type RunRow } from './context.ts'
import { buildFigures } from './day-close.ts'
import { naira, notBalanced } from './errors.ts'
import { pendingStayIds } from './pending.ts'

export class StillToPost extends Error {}

async function expireApprovals(tx: Tx, access: Access, propertyId: string, D: string, now: Date) {
  const due = and(
    eq(approvals.organizationId, access.organizationId),
    eq(approvals.propertyId, propertyId),
    lte(approvals.businessDate, D),
    or(
      eq(approvals.status, 'pending'),
      and(eq(approvals.status, 'approved'), isNull(approvals.usedAt)),
    ),
  )
  const ids = (
    await tx
      .select({ id: approvals.id })
      .from(approvals)
      .where(due)
      .orderBy(asc(approvals.id))
      .for('update')
  ).map((r) => r.id)
  if (!ids.length) return 0
  const expired = await tx
    .update(approvals)
    .set({ status: 'expired', draft: null, updatedAt: now })
    .where(and(inArray(approvals.id, ids), due))
    .returning({ id: approvals.id, answeredAt: approvals.answeredAt, kind: approvals.kind })
  for (const row of expired) {
    await recordAudit(tx, access, {
      action: 'approval.expired',
      entityType: 'approval',
      entityId: row.id,
      propertyId,
      businessDate: D,
      after: {
        approvalId: row.id,
        kind: row.kind,
        was: row.answeredAt ? 'approved' : 'pending',
        reason: 'business_date_closed',
        via: 'night_audit_job',
      },
    })
  }
  return expired.length
}

async function closeFolios(tx: Tx, access: Access, propertyId: string, D: string, now: Date) {
  const closed = await tx
    .update(folios)
    .set({ status: 'closed', updatedAt: now })
    .where(
      and(
        eq(folios.organizationId, access.organizationId),
        eq(folios.propertyId, propertyId),
        eq(folios.status, 'settled'),
        lte(folios.settledBusinessDate, D),
      ),
    )
    .returning({ id: folios.id, letter: folios.letter, stayId: folios.stayId })
  // One event per folio, so each folio's own history shows when night audit closed it.
  await recordAuditMany(
    tx,
    access,
    closed.map((f) => ({
      action: 'folio.closed',
      entityType: 'folio',
      entityId: f.id,
      propertyId,
      businessDate: D,
      before: { status: 'settled' },
      after: { status: 'closed', folio: f.letter, stayId: f.stayId, by: 'night_audit' },
    })),
  )
  return closed.map((f) => f.id)
}

// Rooms whose out-of-order period ends tonight (Back in service = D + 1): dirty, for housekeeping
// to check, unless already dirty (set by the person who ended it).
async function backInService(tx: Tx, access: Access, propertyId: string, D: string) {
  const due = await tx
    .select({
      roomId: roomOutOfOrder.roomId,
      number: rooms.number,
      status: rooms.housekeepingStatus,
    })
    .from(roomOutOfOrder)
    .innerJoin(rooms, eq(rooms.id, roomOutOfOrder.roomId))
    .where(
      and(
        eq(roomOutOfOrder.organizationId, access.organizationId),
        eq(roomOutOfOrder.propertyId, propertyId),
        eq(roomOutOfOrder.status, 'active'),
        eq(roomOutOfOrder.backInService, addDays(D, 1)),
        isNull(rooms.archivedAt),
      ),
    )
    .orderBy(asc(rooms.id))
  const set: string[] = []
  for (const room of due) {
    await tx.select({ id: rooms.id }).from(rooms).where(eq(rooms.id, room.roomId)).for('update')
    if (room.status === 'dirty') continue
    await setStatusInTx(tx, access, {
      propertyId,
      businessDate: D,
      roomId: room.roomId,
      status: 'dirty',
      source: 'back_in_service',
      causedBy: { via: 'night_audit_job' },
    })
    set.push(room.number)
  }
  return set
}

// Rooms occupied tonight (a checked-in stay with arrival ≤ D < departure): dirty for the morning,
// one audited change per room (plan ⚑ 4), unless already dirty. The seed's last night passes when
// it happened (`at`) and skips rooms changed after `keepAfter`, since it runs after the desk's
// morning changes (a later change wins, as on the status service).
export async function stayoversDirty(
  tx: Tx,
  access: Access,
  propertyId: string,
  D: string,
  at?: Date,
  keepAfter?: Date,
): Promise<string[]> {
  const occupied = await tx
    .selectDistinct({
      roomId: rooms.id,
      number: rooms.number,
      status: rooms.housekeepingStatus,
      statusAt: rooms.housekeepingStatusAt,
    })
    .from(stays)
    .innerJoin(rooms, eq(rooms.id, stays.roomId))
    .where(
      and(
        eq(stays.organizationId, access.organizationId),
        eq(stays.propertyId, propertyId),
        eq(stays.status, 'checked_in'),
        isNotNull(stays.roomId),
        lte(stays.arrival, D),
        gt(stays.departure, D),
        isNull(rooms.archivedAt),
      ),
    )
    .orderBy(asc(rooms.id))
  if (!occupied.length) return []
  // Every room locked in one statement, in id order (lock step 3).
  const locked = new Map(
    (
      await tx
        .select({
          id: rooms.id,
          status: rooms.housekeepingStatus,
          statusAt: rooms.housekeepingStatusAt,
        })
        .from(rooms)
        .where(
          inArray(
            rooms.id,
            occupied.map((room) => room.roomId),
          ),
        )
        .orderBy(asc(rooms.id))
        .for('update')
    ).map((row) => [row.id, row]),
  )
  const set: string[] = []
  for (const room of occupied) {
    const current = locked.get(room.roomId)
    if (!current || current.status === 'dirty') continue
    if (keepAfter && current.statusAt && current.statusAt.getTime() > keepAfter.getTime()) continue
    await setStatusInTx(tx, access, {
      propertyId,
      businessDate: D,
      roomId: room.roomId,
      status: 'dirty',
      source: 'stayover',
      causedBy: { via: 'night_audit_job' },
      ...(at ? { at } : {}),
    })
    set.push(room.number)
  }
  return set.sort()
}

export type RollResult = { dayCloseId: string; rolled: boolean }

export async function rollInTx(
  tx: Tx,
  access: Access,
  runId: string,
  propertyId: string,
  options: { now?: Date | undefined; rollDate?: boolean } = {},
): Promise<RollResult | null> {
  const now = options.now ?? new Date()
  const hotel = await lockHotel(tx, access, propertyId)
  const [run] = await tx
    .select()
    .from(nightAuditRuns)
    .where(eq(nightAuditRuns.id, runId))
    .for('update')
  if (!run || run.status === 'completed') return null
  const D = run.businessDate
  const rollDate = options.rollDate ?? true
  // Already rolled by another worker: the run ends with it.
  if (rollDate && hotel.businessDate !== D) return null
  if ((await pendingStayIds(tx, access, hotel, D)).length) throw new StillToPost()
  const approvalsExpired = rollDate ? await expireApprovals(tx, access, hotel.id, D, now) : 0
  const foliosClosed = rollDate ? await closeFolios(tx, access, hotel.id, D, now) : []
  const roomsBack = rollDate ? await backInService(tx, access, hotel.id, D) : []
  const stayovers = rollDate ? await stayoversDirty(tx, access, hotel.id, D) : []
  const [entity] = await tx
    .select({ vat: entities.vatRegistered })
    .from(entities)
    .where(eq(entities.id, hotel.entityId))
  const { figures, off } = await buildFigures(
    tx,
    { organizationId: access.organizationId, propertyId: hotel.id },
    D,
    { hotel: await loadHotel(tx, access, hotel.id), access },
  )
  if (off) throw notBalanced(`${naira(off.difference)} on ${off.label}`)
  const firstClose = hotel.liveSince === null
  const next = addDays(D, 1)
  const actor = { ...access, deviceId: run.deviceId }
  const entityChanged = rollDate
    ? await applyScheduledEntityChange(tx, actor, { id: hotel.id, newBusinessDate: next })
    : false
  const vatChanged = rollDate
    ? await applyScheduledVatChange(tx, actor, { id: hotel.id, newBusinessDate: next })
    : false
  const [close] = await tx
    .insert(dayCloses)
    .values({
      organizationId: access.organizationId,
      propertyId: hotel.id,
      businessDate: D,
      entityId: hotel.entityId,
      entityName: hotel.entityName,
      vatRegistered: entity?.vat ?? false,
      runId: run.id,
      closedAt: now,
      closedByMemberId: run.startedByMemberId,
      closedByName: run.startedByName,
      firstClose,
      figures,
    })
    .returning({ id: dayCloses.id })
  if (!close) throw new Error('day close not written')
  if (rollDate) {
    await tx
      .update(properties)
      .set({ businessDate: next, ...(firstClose ? { liveSince: D } : {}), updatedAt: now })
      .where(eq(properties.id, hotel.id))
  }
  await tx
    .update(nightAuditRuns)
    .set({
      status: 'completed',
      step: 'closing',
      completedAt: now,
      dayCloseId: close.id,
      errorCode: null,
      version: run.version + 1,
      updatedAt: now,
    })
    .where(eq(nightAuditRuns.id, run.id))
  await recordAudit(tx, actor, {
    action: 'night_audit.completed',
    entityType: 'night_audit_run',
    entityId: run.id,
    propertyId: hotel.id,
    businessDate: D,
    before: { businessDate: D },
    after: {
      businessDate: next,
      dayCloseId: close.id,
      staysPosted: figures.posted.stays,
      nightsPosted: figures.posted.nights,
      grossPosted: figures.posted.gross,
      roomRevenue: toAmount(
        figures.revenue
          .filter((r) => r.source === 'room_night')
          .reduce((sum, r) => sum.plus(r.net), dec('0')),
      ),
      foliosClosed: { count: foliosClosed.length, ids: foliosClosed },
      approvalsExpired,
      roomsBackInService: roomsBack,
      stayoversDirty: stayovers,
      companyChangesApplied: { entity: entityChanged, vat: vatChanged },
      ...(firstClose ? { firstAudit: true, liveSince: D } : {}),
      via: 'night_audit_job',
    },
  })
  // Stage 2 brick 6: the GM and owner see the day closed in the bell; an earlier "stopped" alert
  // for this run no longer needs action.
  await settleAlerts(tx, {
    organizationId: access.organizationId,
    kind: 'night_audit_stopped',
    eventKeyPrefix: `${run.id}:`,
  })
  await notifyInEvent(tx, {
    organizationId: access.organizationId,
    propertyId: hotel.id,
    eventKey: run.id,
    subject: { kind: 'night_audit_finished', businessDate: D },
    at: now,
  })
  return { dayCloseId: close.id, rolled: rollDate }
}

export async function roll(db: AuditDb, access: Access, run: RunRow, now?: Date) {
  return db.transaction((tx) => rollInTx(tx, access, run.id, run.propertyId, { now }))
}
