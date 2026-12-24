// Who may set up the booking assistant (Stage 4 brick 8): Set up booking assistant (assistant.setup)
// at the hotel, a personal sign-in, behind the booking_engine and booking_assistant switches (decision 0021). What the
// assistant needs from the server is brick 3's messaging settings (the hotel's WhatsApp and
// Instagram, the public address for links) plus the model.
import { and, eq } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { assistantSettings } from '../db/schema/assistant.ts'
import { bookingSites } from '../db/schema/booking-site.ts'
import type { MessagingSettings } from '../guest-messages/context.ts'
import type { JobQueue } from '../jobs/queue.ts'
import { type Access, requireFeature, requirePermission } from '../tenancy/access.ts'

export type AssistantDeps = {
  db: Database
  messages: MessagingSettings
  queue?: JobQueue | undefined
  // Tests shorten the model's 30 seconds.
  timeoutMs?: number
}
type Reader = Pick<Database, 'select'>

export const SETUP_ONLY = 'Only a GM or the owner can set up the booking assistant. Ask your GM.'

export function requireAssistantSetup(access: Access): void {
  requireFeature(access, 'booking_engine')
  // A paid add-on, off by default (owner, 23 Dec 2026): off, nothing here can turn it on.
  requireFeature(access, 'booking_assistant')
  requirePermission(access, 'assistant.setup', SETUP_ONLY)
}

export type HotelAssistant = {
  on: boolean
  whatToKnow: string
  dailyCap: number
  handOverAfterMinutes: number
}

const OFF: HotelAssistant = { on: false, whatToKnow: '', dailyCap: 300, handOverAfterMinutes: 10 }

// The hotel's settings, or the defaults (off) before anyone saved them.
export async function assistantOf(
  db: Reader,
  organizationId: string,
  propertyId: string,
): Promise<HotelAssistant> {
  const [row] = await db
    .select({
      on: assistantSettings.on,
      whatToKnow: assistantSettings.whatToKnow,
      dailyCap: assistantSettings.dailyCap,
      handOverAfterMinutes: assistantSettings.handOverAfterMinutes,
    })
    .from(assistantSettings)
    .where(
      and(
        eq(assistantSettings.organizationId, organizationId),
        eq(assistantSettings.propertyId, propertyId),
      ),
    )
  return row ?? OFF
}

// The hotel's booking site slug when the site is on: the assistant's links and quotes need it.
export async function siteSlugOf(
  db: Reader,
  organizationId: string,
  propertyId: string,
): Promise<string | null> {
  const [site] = await db
    .select({ slug: bookingSites.slug })
    .from(bookingSites)
    .where(
      and(
        eq(bookingSites.organizationId, organizationId),
        eq(bookingSites.propertyId, propertyId),
        eq(bookingSites.on, true),
      ),
    )
  return site?.slug ?? null
}
