// The PIN for Mark filed and Record payment, in its own transaction so a wrong try counts even though
// nothing is written (wrong tries count with the lock screen's, as Bank's Sign off).
import { lockPin, pinFailure } from '../approvals/service.ts'
import { pinBlocked, tryPin } from '../devices/pin-counter.ts'
import type { MoneyDb } from '../folios/context.ts'
import type { Company } from '../ledger/context.ts'
import type { Access } from '../tenancy/access.ts'
import { needsOwnPin } from './errors.ts'

export async function checkPin(
  db: MoneyDb,
  access: Access,
  company: Company,
  pin: string,
): Promise<void> {
  const hotel = company.hotels[0]
  const timeZone = hotel?.timeZone ?? 'Africa/Lagos'
  const error = await db.transaction(async (tx) => {
    const row = await lockPin(tx, access.organizationId, access.memberId)
    if (!row) throw needsOwnPin()
    const blocked = pinBlocked(row)
    if (blocked) return pinFailure(blocked, access.userName, timeZone, true)
    const checked = await tryPin(tx, row, pin, {
      organizationId: access.organizationId,
      propertyId: hotel?.id ?? '',
      deviceId: null,
      deviceName: null,
      actorLabel: 'Tax returns',
      actor: access,
    })
    if (!('ok' in checked)) return pinFailure(checked, access.userName, timeZone, true)
    return null
  })
  if (error) throw error
}
