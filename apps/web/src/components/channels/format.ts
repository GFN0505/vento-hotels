// Words for the channel status line and the sync log (spec: "UI copy").
import type { ChannelStatus } from '@vento/shared'

export const OFFLINE_STATUS = 'You’re offline. Channel status will update when you’re back.'

// 14:32 in the hotel's time.
export function clockIn(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso))
}

// "just now", "2 min ago", "3 h ago", "yesterday", "4 days ago".
export function ago(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  return days === 1 ? 'yesterday' : `${days} days ago`
}

export type StatusWords = {
  text: string
  tone: 'ok' | 'busy' | 'bad' | 'quiet'
  link?: 'log' | 'setup'
}

export function statusWords(status: ChannelStatus, now = Date.now()): StatusWords | null {
  switch (status.state) {
    case 'off':
      return null
    case 'not_connected':
      return status.canEdit
        ? { text: 'Channels not connected', tone: 'quiet', link: 'setup' }
        : null
    case 'nothing_mapped':
      return {
        text: 'Nothing is sent yet. Map a room type to a channel.',
        tone: 'quiet',
        link: 'setup',
      }
    case 'sending':
      return { text: 'Sending changes…', tone: 'busy' }
    case 'up_to_date':
      return {
        text: status.lastSuccessAt
          ? `Channels up to date · ${ago(status.lastSuccessAt, now)}`
          : 'Channels up to date',
        tone: 'ok',
      }
    case 'failing': {
      const failed = status.failedAt ? ` ${clockIn(status.failedAt, status.timeZone)}` : ''
      const retry = status.retryAt
        ? ` · retrying at ${clockIn(status.retryAt, status.timeZone)}`
        : ' · not retrying. Run a full resync.'
      return { text: `Channels: last push failed${failed}${retry}`, tone: 'bad', link: 'log' }
    }
  }
}
