// A chat channel's connection on the Channels card, in words with a tone (WhatsApp and Instagram).
import type { WhatsAppConnectionStatus } from '@vento/shared'

export const CONNECTION: Record<
  WhatsAppConnectionStatus,
  { tone: 'emerald' | 'rose' | 'slate'; label: string }
> = {
  connected: { tone: 'emerald', label: 'Connected' },
  failed: { tone: 'rose', label: 'Not connected' },
  not_set_up: { tone: 'slate', label: 'Not set up' },
}
