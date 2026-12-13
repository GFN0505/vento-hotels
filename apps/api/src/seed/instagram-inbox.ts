// The demo's Instagram DMs (spec: docs/specs/stage-4-instagram-inbox.md, "Demo seed"), at Kora
// Victoria Island on Demo Instagram (@korahotels_vi): @tolu.travels asking about the weekend, just
// in, unread and unassigned; @ngozi.eats, handled by Chiamaka, with her reply read. Made-up people
// and Instagram ids (DEMO_INSTAGRAM_GUESTS); nothing ever reaches Meta.
import { and, eq } from 'drizzle-orm'
import { type Actor, recordAudit } from '../audit/record.ts'
import { guestMessageSettings } from '../db/schema/guest-messages.ts'
import { conversationMessages, conversations } from '../db/schema/inbox.ts'
import { properties } from '../db/schema/tenancy.ts'
import { seedQuickReplies } from '../inbox/quick-replies.ts'
import { DEMO_INSTAGRAM_GUESTS } from '../providers/instagram.ts'
import type { Tx } from '../reservations/context.ts'

type Context = {
  organizationId: string
  vi: string
  // Chiamaka Eze, front desk at Victoria Island: she handles @ngozi.eats's chat.
  chiamaka: Actor
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE

export async function seedInstagramInbox(tx: Tx, context: Context): Promise<string[]> {
  const { organizationId, vi } = context
  const [hotel] = await tx
    .select({ businessDate: properties.businessDate })
    .from(properties)
    .where(eq(properties.id, vi))
  if (!hotel) throw new Error('The demo needs Kora Victoria Island')
  const [tolu, ngozi] = DEMO_INSTAGRAM_GUESTS
  await tx
    .update(guestMessageSettings)
    .set({
      instagramDemo: true,
      instagramStatus: 'connected',
      instagramUsername: 'korahotels_vi',
      instagramCheckedAt: new Date(),
      instagramProblem: null,
    })
    .where(
      and(
        eq(guestMessageSettings.organizationId, organizationId),
        eq(guestMessageSettings.propertyId, vi),
      ),
    )
  await seedQuickReplies(tx, organizationId, vi)

  const now = Date.now()
  const at = (ago: number) => new Date(now - ago)
  const base = { organizationId, propertyId: vi, channel: 'instagram' as const }

  // @tolu.travels: five minutes ago, nobody has opened it yet.
  const toluText = 'How much is a Deluxe this weekend? Friday to Sunday, two of us.'
  const [toluChat] = await tx
    .insert(conversations)
    .values({
      ...base,
      instagramId: tolu.id,
      instagramName: tolu.name,
      instagramUsername: tolu.username,
      lastMessageAt: at(5 * MINUTE),
      lastInboundAt: at(5 * MINUTE),
      lastPreview: toluText,
      lastDirection: 'in',
      unread: 1,
    })
    .returning({ id: conversations.id })
  if (!toluChat) throw new Error('Tolu’s chat wasn’t created')
  await tx.insert(conversationMessages).values({
    ...base,
    conversationId: toluChat.id,
    direction: 'in',
    kind: 'text',
    body: toluText,
    status: 'received',
    providerMessageId: 'aWdfZAG1-demo-seed-tolu-1',
    at: at(5 * MINUTE),
  })

  // @ngozi.eats: asked about the restaurant yesterday evening; Chiamaka answered and it was read.
  const reply =
    'Good evening Ngozi. Yes, our restaurant is open to non-residents from 7am to 11pm, and the rooftop bar until midnight. Shall I keep a table for you?'
  const [ngoziChat] = await tx
    .insert(conversations)
    .values({
      ...base,
      instagramId: ngozi.id,
      instagramName: ngozi.name,
      instagramUsername: ngozi.username,
      handlerMemberId: context.chiamaka.memberId,
      lastMessageAt: at(20 * HOUR),
      lastInboundAt: at(21 * HOUR),
      lastPreview: reply.slice(0, 120),
      lastDirection: 'out',
      unread: 0,
      lastOpenedAt: at(20 * HOUR),
    })
    .returning({ id: conversations.id })
  if (!ngoziChat) throw new Error('Ngozi’s chat wasn’t created')
  await tx.insert(conversationMessages).values([
    {
      ...base,
      conversationId: ngoziChat.id,
      direction: 'in',
      kind: 'text',
      body: 'Hi! Can people who aren’t staying at the hotel eat at your restaurant? Saw your jollof post 😍',
      status: 'received',
      providerMessageId: 'aWdfZAG1-demo-seed-ngozi-1',
      at: at(21 * HOUR),
    },
    {
      ...base,
      conversationId: ngoziChat.id,
      direction: 'out',
      kind: 'text',
      body: reply,
      status: 'read',
      providerMessageId: 'aWdfZAG1-demo-seed-ngozi-2',
      sentByMemberId: context.chiamaka.memberId,
      sentByName: context.chiamaka.userName,
      at: at(20 * HOUR),
      sentAt: at(20 * HOUR),
      readAt: at(19 * HOUR),
    },
  ])
  await recordAudit(tx, context.chiamaka, {
    action: 'conversation.taken_over',
    entityType: 'conversation',
    entityId: ngoziChat.id,
    propertyId: vi,
    businessDate: hotel.businessDate,
    before: { handler: null },
    after: {
      handler: { memberId: context.chiamaka.memberId, name: context.chiamaka.userName },
    },
  })

  return [
    'Guest inbox on Instagram (Kora Victoria Island, Demo Instagram @korahotels_vi): @tolu.travels asking about the weekend, unread and unassigned; @ngozi.eats, handled by Chiamaka, with her reply read (Channel: Instagram in Guest inbox)',
  ]
}
