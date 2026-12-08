// Opting out of review requests (spec: "Main path"): STOP by SMS or WhatsApp, or the review email's
// "Don't send me review requests" link. Recorded on the guest's profile with an audit event (no
// person acted: "Guest"). Confirmations and pre-arrival reminders are service messages and still go.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { and, eq, inArray, isNull } from 'drizzle-orm'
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

// The guests we've messaged at this phone (E.164) on a channel: a STOP reply names only a number.
export async function guestsMessagedAt(
  db: Pick<Database, 'selectDistinct'>,
  phone: string,
  channels: ('sms' | 'whatsapp')[],
  organizationId?: string,
) {
  const rows = await db
    .selectDistinct({
      organizationId: guestMessages.organizationId,
      guestId: guestMessages.guestId,
    })
    .from(guestMessages)
    .where(
      and(
        eq(guestMessages.recipient, phone),
        inArray(guestMessages.channel, channels),
        organizationId ? eq(guestMessages.organizationId, organizationId) : undefined,
      ),
    )
  return rows
}
