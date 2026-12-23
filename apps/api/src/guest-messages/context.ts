// What guest messages need from the server (Stage 4 brick 3): the platform's email and SMS
// providers, Meta for hotels' own WhatsApp numbers and Instagram accounts and their Demo ones for
// local servers, where links
// in messages point, and the webhooks' secrets. Built once in server.ts; tests pass memory ones.
import { RESERVATION_READERS } from '@vento/shared'
import type { Database } from '../db/client.ts'
import type { AssistantModel } from '../integrations/assistant/provider.ts'
import type { JobQueue } from '../jobs/queue.ts'
import { reportError } from '../observability/errors.ts'
import type { EmailProvider } from '../providers/email.ts'
import type { InstagramProvider } from '../providers/instagram.ts'
import type { SmsProvider } from '../providers/sms.ts'
import type { WhatsAppProvider } from '../providers/whatsapp.ts'
import { noPermission } from '../reservations/errors.ts'
import { type Access, can, requireFeature, requirePermission } from '../tenancy/access.ts'

export type MessagingSettings = {
  email: EmailProvider
  sms: SmsProvider
  whatsapp: WhatsAppProvider
  // Demo WhatsApp: allowed on local servers only (demoAllowed), never sends anything.
  demoWhatsApp: WhatsAppProvider
  // Stage 4 brick 7: Meta for hotels' Instagram accounts; Demo Instagram on local servers only.
  instagram: InstagramProvider
  demoInstagram: InstagramProvider
  demoAllowed: boolean
  // "bookings@…": shown as the sender's address on the templates page.
  emailFromAddress: string
  // Where guests open links (manage links, the email's opt-out page): the public web address.
  publicBaseUrl: string
  // Signs the email opt-out link (the auth secret, never sent anywhere).
  linkSecret: string
  webhooks: {
    resendSecret?: string | undefined
    // ZeptoMail's Authentication Key on the Agent (decision 0049): signs every webhook.
    zeptomailKey?: string | undefined
    termiiSecret?: string | undefined
    metaAppSecret?: string | undefined
    metaVerifyToken?: string | undefined
  }
  // VENTO_ALL_FEATURES: the sender reads the guests_sales switch as the API does.
  allFeatures?: boolean
  // Stage 4 brick 8: the booking assistant's model. Claude where ANTHROPIC_API_KEY is set, the mock
  // on local and test servers, none elsewhere (the hotel's switch says "Not available on this
  // server").
  assistant?: AssistantModel | undefined
}

export type MessageDeps = {
  db: Database
  messages: MessagingSettings
  // Stage 4 brick 8: a guest's WhatsApp message queues the booking assistant's turn.
  queue?: JobQueue | undefined
}

export const SETUP_ONLY = 'Only a GM or the owner can set up guest messages. Ask your GM.'

export function requireMessageSetup(access: Access): void {
  requireFeature(access, 'guests_sales')
  requirePermission(access, 'guest_messages.setup', SETUP_ONLY)
}

// The log: anyone who can read reservations at the hotel.
export function requireMessageLog(access: Access): void {
  requireFeature(access, 'guests_sales')
  if (!RESERVATION_READERS.some((permission) => can(access, permission))) {
    throw noPermission("You don't have access to guest messages. Ask your GM.")
  }
}

// Send again: people who manage reservations or set up messages, not read-only readers.
export const MESSAGE_RESENDERS = ['reservation.manage', 'guest_messages.setup'] as const
export function requireMessageResend(access: Access): void {
  requireFeature(access, 'guests_sales')
  if (!MESSAGE_RESENDERS.some((permission) => can(access, permission))) {
    throw noPermission('Only the front desk and managers can send a message again.')
  }
}

// Wakes the sender after a commit, so a confirmation leaves in seconds rather than at the next
// minute's run. Never fails the request that called it.
export function nudgeSender(queue: JobQueue | undefined): void {
  if (!queue) return
  queue.send('guest_messages.send', {}).catch((error: unknown) => reportError(error, 'nudge'))
}
