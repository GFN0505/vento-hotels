// Who changed this? (brick 1g, the record_history tool): the activity of one booking, by its
// confirmation number, or of one bill, a folio by its number (VI-2611-0405-A) or a restaurant bill
// by its number at a hotel, newest first, capped. Each with the permission its history needs in the
// app: a booking's Activity is on the reservation page (reservation readers); a folio's and a
// bill's history is the audit trail (audit.view). Only the person's group and hotels: a number from
// elsewhere reads as not found, never confirming it exists. What changed is given without the
// guest: fields about a guest (names, phone, email, ID, address, payer, references) are left out,
// and the booking's guests' names are taken out of reasons and notes.
import { RESERVATION_READERS } from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { folios } from '../../db/schema/folios.ts'
import { posChecks } from '../../db/schema/pos.ts'
import { guests, reservations, stays } from '../../db/schema/reservations.ts'
import type { Hotel } from '../../finance/context.ts'
import { listAudit } from '../../governance/service.ts'
import { reservationActivity } from '../../reservations/detail.ts'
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

// Fields about a guest, never shown; staff names (approver, by) are what the owner asks for.
const GUEST_FIELD =
  /name|phone|email|guest|payer|passport|address|nationality|birth|contact|reference|^id|idNumber|idType|document|card|account|plate|note/i
const STAFF_FIELD = /^(approverName|byName|actorName|serverName|requesterName|handlerName)$/

// The guests' names out of words staff typed ("Mrs Bello asked for a late check-out").
export function withoutNames(text: string | null, names: readonly string[]): string | null {
  if (!text) return text
  let out = text
  for (const name of names) {
    const word = name.trim()
    if (word.length < 2) continue
    out = out.replace(new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), 'the guest')
  }
  return out
}

const shown = (value: unknown): string | null => {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') return value.length > 60 ? `${value.slice(0, 57)}…` : value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return null
}

// What changed between before and after, field by field, guest fields left out (exported for its
// test). Nested values are named as changed without their contents.
export function changesOf(before: unknown, after: unknown, names: readonly string[]): string[] {
  const b = (before ?? {}) as Record<string, unknown>
  const a = (after ?? {}) as Record<string, unknown>
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])]
  const lines: string[] = []
  for (const key of keys) {
    if (GUEST_FIELD.test(key) && !STAFF_FIELD.test(key)) continue
    if (JSON.stringify(b[key]) === JSON.stringify(a[key])) continue
    const from = shown(b[key])
    const to = shown(a[key])
    const nested = (b[key] !== undefined && from === null) || (a[key] !== undefined && to === null)
    const line = nested
      ? `${key} changed`
      : from === null
        ? `${key}: ${to}`
        : to === null
          ? `${key}: ${from} removed`
          : `${key}: ${from} → ${to}`
    lines.push(withoutNames(line, names) ?? line)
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

async function guestNamesOf(ctx: ToolContext, reservationId: string): Promise<string[]> {
  const rows = await ctx.db
    .select({ first: guests.firstName, last: guests.lastName, payer: folios.payerName })
    .from(stays)
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .leftJoin(folios, eq(folios.stayId, stays.id))
    .where(
      and(
        eq(stays.organizationId, ctx.access.organizationId),
        eq(stays.reservationId, reservationId),
      ),
    )
  const [booker] = await ctx.db
    .select({ first: guests.firstName, last: guests.lastName })
    .from(reservations)
    .innerJoin(guests, eq(guests.id, reservations.guestId))
    .where(eq(reservations.id, reservationId))
  return [...rows, ...(booker ? [{ ...booker, payer: null }] : [])].flatMap((r) =>
    [`${r.first} ${r.last}`, r.last, r.first, r.payer ?? ''].filter((n) => n.length >= 2),
  )
}

const hotelOf = (scope: Scope, id: string) => scope.hotels.find((h) => h.id === id)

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
  if (!allows(ctx.access, RESERVATION_READERS) || !ctx.access.features.includes('front_desk')) {
    throw new ScopeProblem("You don't have access to reservations.")
  }
  const hotel = hotelOf(scope, found.propertyId) as Hotel
  const [lines, names] = await Promise.all([
    reservationActivity(ctx.db, ctx.access, found.id),
    guestNamesOf(ctx, found.id),
  ])
  return {
    record: `Booking ${found.number}`,
    hotel,
    total: lines.length,
    events: lines.slice(0, LIST_CAP).map((line) => ({
      at: whenIn(line.at, hotel.timeZone),
      what: withoutNames(line.title, names),
      detail: withoutNames(line.detail, names),
      by: line.actorName,
    })),
    link: linkTo(
      'Open Reservations',
      '/reservations',
      { propertyId: hotel.id, name: hotel.name },
      {
        q: found.number,
        view: 'all',
      },
    ),
  }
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
    .select({ id: posChecks.id, propertyId: posChecks.propertyId, guest: posChecks.roomGuestName })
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
    names: check.guest ? [check.guest, ...check.guest.split(/\s+/)] : [],
  }
}

async function billHistory(ctx: ToolContext, scope: Scope, reference: string) {
  const bill = await findBill(ctx, scope, reference)
  if (!bill) return null
  // A bill's history in the app is its audit trail.
  if (!can(ctx.access, 'audit.view')) {
    throw new ScopeProblem("You don't have access to the audit trail, where a bill's history is.")
  }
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
    events: page.items.map((e) => ({
      at: whenIn(e.createdAt, hotel.timeZone),
      what: words(e.action),
      changes: changesOf(e.before, e.after, bill.names),
      reason: withoutNames(e.reason, bill.names),
      by: e.actorName,
    })),
    link: null,
  }
}

export async function recordHistory(ctx: ToolContext, raw: unknown): Promise<ToolOutput> {
  const input = historyInput.parse(raw)
  const scope = scopeOf(ctx.visible, ctx.inView, input.hotel)
  // Numbers are written in capitals; the model may not.
  const reference = input.reference.toUpperCase().replace(/\s+/g, ' ')
  const found =
    (await bookingHistory(ctx, scope, reference)) ?? (await billHistory(ctx, scope, reference))
  if (!found) throw new ScopeProblem(NOT_FOUND)
  return {
    output: {
      record: found.record,
      hotel: found.hotel.name,
      events: found.events,
      more: Math.max(0, found.total - found.events.length),
      ...(found.events.length === 0 ? { note: 'Nothing has been recorded on it yet.' } : {}),
    },
    links: found.link ? [found.link] : [],
  }
}
