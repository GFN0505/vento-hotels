// Ask Vento (spec: docs/specs/stage-6-ask-vento.md): ask one question, and the person's own last 20.
// Behind the ask_vento switch inside Executive analytics, with `analytics.view`. No input carries an
// organizationId; the hotels come from the member's access.
import { oc } from '@orpc/contract'
import {
  askVentoAnswerSchema,
  askVentoInputSchema,
  askVentoRecentInputSchema,
  askVentoRecentSchema,
} from '../ask-vento.ts'

export const askVentoContract = {
  askVento: {
    ask: oc.input(askVentoInputSchema).output(askVentoAnswerSchema),
    recent: oc.input(askVentoRecentInputSchema).output(askVentoRecentSchema),
  },
}
