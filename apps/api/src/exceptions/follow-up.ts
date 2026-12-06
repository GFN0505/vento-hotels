// The follow-up on any exception in the owner's report (spec: docs/specs/stage-2-quick-turns.md,
// "Notes and Mark reviewed"). Reading needs the report's own permission; notes, Ask, Mark reviewed
// and Reopen need `exception.review` at the hotel. The exception must be one the report lists for
// that hotel and business date (an audit event's id, or an unmatched payment's), so nobody attaches
// notes to anything else. Each write runs in one transaction under an advisory lock on the device's
// key: a resend answers with the follow-up as it is and applies nothing again. Online only.
import { ORPCError } from '@orpc/server'
import {
  type AddExceptionNoteInput,
  addExceptionNoteInputSchema,
  EXCEPTION_LABELS,
  type ExceptionType,
  type FollowUp,
  type FollowUpInput,
  followUpInputSchema,
  type ReviewExceptionInput,
  reviewExceptionInputSchema,
} from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { exceptionCommands, exceptionFollowUps, exceptionNotes } from '../db/schema/exceptions.ts'
import { notifyInEvent } from '../notifications/notify.ts'
import { exceptionsOf } from '../owner-report/exceptions.ts'
import { requireOwnerReport } from '../owner-report/read.ts'
import { type BookingHotel, readBookingHotel } from '../reservations/context.ts'
import { type Access, can, requirePermission } from '../tenancy/access.ts'
import { hotelGm } from './gm.ts'

type Reader = Pick<Database, 'select' | 'execute'>
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
type Db = Pick<Database, 'select' | 'execute' | 'transaction'>
type Ref = { propertyId: string; date: string; exceptionId: string }

export const REVIEW_ONLY = 'Only the owner, GMs and finance add notes and mark exceptions reviewed.'

const notFound = () =>
  new ORPCError('NOT_FOUND', {
    message: "We couldn't find that exception in this report.",
    data: { code: 'EXCEPTION_NOT_FOUND' },
  })

// "Room 304 · Quick turn": what an exception is about, for the GM's alert.
function aboutOf(type: ExceptionType, title: string) {
  const what = title.match(/Room \S+/)?.[0] ?? title.split(' · ')[0] ?? title
  const short = what.length > 60 ? `${what.slice(0, 59)}…` : what
  return `${short} · ${EXCEPTION_LABELS[type].one}`
}

// The hotel within reach, and the exception listed on its report for that date.
async function requireException(
  db: Reader,
  access: Access,
  ref: Ref,
): Promise<{ hotel: BookingHotel; about: string }> {
  const hotel = await readBookingHotel(db, access, ref.propertyId)
  const groups = await exceptionsOf(
    db,
    access,
    { ...hotel, live: hotel.liveSince !== null },
    ref.date,
  )
  for (const group of groups) {
    const item = group.items.find((i) => i.id === ref.exceptionId)
    if (item) return { hotel, about: aboutOf(group.type, item.title) }
  }
  throw notFound()
}

async function rowOf(db: Pick<Database, 'select'>, access: Access, ref: Ref) {
  const [row] = await db
    .select()
    .from(exceptionFollowUps)
    .where(
      and(
        eq(exceptionFollowUps.organizationId, access.organizationId),
        eq(exceptionFollowUps.propertyId, ref.propertyId),
        eq(exceptionFollowUps.exceptionId, ref.exceptionId),
      ),
    )
  return row
}

async function view(db: Reader, access: Access, ref: Ref): Promise<FollowUp> {
  const row = await rowOf(db, access, ref)
  const notes = row
    ? await db
        .select()
        .from(exceptionNotes)
        .where(eq(exceptionNotes.followUpId, row.id))
        .orderBy(asc(exceptionNotes.createdAt))
    : []
  const gm = await hotelGm(db, access.organizationId, ref.propertyId)
  return {
    exceptionId: ref.exceptionId,
    notes: notes.map((n) => ({
      id: n.id,
      text: n.text,
      byName: n.byName,
      toName: n.toName,
      at: n.createdAt.toISOString(),
    })),
    reviewed:
      row?.reviewedAt && row.reviewedByName
        ? { byName: row.reviewedByName, at: row.reviewedAt.toISOString() }
        : null,
    gm: gm && gm.memberId !== access.memberId ? { name: gm.name } : null,
    canReview: can(access, 'exception.review'),
  }
}

export async function readFollowUp(
  db: Reader,
  access: Access,
  raw: FollowUpInput,
): Promise<FollowUp> {
  requireOwnerReport(access)
  const input = followUpInputSchema.parse(raw)
  await requireException(db, access, input)
  return view(db, access, input)
}

type Kind = 'note' | 'reviewed' | 'reopened'

// The command's receipt (its lock already held): false when it is new. A key used for another
// exception or another kind of write is refused.
async function replayed(tx: Tx, access: Access, key: string, kind: Kind, ref: Ref) {
  const [done] = await tx
    .select({ kind: exceptionCommands.kind, exceptionId: exceptionFollowUps.exceptionId })
    .from(exceptionCommands)
    .innerJoin(exceptionFollowUps, eq(exceptionFollowUps.id, exceptionCommands.followUpId))
    .where(
      and(
        eq(exceptionCommands.organizationId, access.organizationId),
        eq(exceptionCommands.idempotencyKey, key),
      ),
    )
  if (!done) return false
  if (done.kind !== kind || done.exceptionId !== ref.exceptionId) {
    throw new ORPCError('CONFLICT', {
      message: 'This change was already saved.',
      data: { code: 'IDEMPOTENCY_CONFLICT' },
    })
  }
  return true
}

// The follow-up row, made on first use, held for this transaction.
async function holdRow(tx: Tx, access: Access, ref: Ref) {
  await tx
    .insert(exceptionFollowUps)
    .values({
      organizationId: access.organizationId,
      propertyId: ref.propertyId,
      exceptionId: ref.exceptionId,
      businessDate: ref.date,
    })
    .onConflictDoNothing()
  const [row] = await tx
    .select()
    .from(exceptionFollowUps)
    .where(
      and(
        eq(exceptionFollowUps.organizationId, access.organizationId),
        eq(exceptionFollowUps.propertyId, ref.propertyId),
        eq(exceptionFollowUps.exceptionId, ref.exceptionId),
      ),
    )
    .for('update')
  if (!row) throw notFound()
  return row
}

async function write(
  db: Db,
  access: Access,
  ref: Ref,
  key: string,
  kind: Kind,
  apply: (
    tx: Tx,
    row: typeof exceptionFollowUps.$inferSelect,
    hotel: BookingHotel,
    about: string,
  ) => Promise<void>,
): Promise<FollowUp> {
  requireOwnerReport(access)
  requirePermission(access, 'exception.review', REVIEW_ONLY)
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`exception:${access.organizationId}:${key}`}, 0))`,
    )
    // Scope first, so a resend is answered only within the hotel and report it belongs to.
    const { hotel, about } = await requireException(tx, access, ref)
    if (await replayed(tx, access, key, kind, ref)) return view(tx, access, ref)
    const row = await holdRow(tx, access, ref)
    await apply(tx, row, hotel, about)
    await tx.insert(exceptionCommands).values({
      organizationId: access.organizationId,
      followUpId: row.id,
      kind,
      idempotencyKey: key,
    })
    return view(tx, access, ref)
  })
}

const auditBase = (hotel: BookingHotel, ref: Ref) => ({
  entityType: 'exception',
  entityId: ref.exceptionId,
  propertyId: hotel.id,
  businessDate: hotel.businessDate,
})

export async function addExceptionNote(
  db: Db,
  access: Access,
  raw: AddExceptionNoteInput,
): Promise<FollowUp> {
  const input = addExceptionNoteInputSchema.parse(raw)
  return write(db, access, input, input.idempotencyKey, 'note', async (tx, row, hotel, about) => {
    const gm = input.ask ? await hotelGm(tx, access.organizationId, hotel.id) : null
    if (input.ask && (!gm || gm.memberId === access.memberId)) {
      throw new ORPCError('CONFLICT', {
        message: `${hotel.name} has no GM to ask. Add a note instead.`,
        data: { code: 'NO_GM' },
      })
    }
    const [note] = await tx
      .insert(exceptionNotes)
      .values({
        organizationId: access.organizationId,
        followUpId: row.id,
        text: input.text,
        byMemberId: access.memberId,
        byName: access.userName,
        toMemberId: gm?.memberId ?? null,
        toName: gm?.name ?? null,
      })
      .returning({ id: exceptionNotes.id })
    // Asked: the GM alone gets a bell alert, in this transaction. Staff named on the exception are
    // never notified (the alert is named to the GM, never to roles).
    if (gm && note) {
      await notifyInEvent(tx, {
        organizationId: access.organizationId,
        propertyId: hotel.id,
        eventKey: note.id,
        memberIds: [gm.memberId],
        subject: {
          kind: 'exception_asked',
          exceptionId: input.exceptionId,
          reportDate: input.date,
          about,
          byName: access.userName,
          note: firstLine(input.text),
        },
      })
    }
    await recordAudit(tx, access, {
      action: 'exception.note_added',
      ...auditBase(hotel, input),
      after: {
        exceptionId: input.exceptionId,
        reportDate: input.date,
        text: input.text,
        askedMemberId: gm?.memberId ?? null,
        askedName: gm?.name ?? null,
      },
    })
  })
}

const firstLine = (text: string) => {
  const line = text.split('\n')[0]?.trim() ?? text
  return line.length > 140 ? `${line.slice(0, 139)}…` : line
}

export async function markExceptionReviewed(
  db: Db,
  access: Access,
  raw: ReviewExceptionInput,
): Promise<FollowUp> {
  const input = reviewExceptionInputSchema.parse(raw)
  return write(db, access, input, input.idempotencyKey, 'reviewed', async (tx, row, hotel) => {
    if (row.reviewedAt) return
    const now = new Date()
    await tx
      .update(exceptionFollowUps)
      .set({
        reviewedAt: now,
        reviewedByMemberId: access.memberId,
        reviewedByName: access.userName,
        updatedAt: now,
      })
      .where(eq(exceptionFollowUps.id, row.id))
    await recordAudit(tx, access, {
      action: 'exception.reviewed',
      ...auditBase(hotel, input),
      before: { reviewed: false },
      after: { exceptionId: input.exceptionId, reportDate: input.date, reviewed: true },
    })
  })
}

export async function reopenException(
  db: Db,
  access: Access,
  raw: ReviewExceptionInput,
): Promise<FollowUp> {
  const input = reviewExceptionInputSchema.parse(raw)
  return write(db, access, input, input.idempotencyKey, 'reopened', async (tx, row, hotel) => {
    if (!row.reviewedAt) return
    await tx
      .update(exceptionFollowUps)
      .set({
        reviewedAt: null,
        reviewedByMemberId: null,
        reviewedByName: null,
        updatedAt: new Date(),
      })
      .where(eq(exceptionFollowUps.id, row.id))
    await recordAudit(tx, access, {
      action: 'exception.reopened',
      ...auditBase(hotel, input),
      before: {
        reviewed: true,
        reviewedByName: row.reviewedByName,
        reviewedAt: row.reviewedAt.toISOString(),
      },
      after: { exceptionId: input.exceptionId, reportDate: input.date, reviewed: false },
    })
  })
}
