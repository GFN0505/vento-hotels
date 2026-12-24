// The inbox list (spec: flow 2 and "Unread"): one hotel's chats, or (no hotel) every chat at the
// hotels the person may answer, each with its hotel's name; newest first, server-paginated. Filters
// All, Unread, Mine and Unassigned, and (brick 7) a channel; search by name, Instagram @username or
// the whole number or its last 7+ digits. The counts beside the filters are counted in the same scope and
// channel; the nav badge counts both channels.
import {
  type InboxList,
  type InboxListInput,
  inboxHotelsInputSchema,
  inboxListInputSchema,
  maskPhone,
  pageOffset,
  phoneSearchKey,
} from '@vento/shared'
import { and, asc, count, desc, eq, gt, ilike, isNull, or, type SQL, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { guestMessageSettings } from '../db/schema/guest-messages.ts'
import { conversations } from '../db/schema/inbox.ts'
import { guests } from '../db/schema/reservations.ts'
import { properties } from '../db/schema/tenancy.ts'
import { phoneMatch } from '../privacy/phone-search.ts'
import {
  type Access,
  can,
  propertyScope,
  requireListableHotel,
  scopeToProperties,
} from '../tenancy/access.ts'
import { canSetUpInbox, type InboxDeps, requireInbox } from './context.ts'
import { guestDisplayName, handlerName, handlerValid } from './view.ts'

type Reader = Pick<Database, 'select'>

function scopeOf(access: Access, propertyId: string | undefined): SQL {
  return and(
    eq(conversations.organizationId, access.organizationId),
    scopeToProperties(access, conversations.propertyId),
    propertyId ? eq(conversations.propertyId, propertyId) : undefined,
  ) as SQL
}

const unassigned = or(isNull(conversations.handlerMemberId), sql`not ${handlerValid}`) as SQL

function searchOf(search: string | undefined): SQL | undefined {
  const words = search?.trim()
  if (!words) return undefined
  // A number: its whole or its last 7+ digits only, as the chat's number is masked (privacy gaps).
  if (phoneSearchKey(words)) return phoneMatch(conversations.guestPhone, words)
  if (/^[\d\s+()-]+$/.test(words)) return sql`false`
  const like = `%${words.replace(/^@/, '').replace(/[%_\\]/g, '\\$&')}%`
  return or(
    ilike(conversations.whatsappName, like),
    ilike(conversations.instagramName, like),
    ilike(conversations.instagramUsername, like),
    sql`(${guests.firstName} || ' ' || ${guests.lastName}) ilike ${like}`,
  )
}

async function hotelsOf(db: Reader, access: Access, propertyId: string | undefined) {
  const rows = await db
    .select({
      id: properties.id,
      name: properties.name,
      whatsapp: guestMessageSettings.whatsappStatus,
      instagram: guestMessageSettings.instagramStatus,
    })
    .from(properties)
    .leftJoin(guestMessageSettings, eq(guestMessageSettings.propertyId, properties.id))
    .where(
      and(
        propertyScope(access),
        isNull(properties.archivedAt),
        propertyId ? eq(properties.id, propertyId) : undefined,
      ),
    )
    .orderBy(asc(properties.name))
  return rows.map((row) => {
    const whatsapp = row.whatsapp === 'connected'
    const instagram = row.instagram === 'connected'
    return { id: row.id, name: row.name, connected: whatsapp || instagram, whatsapp, instagram }
  })
}

export async function listConversations(
  deps: InboxDeps,
  access: Access,
  input: InboxListInput,
): Promise<InboxList> {
  requireInbox(access)
  const ask = inboxListInputSchema.parse(input)
  if (ask.propertyId) await requireListableHotel(deps.db, access, ask.propertyId)
  const scope = and(
    scopeOf(access, ask.propertyId),
    ask.channel ? eq(conversations.channel, ask.channel) : undefined,
  ) as SQL
  const filter =
    ask.filter === 'unread'
      ? gt(conversations.unread, 0)
      : ask.filter === 'mine'
        ? and(eq(conversations.handlerMemberId, access.memberId), handlerValid)
        : ask.filter === 'unassigned'
          ? unassigned
          : undefined
  const where = and(scope, filter, searchOf(ask.search))
  const base = deps.db
    .select({
      id: conversations.id,
      propertyId: conversations.propertyId,
      hotelName: properties.name,
      channel: conversations.channel,
      guestPhone: conversations.guestPhone,
      whatsappName: conversations.whatsappName,
      instagramName: conversations.instagramName,
      instagramUsername: conversations.instagramUsername,
      guestId: conversations.guestId,
      firstName: guests.firstName,
      lastName: guests.lastName,
      unread: conversations.unread,
      handlerMemberId: conversations.handlerMemberId,
      handlerName,
      lastMessageAt: conversations.lastMessageAt,
      lastPreview: conversations.lastPreview,
      lastDirection: conversations.lastDirection,
    })
    .from(conversations)
    .innerJoin(properties, eq(properties.id, conversations.propertyId))
    .leftJoin(
      guests,
      and(
        eq(guests.organizationId, conversations.organizationId),
        eq(guests.id, conversations.guestId),
      ),
    )
  const [rows, [total], [counts], hotels] = await Promise.all([
    base
      .where(where)
      .orderBy(desc(conversations.lastMessageAt), desc(conversations.id))
      .limit(ask.pageSize)
      .offset(pageOffset(ask)),
    deps.db
      .select({ n: count() })
      .from(conversations)
      .leftJoin(
        guests,
        and(
          eq(guests.organizationId, conversations.organizationId),
          eq(guests.id, conversations.guestId),
        ),
      )
      .where(where),
    deps.db
      .select({
        unread: sql<number>`count(*) filter (where ${conversations.unread} > 0)::int`,
        mine: sql<number>`count(*) filter (where ${conversations.handlerMemberId} = ${access.memberId} and ${handlerValid})::int`,
        unassigned: sql<number>`count(*) filter (where ${unassigned})::int`,
      })
      .from(conversations)
      .where(scope),
    hotelsOf(deps.db, access, ask.propertyId),
  ])
  return {
    items: rows.map((row) => ({
      id: row.id,
      propertyId: row.propertyId,
      hotelName: row.hotelName,
      channel: row.channel,
      guestName: guestDisplayName(row),
      maskedPhone: row.guestPhone ? maskPhone(row.guestPhone) : null,
      instagramUsername: row.instagramUsername,
      linked: row.guestId !== null,
      unread: row.unread,
      handler:
        row.handlerMemberId && row.handlerName
          ? { memberId: row.handlerMemberId, name: row.handlerName }
          : null,
      lastMessageAt: row.lastMessageAt.toISOString(),
      lastPreview: row.lastPreview,
      lastDirection: row.lastDirection,
    })),
    page: ask.page,
    pageSize: ask.pageSize,
    total: total?.n ?? 0,
    counts: {
      unread: counts?.unread ?? 0,
      mine: counts?.mine ?? 0,
      unassigned: counts?.unassigned ?? 0,
    },
    hotels,
    canSetUp: canSetUpInbox(access),
    demoAllowed: deps.messages.demoAllowed,
  }
}

// The nav's badge: chats with unread messages at the hotels in view. Nobody without the inbox
// gets an error from the shell's poll, just nothing.
export async function unreadCount(
  db: Reader,
  access: Access,
  input: { propertyId?: string | undefined },
): Promise<{ unread: number }> {
  const ask = inboxHotelsInputSchema.parse(input)
  if (!access.features.includes('booking_engine') || !can(access, 'inbox.answer')) {
    return { unread: 0 }
  }
  const [row] = await db
    .select({ n: count() })
    .from(conversations)
    .where(and(scopeOf(access, ask.propertyId), gt(conversations.unread, 0)))
  return { unread: row?.n ?? 0 }
}
