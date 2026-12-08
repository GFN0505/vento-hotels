// Opting out of review requests (spec: "Main path"): STOP by SMS or WhatsApp, or the review email's
// "Don't send me review requests" link. Recorded on the guest's profile with an audit event (no
// person acted: "Guest"). Confirmations and pre-arrival reminders are service messages and still go.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { guestMessages } from '../db/schema/guest-messages.ts'
import { guests } from '../db/schema/reservations.ts'
import type { MessagingSettings } from './context.ts'

const GUEST = 'Guest'

// The words that mean "stop" in a reply, whatever the case.
export const isStop = (text: string) =>
  /^(stop|stop all|unsubscribe|end|quit|cancel)$/i.test(text.trim())

const signature = (secret: string, messageId: string) =>
  createHmac('sha256', secret).update(`opt-out:${messageId}`).digest('base64url').slice(0, 32)

export function optOutLink(settings: MessagingSettings, messageId: string): string {
  return `${settings.publicBaseUrl}/api/messages/opt-out/${messageId}.${signature(settings.linkSecret, messageId)}`
}

// The message a link names, when its signature is right.
export function messageOfLink(settings: MessagingSettings, token: string): string | null {
  const [messageId = '', given = ''] = token.split('.')
  if (!/^[0-9a-f-]{36}$/i.test(messageId)) return null
  const expected = Buffer.from(signature(settings.linkSecret, messageId))
  const actual = Buffer.from(given)
  return expected.length === actual.length && timingSafeEqual(expected, actual) ? messageId : null
}

type Writer = Pick<Database, 'transaction'>

// Opts out the guests of one group (or several groups' guests with this number, for a reply to the
// platform's SMS sender). Returns how many profiles changed; already opted out changes nothing.
export async function optOut(
  db: Writer,
  match: { guestIds: { organizationId: string; guestId: string }[]; how: string },
): Promise<number> {
  if (match.guestIds.length === 0) return 0
  return db.transaction(async (tx) => {
    let changed = 0
    for (const { organizationId, guestId } of match.guestIds) {
      const [row] = await tx
        .update(guests)
        .set({ reviewRequestsOptedOutAt: new Date() })
        .where(
          and(
            eq(guests.organizationId, organizationId),
            eq(guests.id, guestId),
            isNull(guests.reviewRequestsOptedOutAt),
          ),
        )
        .returning({ id: guests.id })
      if (!row) continue
      changed++
      await recordSystemAudit(
        tx,
        organizationId,
        {
          action: 'guest.messages_opted_out',
          entityType: 'guest',
          entityId: guestId,
          before: { reviewRequests: true },
          after: { reviewRequests: false, how: match.how },
        },
        GUEST,
      )
    }
    return changed
  })
}

// A phone as E.164 digits ("+2348031234567"), whatever spaces, dashes or leading + it came with;
// null when it isn't a phone number.
export function normalPhone(phone: string | null | undefined): string | null {
  const digits = (phone ?? '').replace(/\D/g, '')
  return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null
}

// The keyed hash a message keeps of its phone, after the 12-month clean-up too.
export function phoneHash(settings: Pick<MessagingSettings, 'linkSecret'>, phone: string | null) {
  const normal = normalPhone(phone)
  return normal
    ? createHmac('sha256', settings.linkSecret).update(`phone:${normal}`).digest('base64url')
    : null
}

// The guests we've messaged at this phone on a channel: a STOP reply names only a number. Matched
// on the normalised phone's hash; optionally only one group's, or only messages from one SMS
// sender ID (a reply to "Kora" stops Kora's guests, not every group's).
export async function guestsMessagedAt(
  db: Pick<Database, 'selectDistinct'>,
  settings: Pick<MessagingSettings, 'linkSecret'>,
  phone: string,
  channels: ('sms' | 'whatsapp')[],
  scope: { organizationId?: string; sender?: string } = {},
) {
  const hash = phoneHash(settings, phone)
  if (!hash) return []
  return db
    .selectDistinct({
      organizationId: guestMessages.organizationId,
      guestId: guestMessages.guestId,
    })
    .from(guestMessages)
    .where(
      and(
        eq(guestMessages.recipientHash, hash),
        inArray(guestMessages.channel, channels),
        scope.organizationId ? eq(guestMessages.organizationId, scope.organizationId) : undefined,
        scope.sender ? sql`lower(${guestMessages.sender}) = lower(${scope.sender})` : undefined,
      ),
    )
}
