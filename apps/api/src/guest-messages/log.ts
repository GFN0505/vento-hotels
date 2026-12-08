// Guests › Messages › Log (spec: flow 6): every message to a hotel's guests, newest first, with
// filters and search, recipients masked; the reservation detail shows one booking's. Send again on
// a failed message re-queues that same row (the one resend, by a person, audited). The log: anyone
// who can read reservations at the hotel; Send again: reservation.manage or guest_messages.setup.
import { ORPCError } from '@orpc/server'
import {
  type GuestMessageLog,
  type GuestMessageLogInput,
  type GuestMessageRow,
  guestMessageLogInputSchema,
  maskEmail,
  maskPhone,
  pageOffset,
} from '@vento/shared'
import { and, count, desc, eq, ilike, or, type SQL, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { guestMessages } from '../db/schema/guest-messages.ts'
import { guests, reservations } from '../db/schema/reservations.ts'
import { properties } from '../db/schema/tenancy.ts'
import type { JobQueue } from '../jobs/queue.ts'
import { type Access, can, requireListableHotel } from '../tenancy/access.ts'
import {
  MESSAGE_RESENDERS,
  type MessageDeps,
  nudgeSender,
  requireMessageLog,
  requireMessageResend,
} from './context.ts'

type Db = MessageDeps['db']

const masked = (channel: string | null, recipient: string | null) =>
  !recipient ? null : channel === 'email' ? maskEmail(recipient) : maskPhone(recipient)

const columns = {
  id: guestMessages.id,
  createdAt: guestMessages.createdAt,
  sentAt: guestMessages.sentAt,
  reservationId: guestMessages.reservationId,
  reservationNumber: reservations.number,
  firstName: guests.firstName,
  lastName: guests.lastName,
  recipient: guestMessages.recipient,
  kind: guestMessages.kind,
  channel: guestMessages.channel,
  status: guestMessages.status,
  reason: guestMessages.reason,
  redactedAt: guestMessages.redactedAt,
}

type Selected = {
  id: string
  createdAt: Date
  sentAt: Date | null
  reservationId: string
  reservationNumber: string
  firstName: string
  lastName: string
  recipient: string | null
  kind: GuestMessageRow['kind']
  channel: GuestMessageRow['channel']
  status: GuestMessageRow['status']
  reason: string | null
  redactedAt: Date | null
}

function viewOf(row: Selected, mayResend: boolean): GuestMessageRow {
  return {
    id: row.id,
    at: (row.sentAt ?? row.createdAt).toISOString(),
    reservationId: row.reservationId,
    reservationNumber: row.reservationNumber,
    guestName: `${row.firstName} ${row.lastName}`.trim(),
    recipient: masked(row.channel, row.recipient),
    kind: row.kind,
    channel: row.channel,
    status: row.status,
    reason: row.reason,
    canResend: mayResend && row.status === 'failed' && row.channel !== null && !row.redactedAt,
  }
}

function base(db: Pick<Db, 'select'>) {
  return db
    .select(columns)
    .from(guestMessages)
    .innerJoin(
      reservations,
      and(
        eq(reservations.organizationId, guestMessages.organizationId),
        eq(reservations.id, guestMessages.reservationId),
      ),
    )
    .innerJoin(
      guests,
      and(
        eq(guests.organizationId, guestMessages.organizationId),
        eq(guests.id, guestMessages.guestId),
      ),
    )
    .$dynamic()
}

export async function listMessages(
  db: Db,
  access: Access,
  input: GuestMessageLogInput,
): Promise<GuestMessageLog> {
  requireMessageLog(access)
  const ask = guestMessageLogInputSchema.parse(input)
  const mayResend = MESSAGE_RESENDERS.some((permission) => can(access, permission))
  const hotel = await requireListableHotel(db, access, ask.propertyId)
  const [zone] = await db
    .select({ timeZone: properties.timeZone })
    .from(properties)
    .where(eq(properties.id, hotel.id))
  const timeZone = zone?.timeZone ?? 'Africa/Lagos'
  const localDay = sql`(${guestMessages.createdAt} at time zone ${timeZone})::date`
  const term = ask.search ? `%${ask.search.replace(/[%_\\]/g, '\\$&')}%` : null
  const filters: (SQL | undefined)[] = [
    eq(guestMessages.organizationId, access.organizationId),
    eq(guestMessages.propertyId, hotel.id),
    ask.kind ? eq(guestMessages.kind, ask.kind) : undefined,
    ask.channel ? eq(guestMessages.channel, ask.channel) : undefined,
    ask.status ? eq(guestMessages.status, ask.status) : undefined,
    ask.from ? sql`${localDay} >= ${ask.from}::date` : undefined,
    ask.to ? sql`${localDay} <= ${ask.to}::date` : undefined,
    ask.reservationId ? eq(guestMessages.reservationId, ask.reservationId) : undefined,
    term
      ? or(
          ilike(sql`${guests.firstName} || ' ' || ${guests.lastName}`, term),
          ilike(reservations.number, term),
        )
      : undefined,
  ]
  const where = and(...filters)
  const [rows, [total]] = await Promise.all([
    base(db)
      .where(where)
      .orderBy(desc(guestMessages.createdAt), desc(guestMessages.id))
      .limit(ask.pageSize)
      .offset(pageOffset(ask)),
    db
      .select({ n: count() })
      .from(guestMessages)
      .innerJoin(
        reservations,
        and(
          eq(reservations.organizationId, guestMessages.organizationId),
          eq(reservations.id, guestMessages.reservationId),
        ),
      )
      .innerJoin(
        guests,
        and(
          eq(guests.organizationId, guestMessages.organizationId),
          eq(guests.id, guestMessages.guestId),
        ),
      )
      .where(where),
  ])
  return {
    items: rows.map((row) => viewOf(row, mayResend)),
    page: ask.page,
    pageSize: ask.pageSize,
    total: total?.n ?? 0,
    timeZone,
  }
}

const notFound = () => new ORPCError('NOT_FOUND', { message: "We couldn't find that message" })

export async function resendMessage(
  deps: { db: Db; queue?: JobQueue | undefined },
  access: Access,
  input: { propertyId: string; id: string },
): Promise<GuestMessageRow> {
  requireMessageResend(access)
  const hotel = await requireListableHotel(deps.db, access, input.propertyId)
  const view = await deps.db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(guestMessages)
      .where(
        and(
          eq(guestMessages.id, input.id),
          eq(guestMessages.organizationId, access.organizationId),
          eq(guestMessages.propertyId, hotel.id),
        ),
      )
      .for('update')
    if (!row) throw notFound()
    if (row.status !== 'failed' || !row.channel || row.redactedAt) {
      throw new ORPCError('CONFLICT', {
        message:
          row.status === 'queued'
            ? 'This message is already waiting to go.'
            : 'Only a failed message can be sent again.',
      })
    }
    await tx
      .update(guestMessages)
      .set({
        status: 'queued',
        reason: null,
        attempts: 0,
        resends: row.resends + 1,
        sendAfter: new Date(),
        claimedAt: null,
        sendingAt: null,
        failedAt: null,
        providerMessageId: null,
        updatedAt: new Date(),
      })
      .where(eq(guestMessages.id, row.id))
    const [businessDay] = await tx
      .select({ businessDate: properties.businessDate })
      .from(properties)
      .where(eq(properties.id, hotel.id))
    await recordAudit(tx, access, {
      action: 'guest_message.resent',
      entityType: 'guest_message',
      entityId: row.id,
      propertyId: hotel.id,
      businessDate: businessDay?.businessDate ?? null,
      before: { kind: row.kind, channel: row.channel, status: row.status, reason: row.reason },
      after: { kind: row.kind, channel: row.channel, status: 'queued' },
    })
    const [fresh] = await base(tx).where(
      and(eq(guestMessages.organizationId, access.organizationId), eq(guestMessages.id, row.id)),
    )
    if (!fresh) throw notFound()
    return viewOf(fresh, true)
  })
  nudgeSender(deps.queue)
  return view
}
