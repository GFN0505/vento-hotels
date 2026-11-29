// The Matching card on Settings › Payments (spec: "Matching card"): per hotel, the date window, the
// maximum POS fee and when an unmatched item is flagged. Readable with the rest of the page; changed
// with `finance.setup` on a personal sign-in. A change on a live hotel is a `setup_changed`
// exception (wider tolerances match more automatically).
import {
  type MatchingSettings,
  toAmount,
  type UpdateMatchingSettings,
  updateMatchingSettingsSchema,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { matchingSettings } from '../db/schema/matching.ts'
import type { Reader } from '../folios/context.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import { loadHotel, settingsFor } from './context.ts'
import { noPermission, settingsPersonalOnly } from './errors.ts'

const READERS = [
  'finance.setup',
  'rooms.setup',
  'fx.enter',
  'payment.match',
  'leakage.view',
] as const

export async function getMatchingSettings(
  db: Reader,
  access: Access,
  input: { propertyId: string },
): Promise<MatchingSettings> {
  requireFeature(access, 'front_desk')
  if (!READERS.some((permission) => can(access, permission))) {
    throw noPermission("You don't have access to payment setup. Ask your finance team.")
  }
  const hotel = await loadHotel(db, access, input.propertyId)
  const settings = (await settingsFor(db, [hotel.id])).get(hotel.id)
  if (!settings) throw new Error('settings missing')
  return {
    propertyId: hotel.id,
    hotelName: hotel.name,
    live: hotel.live,
    ...settings,
    canEdit: can(access, 'finance.setup') && !access.deviceId && !hotel.archived,
  }
}

export async function updateMatchingSettings(
  db: Pick<Database, 'select' | 'insert' | 'transaction' | 'execute'>,
  access: Access,
  raw: UpdateMatchingSettings,
): Promise<MatchingSettings> {
  requireFeature(access, 'front_desk')
  if (!can(access, 'finance.setup')) {
    throw noPermission('Only finance or the owner can change payment setup. Ask your finance team.')
  }
  if (access.deviceId) throw settingsPersonalOnly()
  const input = updateMatchingSettingsSchema.parse(raw)
  const hotel = await loadHotel(db, access, input.propertyId, { write: true })
  const after = {
    dateWindowDays: input.dateWindowDays,
    posFeeMaxPercent: toAmount(input.posFeeMaxPercent),
    flagAfterDays: input.flagAfterDays,
  }
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(matchingSettings)
      .where(eq(matchingSettings.propertyId, hotel.id))
      .for('update')
    const before = row
      ? {
          dateWindowDays: row.dateWindowDays,
          posFeeMaxPercent: row.posFeeMaxPercent,
          flagAfterDays: row.flagAfterDays,
        }
      : null
    await tx
      .insert(matchingSettings)
      .values({ organizationId: access.organizationId, propertyId: hotel.id, ...after })
      .onConflictDoUpdate({
        target: matchingSettings.propertyId,
        set: { ...after, updatedAt: new Date() },
      })
    await recordAudit(tx, access, {
      action: 'matching_settings.changed',
      entityType: 'property',
      entityId: hotel.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      before,
      after: {
        ...after,
        ...(hotel.live ? { exception: 'setup_changed', liveProperty: true } : {}),
      },
    })
  })
  return getMatchingSettings(db, access, { propertyId: hotel.id })
}
