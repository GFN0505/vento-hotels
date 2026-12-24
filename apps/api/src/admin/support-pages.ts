// The support view's pages (decision 0050): each calls the hotel's own read service, as an owner
// confined to the view's one hotel, and passes the answer through the support mask. Only reads are
// imported here; there is deliberately no way from this file to a hotel write.
import {
  DEFAULT_MATRIX,
  DEFAULT_SMS_SENDER,
  type Permission,
  type PermissionRule,
} from '@vento/shared'
import type { SupportSettings } from '@vento/shared/admin'
import { and, count, eq, isNull } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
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
  return maskForSupport(await homeHotel(deps.db, access, { propertyId }))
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

// Bills: the stays in house now, with what each owes (total, paid).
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
    page: input.page,
    pageSize: input.pageSize,
  })
  return maskForSupport(page)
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
