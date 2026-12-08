// A hotel's outlets, their tables by area, and its kitchen and bar stations (spec:
// docs/specs/stage-3-outlets-and-menus.md). Each change holds the hotel, runs in one transaction and
// is audited with before and after; archived rows never come back to this list.
import {
  type ArchiveInput,
  archiveInputSchema,
  type Outlet,
  POS_MAX_OUTLETS,
  POS_MAX_STATIONS,
  POS_MAX_TABLES,
  type PosTable,
  type SaveOutletInput,
  type SaveStationInput,
  type SaveTableInput,
  type Station,
  saveOutletInputSchema,
  saveStationInputSchema,
  saveTableInputSchema,
} from '@vento/shared'
import { and, count, eq, inArray, isNull, ne, notExists, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import {
  posChecks,
  posItemPrices,
  posItems,
  posOutlets,
  posStationOutlets,
  posStations,
  posTables,
} from '../db/schema/pos.ts'
import { type BookingHotel, holdBookingHotel, type Tx } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import {
  kindLocked,
  nameTaken,
  noRoomTables,
  notFound,
  onlySoldAt,
  requireSetup,
  stillUsed,
  tooMany,
} from './context.ts'
import { outletView, stationsOf, tablesOf, tableView } from './read.ts'

type Writer = Pick<Database, 'transaction'>

// Runs a change, turning a lost race on a unique name into the spec's words.
async function named<T>(
  run: () => Promise<T>,
  constraint: string,
  what: Parameters<typeof nameTaken>[0],
  name: string,
): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (isUniqueViolation(error) && violatedConstraint(error) === constraint) {
      throw nameTaken(what, name)
    }
    throw error
  }
}

export const auditAt = (hotel: BookingHotel, entityType: string) => ({
  propertyId: hotel.id,
  businessDate: hotel.businessDate,
  entityType,
})

const scopeOf = (access: Access, hotel: BookingHotel) => ({
  organizationId: access.organizationId,
  propertyId: hotel.id,
})

export async function lockOutlet(tx: Tx, access: Access, hotel: BookingHotel, id: string) {
  const [row] = await tx
    .select()
    .from(posOutlets)
    .where(
      and(
        eq(posOutlets.id, id),
        eq(posOutlets.organizationId, access.organizationId),
        eq(posOutlets.propertyId, hotel.id),
        isNull(posOutlets.archivedAt),
      ),
    )
    .for('update')
  if (!row) throw notFound('outlet')
  return row
}

export async function outletOut(
  tx: Tx,
  access: Access,
  hotel: BookingHotel,
  row: typeof posOutlets.$inferSelect,
): Promise<Outlet> {
  const tables = await tablesOf(tx, scopeOf(access, hotel), [row.id])
  return outletView(row, tables.get(row.id) ?? [])
}

const outletAudit = (row: typeof posOutlets.$inferSelect) => ({
  name: row.name,
  kind: row.kind,
  closesAt: row.closesAt,
  pricesIncludeTaxes: row.pricesIncludeTaxes,
})

export function saveOutlet(db: Writer, access: Access, input: SaveOutletInput): Promise<Outlet> {
  requireSetup(access)
  const ask = saveOutletInputSchema.parse(input)
  return named(
    () =>
      db.transaction(async (tx) => {
        const hotel = await holdBookingHotel(tx, access, ask.propertyId)
        const fields = {
          name: ask.name,
          kind: ask.kind,
          closesAt: ask.closesAt,
          pricesIncludeTaxes: ask.pricesIncludeTaxes,
        }
        const same = and(
          eq(posOutlets.propertyId, hotel.id),
          isNull(posOutlets.archivedAt),
          sql`lower(${posOutlets.name}) = lower(${ask.name})`,
          ask.id ? ne(posOutlets.id, ask.id) : undefined,
        )
        if ((await tx.select({ id: posOutlets.id }).from(posOutlets).where(same)).length) {
          throw nameTaken('outlet', ask.name)
        }
        if (ask.id) {
          const before = await lockOutlet(tx, access, hotel, ask.id)
          // Room service and the table outlets read their open orders differently (brick 6b).
          const roomish = (kind: string) => kind === 'room_service'
          if (roomish(before.kind) !== roomish(ask.kind)) {
            const [open] = await tx
              .select({ n: count() })
              .from(posChecks)
              .where(
                and(
                  eq(posChecks.outletId, before.id),
                  inArray(posChecks.status, ['open', 'billed']),
                ),
              )
            if ((open?.n ?? 0) > 0) throw kindLocked(before.name)
          }
          if (ask.kind === 'room_service' && before.kind !== 'room_service') {
            const [tables] = await tx
              .select({ n: count() })
              .from(posTables)
              .where(and(eq(posTables.outletId, before.id), isNull(posTables.archivedAt)))
            if ((tables?.n ?? 0) > 0) throw noRoomTables(true)
          }
          const [row] = await tx
            .update(posOutlets)
            .set(fields)
            .where(eq(posOutlets.id, before.id))
            .returning()
          if (!row) throw notFound('outlet')
          await recordAudit(tx, access, {
            action: 'pos_outlet.changed',
            ...auditAt(hotel, 'pos_outlet'),
            entityId: row.id,
            before: outletAudit(before),
            after: outletAudit(row),
          })
          return outletOut(tx, access, hotel, row)
        }
        const [live] = await tx
          .select({ n: count() })
          .from(posOutlets)
          .where(and(eq(posOutlets.propertyId, hotel.id), isNull(posOutlets.archivedAt)))
        if ((live?.n ?? 0) >= POS_MAX_OUTLETS) throw tooMany('outlets', POS_MAX_OUTLETS)
        const [row] = await tx
          .insert(posOutlets)
          .values({ ...scopeOf(access, hotel), ...fields })
          .returning()
        if (!row) throw new Error('outlet not saved')
        await recordAudit(tx, access, {
          action: 'pos_outlet.created',
          ...auditAt(hotel, 'pos_outlet'),
          entityId: row.id,
          after: outletAudit(row),
        })
        return outletOut(tx, access, hotel, row)
      }),
    'pos_outlets_name_unique',
    'outlet',
    ask.name,
  )
}

// Live items whose only live price is at this outlet: archiving it would leave them unsellable.
function soldOnlyAt(tx: Tx, outletId: string) {
  const other = alias(posItemPrices, 'other_price')
  return tx
    .select({ id: posItems.id })
    .from(posItems)
    .innerJoin(
      posItemPrices,
      and(eq(posItemPrices.itemId, posItems.id), eq(posItemPrices.outletId, outletId)),
    )
    .where(
      and(
        isNull(posItems.archivedAt),
        notExists(
          tx
            .select({ one: sql`1` })
            .from(other)
            .innerJoin(posOutlets, eq(posOutlets.id, other.outletId))
            .where(
              and(
                eq(other.itemId, posItems.id),
                ne(other.outletId, outletId),
                isNull(posOutlets.archivedAt),
              ),
            ),
        ),
      ),
    )
}

// Its tables and prices stay, unread: an archived outlet sells nothing and seats no one.
export function archiveOutlet(db: Writer, access: Access, input: ArchiveInput) {
  requireSetup(access)
  const ask = archiveInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    const before = await lockOutlet(tx, access, hotel, ask.id)
    const only = await soldOnlyAt(tx, before.id)
    if (only.length) throw onlySoldAt(before.name, only.length)
    await tx.update(posOutlets).set({ archivedAt: new Date() }).where(eq(posOutlets.id, before.id))
    await recordAudit(tx, access, {
      action: 'pos_outlet.archived',
      ...auditAt(hotel, 'pos_outlet'),
      entityId: before.id,
      before: outletAudit(before),
    })
    return { id: before.id }
  })
}

async function lockTable(
  tx: Tx,
  access: Access,
  hotel: BookingHotel,
  outletId: string,
  id: string,
) {
  const [row] = await tx
    .select()
    .from(posTables)
    .where(
      and(
        eq(posTables.id, id),
        eq(posTables.organizationId, access.organizationId),
        eq(posTables.propertyId, hotel.id),
        eq(posTables.outletId, outletId),
        isNull(posTables.archivedAt),
      ),
    )
    .for('update')
  if (!row) throw notFound('table')
  return row
}

export function saveTable(db: Writer, access: Access, input: SaveTableInput): Promise<PosTable> {
  requireSetup(access)
  const ask = saveTableInputSchema.parse(input)
  return named(
    () =>
      db.transaction(async (tx) => {
        const hotel = await holdBookingHotel(tx, access, ask.propertyId)
        const outlet = await lockOutlet(tx, access, hotel, ask.outletId)
        if (outlet.kind === 'room_service') throw noRoomTables()
        const fields = { area: ask.area, name: ask.name, seats: ask.seats, shape: ask.shape }
        const same = and(
          eq(posTables.outletId, outlet.id),
          isNull(posTables.archivedAt),
          sql`lower(${posTables.name}) = lower(${ask.name})`,
          ask.id ? ne(posTables.id, ask.id) : undefined,
        )
        if ((await tx.select({ id: posTables.id }).from(posTables).where(same)).length) {
          throw nameTaken('table', ask.name)
        }
        const at = auditAt(hotel, 'pos_table')
        if (ask.id) {
          const before = await lockTable(tx, access, hotel, outlet.id, ask.id)
          const [row] = await tx
            .update(posTables)
            .set(fields)
            .where(eq(posTables.id, before.id))
            .returning()
          if (!row) throw notFound('table')
          await recordAudit(tx, access, {
            action: 'pos_table.changed',
            ...at,
            entityId: row.id,
            before: { outlet: outlet.name, ...tableView(before) },
            after: { outlet: outlet.name, ...tableView(row) },
          })
          return tableView(row)
        }
        const [live] = await tx
          .select({ n: count() })
          .from(posTables)
          .where(and(eq(posTables.outletId, outlet.id), isNull(posTables.archivedAt)))
        if ((live?.n ?? 0) >= POS_MAX_TABLES) throw tooMany('tables at an outlet', POS_MAX_TABLES)
        const [row] = await tx
          .insert(posTables)
          .values({ ...scopeOf(access, hotel), outletId: outlet.id, ...fields })
          .returning()
        if (!row) throw new Error('table not saved')
        await recordAudit(tx, access, {
          action: 'pos_table.created',
          ...at,
          entityId: row.id,
          after: { outlet: outlet.name, ...tableView(row) },
        })
        return tableView(row)
      }),
    'pos_tables_name_unique',
    'table',
    ask.name,
  )
}

export function archiveTable(db: Writer, access: Access, input: ArchiveInput) {
  requireSetup(access)
  const ask = archiveInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    const [found] = await tx
      .select({ outletId: posTables.outletId })
      .from(posTables)
      .where(and(eq(posTables.id, ask.id), eq(posTables.propertyId, hotel.id)))
    if (!found) throw notFound('table')
    const before = await lockTable(tx, access, hotel, found.outletId, ask.id)
    await tx.update(posTables).set({ archivedAt: new Date() }).where(eq(posTables.id, before.id))
    await recordAudit(tx, access, {
      action: 'pos_table.archived',
      ...auditAt(hotel, 'pos_table'),
      entityId: before.id,
      before: tableView(before),
    })
    return { id: before.id }
  })
}

// The hotel's live outlets among `ids`, or the outlet not found.
async function liveOutlets(tx: Tx, access: Access, hotel: BookingHotel, ids: readonly string[]) {
  const rows = await tx
    .select({ id: posOutlets.id, name: posOutlets.name })
    .from(posOutlets)
    .where(
      and(
        eq(posOutlets.organizationId, access.organizationId),
        eq(posOutlets.propertyId, hotel.id),
        inArray(posOutlets.id, [...ids]),
        isNull(posOutlets.archivedAt),
      ),
    )
  if (rows.length !== ids.length) throw notFound('outlet')
  return rows
}

async function lockStation(tx: Tx, access: Access, hotel: BookingHotel, id: string) {
  const [row] = await tx
    .select()
    .from(posStations)
    .where(
      and(
        eq(posStations.id, id),
        eq(posStations.organizationId, access.organizationId),
        eq(posStations.propertyId, hotel.id),
        isNull(posStations.archivedAt),
      ),
    )
    .for('update')
  if (!row) throw notFound('station')
  return row
}

async function stationOut(
  tx: Tx,
  access: Access,
  hotel: BookingHotel,
  id: string,
): Promise<Station> {
  const station = (await stationsOf(tx, scopeOf(access, hotel))).find((s) => s.id === id)
  if (!station) throw notFound('station')
  return station
}

export function saveStation(db: Writer, access: Access, input: SaveStationInput): Promise<Station> {
  requireSetup(access)
  const ask = saveStationInputSchema.parse(input)
  return named(
    () =>
      db.transaction(async (tx) => {
        const hotel = await holdBookingHotel(tx, access, ask.propertyId)
        const outlets = await liveOutlets(tx, access, hotel, ask.outletIds)
        const same = and(
          eq(posStations.propertyId, hotel.id),
          isNull(posStations.archivedAt),
          sql`lower(${posStations.name}) = lower(${ask.name})`,
          ask.id ? ne(posStations.id, ask.id) : undefined,
        )
        if ((await tx.select({ id: posStations.id }).from(posStations).where(same)).length) {
          throw nameTaken('station', ask.name)
        }
        const after = { name: ask.name, outlets: outlets.map((o) => o.name).sort() }
        let id: string
        if (ask.id) {
          const before = await lockStation(tx, access, hotel, ask.id)
          // As it was, archived outlets included.
          const names = (
            await tx
              .select({ name: posOutlets.name })
              .from(posStationOutlets)
              .innerJoin(posOutlets, eq(posOutlets.id, posStationOutlets.outletId))
              .where(eq(posStationOutlets.stationId, before.id))
          ).map((o) => o.name)
          await tx.update(posStations).set({ name: ask.name }).where(eq(posStations.id, before.id))
          await tx.delete(posStationOutlets).where(eq(posStationOutlets.stationId, before.id))
          await recordAudit(tx, access, {
            action: 'pos_station.changed',
            ...auditAt(hotel, 'pos_station'),
            entityId: before.id,
            before: { name: before.name, outlets: names.sort() },
            after,
          })
          id = before.id
        } else {
          const [live] = await tx
            .select({ n: count() })
            .from(posStations)
            .where(and(eq(posStations.propertyId, hotel.id), isNull(posStations.archivedAt)))
          if ((live?.n ?? 0) >= POS_MAX_STATIONS) throw tooMany('stations', POS_MAX_STATIONS)
          const [row] = await tx
            .insert(posStations)
            .values({ ...scopeOf(access, hotel), name: ask.name })
            .returning({ id: posStations.id })
          if (!row) throw new Error('station not saved')
          await recordAudit(tx, access, {
            action: 'pos_station.created',
            ...auditAt(hotel, 'pos_station'),
            entityId: row.id,
            after,
          })
          id = row.id
        }
        await tx.insert(posStationOutlets).values(
          outlets.map((outlet) => ({
            ...scopeOf(access, hotel),
            stationId: id,
            outletId: outlet.id,
          })),
        )
        return stationOut(tx, access, hotel, id)
      }),
    'pos_stations_name_unique',
    'station',
    ask.name,
  )
}

// Refused while a live item still goes there: every item keeps a station.
export function archiveStation(db: Writer, access: Access, input: ArchiveInput) {
  requireSetup(access)
  const ask = archiveInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    const before = await lockStation(tx, access, hotel, ask.id)
    const [used] = await tx
      .select({ n: count() })
      .from(posItems)
      .where(and(eq(posItems.stationId, before.id), isNull(posItems.archivedAt)))
    if (used?.n) throw stillUsed(before.name, used.n, 'station')
    await tx
      .update(posStations)
      .set({ archivedAt: new Date() })
      .where(eq(posStations.id, before.id))
    await recordAudit(tx, access, {
      action: 'pos_station.archived',
      ...auditAt(hotel, 'pos_station'),
      entityId: before.id,
      before: { name: before.name },
    })
    return { id: before.id }
  })
}
