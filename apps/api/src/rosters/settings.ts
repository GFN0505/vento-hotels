// A hotel's shift times and grace (spec rule "Shifts"): read by whoever reads rosters, changed by HR
// or the GM (`attendance.correct`), audited. Until saved, Vento's defaults (07–15, 15–23, 23–07, 15
// minutes) apply.
import {
  type RosterSettings,
  type RosterSettingsInput,
  rosterSettingsInputSchema,
  type SaveRosterSettingsInput,
  saveRosterSettingsSchema,
} from '@vento/shared'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { rosterSettings } from '../db/schema/rosters.ts'
import { holdBookingHotel } from '../reservations/context.ts'
import { type Access, can } from '../tenancy/access.ts'
import { hotelFor, type Reader, requireCorrect, requireRead, settingsOf } from './context.ts'

const canEdit = (access: Access) => can(access, 'attendance.correct') && !access.deviceId

export async function getRosterSettings(
  db: Reader,
  access: Access,
  raw: RosterSettingsInput,
): Promise<RosterSettings> {
  requireRead(access)
  const input = rosterSettingsInputSchema.parse(raw)
  const hotel = await hotelFor(db, access, input.propertyId)
  const settings = await settingsOf(db, {
    organizationId: access.organizationId,
    propertyId: hotel.id,
  })
  return { propertyId: hotel.id, ...settings, canEdit: canEdit(access) }
}

export async function saveRosterSettings(
  db: Pick<Database, 'transaction'>,
  access: Access,
  raw: SaveRosterSettingsInput,
): Promise<RosterSettings> {
  requireCorrect(access)
  const input = saveRosterSettingsSchema.parse(raw)
  return db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, input.propertyId)
    const scope = { organizationId: access.organizationId, propertyId: hotel.id }
    const before = await settingsOf(tx, scope)
    const after = { shifts: input.shifts, graceMinutes: input.graceMinutes }
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      await tx
        .insert(rosterSettings)
        .values({ ...scope, ...after })
        .onConflictDoUpdate({
          target: [rosterSettings.organizationId, rosterSettings.propertyId],
          set: { ...after, updatedAt: new Date() },
        })
      await recordAudit(tx, access, {
        action: 'roster.shift_times_changed',
        entityType: 'property',
        entityId: hotel.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        before,
        after,
      })
    }
    return { propertyId: hotel.id, ...after, canEdit: true }
  })
}
