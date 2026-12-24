// Who changed this? (brick 1g, the record_history tool): the activity of one booking, by its
// confirmation number, or of one bill, a folio by its number (VI-2611-0405-A) or a restaurant bill
// by its number at a hotel, newest first, capped. Each with the permission its history needs in the
// app: a booking's Activity is on the reservation page (reservation readers); a folio's and a
// bill's history is the audit trail (audit.view). Only the person's group and hotels: a number from
// elsewhere reads as not found, never confirming it exists, and the permissions are checked before
// any lookup, so a real number and a made-up one get the same answer without them. What changed is
// given without the guest: only non-personal fields show their values (an allowlist), others read
// "changed"; reasons and details lose the linked guests' names, long numbers, emails and @handles,
// and are cut to about 80 characters; notes typed on a cancel or no-show are left out.
import { RESERVATION_READERS } from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { folios } from '../../db/schema/folios.ts'
import { posChecks } from '../../db/schema/pos.ts'
import { guests, reservations, stays } from '../../db/schema/reservations.ts'
import type { Hotel } from '../../finance/context.ts'
import { listAudit } from '../../governance/service.ts'
import { ACTIVITY_CAP, reservationActivity } from '../../reservations/detail.ts'
import { can } from '../../tenancy/access.ts'
import { type Scope, ScopeProblem, scopeOf } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { allows, LIST_CAP, linkTo } from './common.ts'

export const historyInput = z.object({
  reference: z.string().trim().min(1).max(40),
  hotel: z
    .string()
    .max(120)
    .nullable()
    .transform((v) => (v === '' || v === null ? null : v)),
})

const NOT_FOUND =
  'No booking or bill with that number at the hotels you can see. Check the number (a booking looks like VI-2611-0405, a folio VI-2611-0405-A, a restaurant bill is its number at one hotel).'
const NO_BILLS = " A bill's history is in the audit log, which this person's role doesn't open."
const NO_ACCESS =
  "You don't have access to the history of bookings or bills (reservations or the audit log)."
const TEXT_CAP = 80

// Fields whose values never describe a person; any other field shows only as "changed".
const SHOWN_FIELDS = new Set([
  'amount',
  'method',
  'status',
  'currency',
  'lineTotal',
  'quantity',
  'qty',
  'roomNumber',
  'roomType',
  'arrival',
  'departure',
  'from',
  'to',
  'date',
  'businessDate',
  'serviceDate',
  'nights',
  'percent',
  'reasonLabel',
])

const escaped = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// The name pieces to take out: split on spaces and hyphens, 3 letters or more.
export const namePieces = (names: readonly (string | null)[]): string[] => [
  ...new Set(
    names
      .flatMap((n) => (n ?? '').split(/[\s-]+/))
      .map((p) => p.trim())
      .filter((p) => p.replace(/[^\p{L}]/gu, '').length >= 3),
  ),
]

// Words staff typed, made safe to send (exported for its test): emails, @handles and digit runs of
// 6 or more (phones, accounts, ID numbers, also written with spaces or dashes) out, the linked
// guests' names out as whole words, then cut to about 80 characters.
export function redacted(text: string | null, names: readonly string[]): string | null {
  if (!text) return text
  let out = text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/(^|[^\w])@\w+/g, '$1[handle]')
    .replace(/\+?\d[\d\s-]*\d/g, (run) => (run.replace(/\D/g, '').length >= 6 ? '[number]' : run))
  for (const piece of namePieces(names)) {
    out = out.replace(
      new RegExp(`(?<![\\p{L}\\p{N}])${escaped(piece)}(?![\\p{L}\\p{N}])`, 'giu'),
      'the guest',
    )
  }
  return out.length > TEXT_CAP ? `${out.slice(0, TEXT_CAP - 1).trimEnd()}…` : out
}

const shown = (value: unknown): string | null =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : null

// What changed between before and after, field by field (exported for its test): an allowlisted
// field with its values, any other field (or a nested value) only as "changed".
export function changesOf(before: unknown, after: unknown, names: readonly string[]): string[] {
  const b = (before ?? {}) as Record<string, unknown>
  const a = (after ?? {}) as Record<string, unknown>
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])]
  const lines: string[] = []
  for (const key of keys) {
    if (JSON.stringify(b[key]) === JSON.stringify(a[key])) continue
    const from = shown(b[key])
    const to = shown(a[key])
    const nested =
      (b[key] !== undefined && b[key] !== null && from === null) ||
      (a[key] !== undefined && a[key] !== null && to === null)
    const line =
      nested || !SHOWN_FIELDS.has(key)
        ? `${key} changed`
        : from === null
          ? `${key}: ${to}`
          : to === null
            ? `${key}: ${from} removed`
            : `${key}: ${from} → ${to}`
    lines.push(redacted(line, names) ?? line)
    if (lines.length >= 6) break
  }
  return lines
}

// "payment.voided" → "Payment voided".
const words = (action: string) => {
  const text = action.replace(/[._]/g, ' ').toLowerCase()
  return text.charAt(0).toUpperCase() + text.slice(1)
}

const whenIn = (at: Date | string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(at))

// Every guest linked to the reservation: each stay's guest, the booker, and each folio's payer.
async function guestNamesOf(ctx: ToolContext, reservationId: string): Promise<string[]> {
  const org = ctx.access.organizationId
  const [staying, booker, payers] = await Promise.all([
    ctx.db
      .select({ first: guests.firstName, last: guests.lastName })
      .from(stays)
      .innerJoin(guests, and(eq(guests.id, stays.guestId), eq(guests.organizationId, org)))
      .where(and(eq(stays.organizationId, org), eq(stays.reservationId, reservationId))),
    ctx.db
      .select({ first: guests.firstName, last: guests.lastName })
      .from(reservations)
      .innerJoin(guests, and(eq(guests.id, reservations.guestId), eq(guests.organizationId, org)))
      .where(and(eq(reservations.organizationId, org), eq(reservations.id, reservationId))),
    ctx.db
      .select({ payer: folios.payerName })
      .from(folios)
      .where(and(eq(folios.organizationId, org), eq(folios.reservationId, reservationId))),
  ])
  return namePieces([
    ...[...staying, ...booker].flatMap((g) => [g.first, g.last]),
    ...payers.map((p) => p.payer),
  ])
}

const hotelOf = (scope: Scope, id: string) => scope.hotels.find((h) => h.id === id)

type Found = {
  record: string
  hotel: Hotel
  total: number
  // The Activity reads the latest 50: past that the count is only "more than".
  capped: boolean
  note: string | null
  events: Record<string, unknown>[]
  link: ReturnType<typeof linkTo> | null
}

async function bookingHistory(ctx: ToolContext, scope: Scope, number: string) {
  const ids = scope.hotels.map((h) => h.id)
  const [found] = ids.length
    ? await ctx.db
        .select({
          id: reservations.id,
          propertyId: reservations.propertyId,
          number: reservations.number,
        })
        .from(reservations)
        .where(
          and(
            eq(reservations.organizationId, ctx.access.organizationId),
            inArray(reservations.propertyId, ids),
            sql`upper(${reservations.number}) = ${number}`,
          ),
        )
    : []
  if (!found) return null
  const hotel = hotelOf(scope, found.propertyId) as Hotel
  const [lines, names] = await Promise.all([
    reservationActivity(ctx.db, ctx.access, found.id, { withNotes: false }),
    guestNamesOf(ctx, found.id),
  ])
  return {
    record: `Booking ${found.number}`,
    hotel,
    total: lines.length,
    capped: lines.length >= ACTIVITY_CAP,
    note: 'Payments, voids and refunds are on the bill: ask with its folio number.',
    events: lines.slice(0, LIST_CAP).map((line) => ({
      at: whenIn(line.at, hotel.timeZone),
      what: redacted(line.title, names),
      detail: redacted(line.detail, names),
      by: line.actorName,
    })),
    link: linkTo(
      'Open Reservations',
      '/reservations',
      { propertyId: hotel.id, name: hotel.name },
      { q: found.number, view: 'all' },
    ),
  } satisfies Found
}

type Bill = {
  entityType: 'folio' | 'pos_check'
  id: string
  propertyId: string
  label: string
  names: string[]
}

async function findBill(ctx: ToolContext, scope: Scope, reference: string): Promise<Bill | null> {
  const ids = scope.hotels.map((h) => h.id)
  if (ids.length === 0) return null
  const [folio] = await ctx.db
    .select({
      id: folios.id,
      propertyId: folios.propertyId,
      number: folios.number,
      reservationId: folios.reservationId,
    })
    .from(folios)
    .where(
      and(
        eq(folios.organizationId, ctx.access.organizationId),
        inArray(folios.propertyId, ids),
        sql`upper(${folios.number}) = ${reference}`,
      ),
    )
  if (folio) {
    return {
      entityType: 'folio',
      id: folio.id,
      propertyId: folio.propertyId,
      label: `Folio ${folio.number}`,
      names: await guestNamesOf(ctx, folio.reservationId),
    }
  }
  const digits = /^(?:BILL|CHECK)?\s*#?\s*(\d{1,9})$/.exec(reference)?.[1]
  if (!digits) return null
  // A restaurant bill's number is per hotel: it needs one hotel.
  if (!scope.propertyId) {
    throw new ScopeProblem(
      'Restaurant bill numbers are per hotel. Ask which hotel the bill is from.',
    )
  }
  const [check] = await ctx.db
    .select({
      id: posChecks.id,
      propertyId: posChecks.propertyId,
      guest: posChecks.roomGuestName,
      posted: posChecks.postedGuestName,
    })
    .from(posChecks)
    .where(
      and(
        eq(posChecks.organizationId, ctx.access.organizationId),
        eq(posChecks.propertyId, scope.propertyId),
        eq(posChecks.number, Number(digits)),
      ),
    )
  if (!check) return null
  return {
    entityType: 'pos_check',
    id: check.id,
    propertyId: check.propertyId,
    label: `Restaurant bill ${digits}`,
    names: namePieces([check.guest, check.posted]),
  }
}

async function billHistory(ctx: ToolContext, scope: Scope, reference: string) {
  const bill = await findBill(ctx, scope, reference)
  if (!bill) return null
  const hotel = hotelOf(scope, bill.propertyId) as Hotel
  const page = await listAudit(ctx.db, ctx.access, {
    entityType: bill.entityType,
    entityId: bill.id,
    page: 1,
    pageSize: LIST_CAP,
  })
  return {
    record: bill.label,
    hotel,
    total: page.total,
    capped: false,
    note: null,
    events: page.items.map((e) => ({
      at: whenIn(e.createdAt, hotel.timeZone),
      what: words(e.action),
      changes: changesOf(e.before, e.after, bill.names),
      reason: redacted(e.reason, bill.names),
      by: e.actorName,
    })),
    link: null,
  } satisfies Found
}

export async function recordHistory(ctx: ToolContext, raw: unknown): Promise<ToolOutput> {
  const input = historyInput.parse(raw)
  const scope = scopeOf(ctx.visible, ctx.inView, input.hotel)
  // Numbers are written in capitals; the model may not.
  const reference = input.reference.toUpperCase().replace(/\s+/g, ' ')
  // The permissions first, so a number that exists and one that doesn't answer alike.
  const seesBookings =
    ctx.access.features.includes('front_desk') && allows(ctx.access, RESERVATION_READERS)
  const seesBills = can(ctx.access, 'audit.view')
  if (!seesBookings && !seesBills) throw new ScopeProblem(NO_ACCESS)
  const found: Found | null =
    (seesBookings ? await bookingHistory(ctx, scope, reference) : null) ??
    (seesBills ? await billHistory(ctx, scope, reference) : null)
  if (!found) throw new ScopeProblem(seesBills ? NOT_FOUND : NOT_FOUND + NO_BILLS)
  const more = Math.max(0, found.total - found.events.length)
  return {
    output: {
      record: found.record,
      hotel: found.hotel.name,
      events: found.events,
      more: found.capped ? `more than ${more}` : more,
      ...(found.capped
        ? { capped: `It has more than ${ACTIVITY_CAP} changes; only the latest are read.` }
        : {}),
      ...(found.note ? { note: found.note } : {}),
      ...(found.events.length === 0 ? { nothingYet: 'Nothing has been recorded on it yet.' } : {}),
    },
    links: found.link ? [found.link] : [],
  }
}
