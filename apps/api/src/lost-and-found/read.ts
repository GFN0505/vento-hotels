// lostItems.list, .get, .room and .options (spec: docs/specs/stage-2-lost-and-found.md, Screens).
// The list is one hotel's items, server-paginated, by chip: Held (stored; ID documents first, then
// the newest), Due to dispose (stored and past kept until, or holding ID documents; ID documents
// first, then the oldest), Closed (returned or disposed, the latest first). The detail adds the stay
// it came from (only for people who manage items: attendants never see the guest), and the history
// from the audit log.
import {
  type BoardInput,
  boardInputSchema,
  disposalsFor,
  formatRateDate,
  LOST_ITEM_DISPOSAL_LABELS,
  LOST_ITEM_PLACES_MAX,
  type LostItemCard,
  type LostItemDetail,
  type LostItemsInput,
  type LostItemsPage,
  lostItemNumber,
  lostItemsInputSchema,
  pageOffset,
  type RoomLostItem,
  roomLostItemsInputSchema,
} from '@vento/shared'
import { and, asc, count, desc, eq, inArray, lt, max, or, type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { Database } from '../db/client.ts'
import { auditEvents } from '../db/schema/governance.ts'
import { lostItems } from '../db/schema/lost-and-found.ts'
import { guests, reservations, stays } from '../db/schema/reservations.ts'
import { rooms } from '../db/schema/rooms.ts'
import { loadBookingHotel, type Reader, readBookingHotel } from '../reservations/context.ts'
import { hotelRooms } from '../tape-chart/hotel-rooms.ts'
import type { Access } from '../tenancy/access.ts'
import {
  canLog,
  canManage,
  findItem,
  type LostItemRow,
  requireLog,
  requireRead,
  type Scope,
} from './context.ts'

type Row = LostItemRow & { roomNumber: string | null }

export function cardOf(row: Row): LostItemCard {
  return {
    id: row.id,
    number: lostItemNumber(row.number),
    status: row.status,
    description: row.description,
    roomNumber: row.roomNumber,
    place: row.place,
    storage: row.storage,
    idDocuments: row.idDocuments,
    contacted: row.contactedAt !== null,
    foundAt: row.foundAt.toISOString(),
    foundByName: row.foundByName,
    keptUntil: row.keptUntil,
    closedOn: row.closedBusinessDate,
    disposal: row.disposal,
    hasPhoto: row.photoKey !== null,
  }
}

// Stored and due: past kept until, or ID documents (never kept).
const dueSql = (D: string): SQL =>
  and(
    eq(lostItems.status, 'stored'),
    or(eq(lostItems.idDocuments, true), lt(lostItems.keptUntil, D)),
  ) as SQL

export async function listLostItems(
  db: Pick<Database, 'select'>,
  access: Access,
  input: LostItemsInput,
): Promise<LostItemsPage> {
  requireRead(access)
  const ask = lostItemsInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const D = hotel.businessDate
  const atHotel = and(
    eq(lostItems.organizationId, access.organizationId),
    eq(lostItems.propertyId, hotel.id),
  )
  const where =
    ask.view === 'held'
      ? and(atHotel, eq(lostItems.status, 'stored'))
      : ask.view === 'due'
        ? and(atHotel, dueSql(D))
        : and(atHotel, inArray(lostItems.status, ['returned', 'disposed']))
  const order =
    ask.view === 'closed'
      ? [desc(lostItems.closedAt), desc(lostItems.number)]
      : ask.view === 'due'
        ? [desc(lostItems.idDocuments), asc(lostItems.keptUntil), asc(lostItems.number)]
        : [desc(lostItems.idDocuments), desc(lostItems.foundAt), desc(lostItems.number)]
  const [rows, [total], [counts]] = await Promise.all([
    db
      .select({ item: lostItems, roomNumber: rooms.number })
      .from(lostItems)
      .leftJoin(rooms, eq(rooms.id, lostItems.roomId))
      .where(where)
      .orderBy(...order)
      .limit(ask.pageSize)
      .offset(pageOffset(ask)),
    db.select({ n: count() }).from(lostItems).where(where),
    db
      .select({
        held: sql<number>`count(*) filter (where ${lostItems.status} = 'stored')`.mapWith(Number),
        due: sql<number>`count(*) filter (where ${dueSql(D)})`.mapWith(Number),
      })
      .from(lostItems)
      .where(atHotel),
  ])
  return {
    items: rows.map((r) => cardOf({ ...r.item, roomNumber: r.roomNumber })),
    page: ask.page,
    pageSize: ask.pageSize,
    total: total?.n ?? 0,
    hotel: { id: hotel.id, name: hotel.name, businessDate: D, timeZone: hotel.timeZone },
    counts: { held: counts?.held ?? 0, due: counts?.due ?? 0 },
    can: { log: canLog(access), manage: canManage(access) },
  }
}

// --- Detail -----------------------------------------------------------------------------------------

// One line of the history, in plain words. People who don't manage items see what happened, not
// the notes (who it went to, how they proved it, what the guest said).
export function historyText(event: { action: string; after: unknown }, full = true): string | null {
  const after = (event.after ?? {}) as Record<string, string | boolean | null | undefined>
  const text = (key: string) => String(after[key] ?? '')
  const disposal =
    LOST_ITEM_DISPOSAL_LABELS[after.disposal === 'destroyed' ? 'destroyed' : 'disposed']
  switch (event.action) {
    case 'lost_item.logged':
      return after.idDocuments ? 'Logged · ID documents' : 'Logged'
    case 'lost_item.contacted':
      return full ? `Guest contacted: ${text('contactNote')}` : 'Guest contacted'
    case 'lost_item.moved':
      return `Moved to ${text('storage')}`
    case 'lost_item.returned':
      return full ? `Returned to ${text('returnedTo')}: ${text('closeNote')}` : 'Returned'
    case 'lost_item.disposed':
      return full
        ? `${disposal}: ${text('closeNote')}${after.photoDeleted ? ' · photo deleted' : ''}`
        : disposal
    default:
      return null
  }
}

async function historyOf(db: Reader, access: Access, id: string, full: boolean) {
  const events = await db
    .select({
      action: auditEvents.action,
      actorName: auditEvents.actorName,
      createdAt: auditEvents.createdAt,
      after: auditEvents.after,
    })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, access.organizationId),
        eq(auditEvents.entityType, 'lost_item'),
        eq(auditEvents.entityId, id),
      ),
    )
    .orderBy(asc(auditEvents.createdAt))
  return events.flatMap((event) => {
    const text = historyText(event, full)
    return text
      ? [{ at: event.createdAt.toISOString(), byName: event.actorName ?? 'Vento', text }]
      : []
  })
}

async function stayOf(db: Reader, scope: Scope, stayId: string) {
  const [row] = await db
    .select({
      firstName: guests.firstName,
      lastName: guests.lastName,
      reservationId: reservations.id,
      reservationNumber: reservations.number,
      departure: stays.departure,
      status: stays.status,
    })
    .from(stays)
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .innerJoin(reservations, eq(reservations.id, stays.reservationId))
    .where(
      and(
        eq(stays.id, stayId),
        eq(stays.organizationId, scope.organizationId),
        eq(stays.propertyId, scope.propertyId),
      ),
    )
  if (!row) return null
  return {
    guestName: `${row.firstName} ${row.lastName}`,
    reservationId: row.reservationId,
    reservationNumber: row.reservationNumber,
    departure: row.departure,
    inHouse: row.status === 'checked_in',
  }
}

export async function lostItemDetail(
  db: Reader,
  access: Access,
  row: LostItemRow,
): Promise<LostItemDetail> {
  const hotel = await readBookingHotel(db, access, row.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const [room] = row.roomId
    ? await db.select({ number: rooms.number }).from(rooms).where(eq(rooms.id, row.roomId))
    : []
  const managing = canManage(access)
  // One after another: inside a write's transaction these share one connection.
  const stay = managing && row.stayId ? await stayOf(db, scope, row.stayId) : null
  const history = await historyOf(db, access, row.id, managing)
  const card = cardOf({ ...row, roomNumber: room?.number ?? null })
  const own = row.foundByMemberId === access.memberId
  const manage = managing && !access.deviceId
  return {
    ...card,
    propertyId: row.propertyId,
    businessDate: hotel.businessDate,
    // Only people who manage items read the notes and names: an attendant sees the item and its
    // status, never who it went to or what the guest said.
    contactNote: managing ? row.contactNote : null,
    returnedTo: managing ? row.returnedTo : null,
    closeNote: managing ? row.closeNote : null,
    closedByName: managing ? row.closedByName : null,
    stay,
    history,
    can: {
      manage,
      dispose: manage && !own ? [...disposalsFor(row, hotel.businessDate)] : [],
      own,
      // An ID document's photo needs a personal sign-in.
      photo:
        card.hasPhoto &&
        (managing || (own && canLog(access))) &&
        !(row.idDocuments && access.deviceId),
    },
  }
}

export async function getLostItem(
  db: Pick<Database, 'select'>,
  access: Access,
  input: { id: string },
): Promise<LostItemDetail> {
  requireRead(access)
  const row = await findItem(db, access, input.id)
  return lostItemDetail(db, access, row)
}

// "Kept until 23 Feb 2027": the date words a refusal uses.
export const keptWords = (row: Pick<LostItemRow, 'keptUntil'>) => formatRateDate(row.keptUntil)

// Items found in one room on the business date, oldest first (the room page's card).
export async function roomLostItems(
  db: Pick<Database, 'select'>,
  access: Access,
  input: z.input<typeof roomLostItemsInputSchema>,
): Promise<RoomLostItem[]> {
  requireRead(access)
  const ask = roomLostItemsInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const rows = await db
    .select()
    .from(lostItems)
    .where(
      and(
        eq(lostItems.organizationId, access.organizationId),
        eq(lostItems.propertyId, hotel.id),
        eq(lostItems.roomId, ask.roomId),
        eq(lostItems.foundBusinessDate, hotel.businessDate),
      ),
    )
    .orderBy(asc(lostItems.foundAt))
    .limit(20)
  return rows.map((row) => ({
    id: row.id,
    number: lostItemNumber(row.number),
    description: row.description,
    storage: row.storage,
    foundAt: row.foundAt.toISOString(),
  }))
}

// The hotel's rooms to pick from on Log a found item, and its recently used storage places.
export async function lostItemOptions(
  db: Pick<Database, 'select'>,
  access: Access,
  input: BoardInput,
) {
  requireLog(access)
  const ask = boardInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const [list, places] = await Promise.all([
    hotelRooms(db, scope, { connections: false }),
    db
      .select({ storage: lostItems.storage, last: max(lostItems.updatedAt) })
      .from(lostItems)
      .where(
        and(
          eq(lostItems.organizationId, scope.organizationId),
          eq(lostItems.propertyId, scope.propertyId),
        ),
      )
      .groupBy(lostItems.storage)
      .orderBy(desc(max(lostItems.updatedAt)))
      .limit(LOST_ITEM_PLACES_MAX),
  ])
  return {
    rooms: list.map((room) => ({ id: room.id, number: room.number, floor: room.floor })),
    places: places.map((row) => row.storage),
  }
}
