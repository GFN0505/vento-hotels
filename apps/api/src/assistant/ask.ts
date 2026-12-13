// After a guest's message is stored (WhatsApp, Instagram, or Send a demo message): one
// assistant.reply job per chat, debounced, so the assistant answers once the guest stops typing. The
// job decides whether it answers at all; queuing is cheap and never fails the webhook.
import type { JobQueue } from '../jobs/queue.ts'
import { reportError } from '../observability/errors.ts'

export function askAssistant(
  queue: JobQueue | undefined,
  conversationIds: readonly string[],
): void {
  if (!queue) return
  for (const conversationId of new Set(conversationIds)) {
    queue
      .send('assistant.reply', { conversationId })
      .catch((error: unknown) => reportError(error, 'assistant.reply'))
  }
}
