// Demo: guest pays the link (local and test servers only, Stage 6). The chat's waiting link is paid
// through Demo Paystack's own event path, as the booking site's demo page does: stored as the
// charge.success event Paystack would send and worked through recordProviderPayment.
import { ORPCError } from '@orpc/server'
import type { Conversation } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { paymentProviderConnections, paymentRequests } from '../db/schema/paystack.ts'
import { demoBody } from '../paystack/demo.ts'
import { processEvent, RetryLater, storeEvent } from '../paystack/events.ts'
import type { Access } from '../tenancy/access.ts'
import type { BookingSentDeps } from './booking-sent.ts'
import { conversationOf, requireInbox } from './context.ts'
import { waitingPayLink } from './pay-link.ts'
import { conversationView } from './view.ts'

const nothingWaiting = () =>
  new ORPCError('BAD_REQUEST', {
    message: 'No demo payment link is waiting in this chat.',
    data: { code: 'NO_DEMO_LINK' },
  })

export async function demoChatPay(
  deps: BookingSentDeps,
  access: Access,
  input: { conversationId: string },
): Promise<Conversation> {
  requireInbox(access)
  if (!deps.pay.payments.demoAllowed) throw nothingWaiting()
  const row = await conversationOf(deps.db, access, input.conversationId)
  const link = await waitingPayLink(deps.db, row.id)
  if (link?.provider !== 'demo') throw nothingWaiting()
  const [found] = await deps.db
    .select({ request: paymentRequests, connection: paymentProviderConnections })
    .from(paymentRequests)
    .innerJoin(
      paymentProviderConnections,
      eq(paymentProviderConnections.id, paymentRequests.connectionId),
    )
    .where(eq(paymentRequests.id, link.id))
  if (!found || found.connection.provider !== 'demo') throw nothingWaiting()
  const { request, connection } = found
  const body = demoBody(
    {
      reference: request.reference,
      kind: 'card',
      organizationId: request.organizationId,
      id: request.id,
    },
    request.gross,
    `demo-${request.id}`,
  )
  const stored = await storeEvent(deps.pay, connection, JSON.stringify(body))
  if (!stored.processed) {
    try {
      await processEvent(deps.pay, stored.id)
    } catch (error) {
      if (!(error instanceof RetryLater)) throw error
    }
  }
  return conversationView(deps.db, access, row.id)
}
