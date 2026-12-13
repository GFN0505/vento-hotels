// The guest inbox's state in the URL: filter, search, page and the open chat.
export type InboxSearch = {
  filter?: 'unread' | 'mine' | 'unassigned' | undefined
  q?: string | undefined
  page?: number | undefined
  chat?: string | undefined
}
export type OnInboxSearch = (patch: Partial<InboxSearch>, options?: { push?: boolean }) => void

export const INBOX_PAGE_SIZE = 50
