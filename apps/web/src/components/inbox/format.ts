// Words for the guest inbox (ux-writing): how long ago a chat moved ("2 min", "3 h", "Yesterday",
// "12 Dec"), a message's time, and what a reply's status reads as.
import type { ChatMessage } from '@vento/shared'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })

// The list's age column: short, because it sits beside the name on a phone.
export function ageWords(at: string, now = Date.now()): string {
  const gone = now - new Date(at).getTime()
  if (gone < MINUTE) return 'Now'
  if (gone < HOUR) return `${Math.floor(gone / MINUTE)} min`
  if (gone < DAY) return `${Math.floor(gone / HOUR)} h`
  if (gone < 2 * DAY) return 'Yesterday'
  return dayMonth.format(new Date(at))
}

export const clockOf = (at: string) => time.format(new Date(at))

// A day divider in the chat: "Today", "Yesterday" or "12 Dec".
export function dayWords(at: string, now = new Date()): string {
  const date = new Date(at)
  const key = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
  if (key(date) === key(now)) return 'Today'
  const yesterday = new Date(now.getTime() - DAY)
  if (key(date) === key(yesterday)) return 'Yesterday'
  return dayMonth.format(date)
}

// What sits under one of our replies.
export function statusWords(message: Pick<ChatMessage, 'status' | 'reason'>): string {
  switch (message.status) {
    case 'sending':
      return 'Sending'
    case 'sent':
      return 'Sent'
    case 'delivered':
      return 'Delivered'
    case 'read':
      return 'Read'
    case 'failed':
      return message.reason ? `Failed · ${message.reason}` : 'Failed'
    default:
      return ''
  }
}

// "Ada" from "Ada Okafor"; a number stays as it is.
export function firstWord(name: string): string {
  return /^\+/.test(name) ? name : (name.split(/\s+/)[0] ?? name)
}

// A chat's guest split for the booking sheet: WhatsApp gives one name, the sheet wants two.
export function splitName(name: string | null): { firstName: string; lastName: string } {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return { firstName: '', lastName: '' }
  return { firstName: parts[0] ?? '', lastName: parts.slice(1).join(' ') }
}
