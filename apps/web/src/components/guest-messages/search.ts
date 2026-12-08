// What the message log keeps in the address: its filters, search and page.
import type { GuestMessageChannel, GuestMessageKind, GuestMessageStatus } from '@vento/shared'

export type LogSearch = {
  kind?: GuestMessageKind | undefined
  channel?: GuestMessageChannel | undefined
  status?: GuestMessageStatus | undefined
  from?: string | undefined
  to?: string | undefined
  q?: string | undefined
  page?: number | undefined
}

export type OnLogSearch = (patch: Partial<LogSearch>, options?: { push?: boolean }) => void
