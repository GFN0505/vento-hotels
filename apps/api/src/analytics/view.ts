// Who may read Analytics and which hotels a request covers: the one the hotel switch names (another
// group's, an unknown id or one outside access: "not found"), or every hotel within access for All
// hotels. Archived hotels are left out (their closes stay in Reports); hotels not live yet are named
// in a note.
import { ORPCError } from '@orpc/server'
import { groupHotels, type Hotel, sees } from '../finance/context.ts'
import type { Reader } from '../folios/context.ts'
import { type Access, can, requireFeature, requireListableHotel } from '../tenancy/access.ts'

export const ANALYTICS_ONLY =
  'Analytics is for the owner, group admins, GMs, revenue managers, finance and viewers. Ask the owner.'

export function requireAnalytics(access: Access): void {
  requireFeature(access, 'analytics')
  if (!can(access, 'analytics.view')) throw new ORPCError('FORBIDDEN', { message: ANALYTICS_ONLY })
}

export type InView = { live: Hotel[]; notLive: Hotel[] }

export async function hotelsInView(
  db: Reader,
  access: Access,
  propertyId: string | null,
): Promise<InView> {
  if (propertyId) await requireListableHotel(db, access, propertyId)
  const hotels = (await groupHotels(db, access.organizationId)).filter(
    (h) => !h.archived && (propertyId ? h.id === propertyId : sees(access, h.id)),
  )
  return { live: hotels.filter((h) => h.live), notLive: hotels.filter((h) => !h.live) }
}

export const notLiveNote = (hotel: Pick<Hotel, 'name'>) => `${hotel.name} isn't live yet.`
