// A POS tablet's home outlet (spec: docs/specs/stage-3-take-orders.md): the browser's registered
// device (its cookie, decision 0022) opens at its outlet. Reading it is for anyone who works the POS;
// choosing it needs pos.setup on a personal sign-in at that tablet, and is audited.
import type { ThisPosDevice } from '@vento/shared'
import { setHomeOutletInputSchema } from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { posOutlets } from '../db/schema/pos.ts'
import { devices } from '../db/schema/tenancy.ts'
import { deviceBySecret, deviceSecretFrom } from '../devices/service.ts'
import { loadBookingHotel, type Reader } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { notFound, notThisDevice, requireMenuRead, requireSetup } from './context.ts'

// This browser's POS tablet in the person's group, if it is one.
async function posDevice(db: Reader, access: Access, headers: Headers) {
  const device = await deviceBySecret(db, deviceSecretFrom(headers))
  if (
    !device ||
    device.revokedAt ||
    device.propertyArchivedAt ||
    device.organizationId !== access.organizationId ||
    device.kind !== 'pos'
  ) {
    return undefined
  }
  return device
}

async function viewOf(db: Reader, deviceId: string): Promise<ThisPosDevice['device']> {
  const [row] = await db
    .select({
      id: devices.id,
      name: devices.name,
      propertyId: devices.propertyId,
      homeOutletId: devices.homeOutletId,
      outletArchivedAt: posOutlets.archivedAt,
    })
    .from(devices)
    .leftJoin(posOutlets, eq(posOutlets.id, devices.homeOutletId))
    .where(eq(devices.id, deviceId))
  if (!row) return null
  return {
    id: row.id,
    name: row.name,
    propertyId: row.propertyId,
    // An outlet archived since is as good as none: the tablet asks again.
    homeOutletId: row.outletArchivedAt ? null : row.homeOutletId,
  }
}

export async function thisDevice(
  db: Reader,
  access: Access,
  headers: Headers,
): Promise<ThisPosDevice> {
  requireMenuRead(access)
  const device = await posDevice(db, access, headers)
  return { device: device ? await viewOf(db, device.id) : null }
}

export async function setHomeOutlet(
  db: Pick<Database, 'transaction' | 'select'>,
  access: Access,
  input: { outletId: string },
  headers: Headers,
): Promise<ThisPosDevice> {
  requireSetup(access)
  const ask = setHomeOutletInputSchema.parse(input)
  const device = await posDevice(db, access, headers)
  if (!device) throw notThisDevice()
  // The tablet's hotel must be one the person may see.
  const hotel = await loadBookingHotel(db, access, device.propertyId)
  return db.transaction(async (tx) => {
    const [outlet] = await tx
      .select({ id: posOutlets.id, name: posOutlets.name })
      .from(posOutlets)
      .where(
        and(
          eq(posOutlets.id, ask.outletId),
          eq(posOutlets.organizationId, access.organizationId),
          eq(posOutlets.propertyId, hotel.id),
          isNull(posOutlets.archivedAt),
        ),
      )
    if (!outlet) throw notFound('outlet')
    const [before] = await tx
      .select({ homeOutletId: devices.homeOutletId })
      .from(devices)
      .where(eq(devices.id, device.id))
      .for('update')
    await tx.update(devices).set({ homeOutletId: outlet.id }).where(eq(devices.id, device.id))
    await recordAudit(tx, access, {
      action: 'pos_device.outlet_set',
      entityType: 'device',
      entityId: device.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      before: { homeOutletId: before?.homeOutletId ?? null },
      after: { homeOutletId: outlet.id, outlet: outlet.name, device: device.name },
    })
    return { device: await viewOf(tx, device.id) }
  })
}
