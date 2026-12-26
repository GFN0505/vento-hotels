// The support view's pages (decision 0050): each calls the hotel's own read service, as an owner
// confined to the view's one hotel, and passes the answer through the support mask. Only reads are
// imported here; there is deliberately no way from this file to a hotel write.
import {
  DEFAULT_MATRIX,
  DEFAULT_SMS_SENDER,
  type Permission,
  type PermissionRule,
  toAmount,
} from '@vento/shared'
import type { SupportSettings } from '@vento/shared/admin'
import { and, count, eq, inArray, isNull, sql } from 'drizzle-orm'
import { countOpenAtHotel } from '../approvals/service.ts'
import type { Database } from '../db/client.ts'
import { folioPostings, folios } from '../db/schema/folios.ts'
import { guestMessageSettings } from '../db/schema/guest-messages.ts'
import { rooms, roomTypes } from '../db/schema/rooms.ts'
import { properties } from '../db/schema/tenancy.ts'
import { homeHotel } from '../home/summary.ts'
import { listReservations } from '../reservations/list.ts'
import { listRooms } from '../rooms/room-reads.ts'
import { type Access, loadFeatures } from '../tenancy/access.ts'
import { maskForSupport } from './mask.ts'
import type { ActiveStaff } from './staff.ts'
import { requireSupportView } from './support-views.ts'

// Not a member: reads that filter by member (approvals waiting on me) find nothing for this id.
const NO_MEMBER = '00000000-0000-0000-0000-000000000000'

export type SupportDeps = { db: Database; allFeatures: boolean }

async function supportAccess(
  deps: SupportDeps,
  staff: ActiveStaff,
  viewId: string,
): Promise<{ access: Access; propertyId: string }> {
  const view = await requireSupportView(deps.db, staff, viewId)
  const features = await loadFeatures(deps.db, view.organizationId, deps.allFeatures)
  return {
    propertyId: view.propertyId,
    access: {
      organizationId: view.organizationId,
      userId: staff.userId,
      userName: `${staff.name} (Vento support)`,
      memberId: NO_MEMBER,
      role: 'owner',
      allProperties: false,
      propertyIds: [view.propertyId],
      rules: { ...DEFAULT_MATRIX.owner } as Record<Permission, PermissionRule>,
      features,
      deviceId: null,
    },
  }
}

export async function supportHome(deps: SupportDeps, staff: ActiveStaff, viewId: string) {
  const { access, propertyId } = await supportAccess(deps, staff, viewId)
  const [home, approvals] = await Promise.all([
    homeHotel(deps.db, access, { propertyId }),
    countOpenAtHotel(deps.db, access.organizationId, propertyId),
  ])
  // The hotel's own count is "waiting for you"; support is no member, so it sees all of them.
  return maskForSupport({ ...home, approvals })
}

export async function supportReservations(
  deps: SupportDeps,
  staff: ActiveStaff,
  input: { viewId: string; page: number; pageSize: number },
) {
  const { access, propertyId } = await supportAccess(deps, staff, input.viewId)
  const page = await listReservations(deps.db, access, {
    propertyId,
    view: 'upcoming',
    page: input.page,
    pageSize: input.pageSize,
  })
  return maskForSupport(page)
}

// What each reservation's folios hold now: every posting, charges less payments, as the night
// audit sums a stay's balance.
async function folioBalances(db: Database, organizationId: string, reservationIds: string[]) {
  if (reservationIds.length === 0) return new Map<string, { balance: string; charged: string }>()
  const rows = await db
    .select({
      reservationId: folios.reservationId,
      balance: sql<string>`coalesce(sum(${folioPostings.gross}), 0)::numeric(14,2)::text`,
      charged: sql<string>`coalesce(sum(${folioPostings.gross}) filter (where ${folioPostings.chargeCode} is not null), 0)::numeric(14,2)::text`,
    })
    .from(folioPostings)
    .innerJoin(folios, eq(folios.id, folioPostings.folioId))
    .where(
      and(
        eq(folios.organizationId, organizationId),
        eq(folioPostings.organizationId, organizationId),
        inArray(folios.reservationId, reservationIds),
      ),
    )
    .groupBy(folios.reservationId)
  return new Map(rows.map((row) => [row.reservationId, row]))
}

// Bills: the stays in house now, with what each owes on its folios (total, paid, balance).
export async function supportBills(
  deps: SupportDeps,
  staff: ActiveStaff,
  input: { viewId: string; page: number; pageSize: number },
) {
  const { access, propertyId } = await supportAccess(deps, staff, input.viewId)
  const page = await listReservations(deps.db, access, {
    propertyId,
    view: 'all',
    status: 'checked_in',
    sort: 'arrival',
    page: input.page,
    pageSize: input.pageSize,
  })
  const balances = await folioBalances(
    deps.db,
    access.organizationId,
    page.items.map((row) => row.id),
  )
  return maskForSupport({
    ...page,
    items: page.items.map((row) => {
      const folio = balances.get(row.id)
      return {
        ...row,
        charged: toAmount(folio?.charged ?? '0'),
        balance: toAmount(folio?.balance ?? '0'),
      }
    }),
  })
}

export async function supportRooms(
  deps: SupportDeps,
  staff: ActiveStaff,
  input: { viewId: string; page: number; pageSize: number },
) {
  const { access, propertyId } = await supportAccess(deps, staff, input.viewId)
  const page = await listRooms(deps.db, access, {
    propertyId,
    page: input.page,
    pageSize: input.pageSize,
  })
  return maskForSupport(page)
}

// The hotel's settings at a glance: facts only, no other member's details.
export async function supportSettings(
  deps: SupportDeps,
  staff: ActiveStaff,
  viewId: string,
): Promise<SupportSettings> {
  const { access, propertyId } = await supportAccess(deps, staff, viewId)
  const scope = and(
    eq(properties.organizationId, access.organizationId),
    eq(properties.id, propertyId),
  )
  const [[hotel], [roomCount], [typeCount]] = await Promise.all([
    deps.db
      .select({
        name: properties.name,
        bookingPrefix: properties.bookingPrefix,
        state: properties.state,
        timeZone: properties.timeZone,
        businessDate: properties.businessDate,
        liveSince: properties.liveSince,
        checkInTime: properties.checkInTime,
        checkOutTime: properties.checkOutTime,
        emailFromAddress: properties.emailFromAddress,
        emailSender: properties.emailSender,
        smsSender: guestMessageSettings.smsSenderId,
      })
      .from(properties)
      .leftJoin(guestMessageSettings, eq(guestMessageSettings.propertyId, properties.id))
      .where(scope),
    deps.db
      .select({ n: count() })
      .from(rooms)
      .where(and(eq(rooms.propertyId, propertyId), isNull(rooms.archivedAt))),
    deps.db
      .select({ n: count() })
      .from(roomTypes)
      .where(and(eq(roomTypes.propertyId, propertyId), isNull(roomTypes.archivedAt))),
  ])
  if (!hotel) throw new Error('Support view hotel missing')
  return {
    ...hotel,
    checkInTime: hotel.checkInTime.slice(0, 5),
    checkOutTime: hotel.checkOutTime.slice(0, 5),
    smsSender: hotel.smsSender ?? DEFAULT_SMS_SENDER,
    modulesOn: access.features,
    everythingOnHere: deps.allFeatures,
    rooms: roomCount?.n ?? 0,
    roomTypes: typeCount?.n ?? 0,
  }
}
