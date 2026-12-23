// Ask Vento (specs: docs/specs/stage-6-ask-vento.md, stage-6-ask-vento-follow-ups.md): ask a new
// question or a follow-up, read one conversation, and the person's own recent conversations.
// Behind the ask_vento switch inside Executive analytics, with `analytics.view`. No input carries an
// organizationId; the hotels come from the member's access.
import { oc } from '@orpc/contract'
import {
  askVentoAskedSchema,
  askVentoConversationInputSchema,
  askVentoConversationSchema,
  askVentoInputSchema,
  askVentoRecentInputSchema,
  askVentoRecentSchema,
} from '../ask-vento.ts'

export const askVentoContract = {
  askVento: {
    ask: oc.input(askVentoInputSchema).output(askVentoAskedSchema),
    conversation: oc.input(askVentoConversationInputSchema).output(askVentoConversationSchema),
    recent: oc.input(askVentoRecentInputSchema).output(askVentoRecentSchema),
  },
}
