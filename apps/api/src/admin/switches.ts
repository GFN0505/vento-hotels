// The admin's switches (decision 0050): the very operations `pnpm features` runs, with the staff
// member named in the group's audit log and a platform activity row in the same transaction.
import { ORPCError } from '@orpc/server'
import type { Feature } from '@vento/shared'
import type { Database } from '../db/client.ts'
import { findGroup, SwitchError, switchFeature, switchFeatures } from '../features/switches.ts'
import { setEmailSender, setSmsSender } from '../guest-messages/sender.ts'
import { auditName, recordActivity } from './activity.ts'
import type { ActiveStaff } from './staff.ts'

function byStaff(staff: ActiveStaff, action: string, organizationId: string, reason: string) {
  return {
    actorName: auditName(staff),
    also: (
      tx: Parameters<Parameters<Database['transaction']>[0]>[0],
      change: { before: unknown; after: unknown; propertyId?: string },
    ) =>
      recordActivity(tx, staff, {
        action,
        organizationId,
        propertyId: change.propertyId ?? null,
        before: change.before,
        after: change.after,
        reason,
      }),
  }
}

// The command's own messages ("A sender ID is 3 to 11 letters…") reach the dialog as they are.
async function asBadRequest<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof SwitchError) throw new ORPCError('BAD_REQUEST', { message: error.message })
    throw error
  }
}

export async function switchFeatureFor(
  db: Database,
  staff: ActiveStaff,
  input: { organizationId: string; feature: Feature; to: 'on' | 'off' | 'reset'; reason: string },
) {
  return asBadRequest(async () => {
    const group = await findGroup(db, input.organizationId)
    const action = input.to === 'reset' ? 'feature.reset' : `feature.switched_${input.to}`
    await switchFeature(
      db,
      group.id,
      { feature: input.feature, to: input.to, reason: input.reason },
      byStaff(staff, action, group.id, input.reason),
    )
    return { ok: true as const }
  })
}

export async function switchFeaturesFor(
  db: Database,
  staff: ActiveStaff,
  input: {
    organizationId: string
    features: Feature[]
    to: 'on' | 'off' | 'reset'
    reason: string
  },
) {
  return asBadRequest(async () => {
    const group = await findGroup(db, input.organizationId)
    const action = input.to === 'reset' ? 'feature.reset' : `feature.switched_${input.to}`
    await switchFeatures(
      db,
      group.id,
      { features: input.features, to: input.to, reason: input.reason },
      byStaff(staff, action, group.id, input.reason),
    )
    return { ok: true as const, count: new Set(input.features).size }
  })
}

export async function setSmsSenderFor(
  db: Database,
  staff: ActiveStaff,
  input: { organizationId: string; propertyId: string; sender: string; reason: string },
) {
  return asBadRequest(async () => {
    const group = await findGroup(db, input.organizationId)
    const set = await setSmsSender(
      db,
      group.id,
      { hotel: input.propertyId, sender: input.sender, reason: input.reason },
      byStaff(staff, 'sms_sender.changed', group.id, input.reason),
    )
    return { sender: set.sender }
  })
}

export async function setEmailSenderFor(
  db: Database,
  staff: ActiveStaff,
  input: { organizationId: string; propertyId: string; address: string; reason: string },
  verifiedDomains: ReadonlySet<string>,
) {
  return asBadRequest(async () => {
    const group = await findGroup(db, input.organizationId)
    const set = await setEmailSender(
      db,
      group.id,
      { hotel: input.propertyId, address: input.address, reason: input.reason },
      verifiedDomains,
      byStaff(staff, 'email_sender.changed', group.id, input.reason),
    )
    return { address: set.address }
  })
}
