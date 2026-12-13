// The chats, newest first: filters (All, Unread, Mine, Unassigned) with counts, the Channel filter,
// search by name, @username or the number's last digits, and one row per chat (bold with a dot while
// unread, its channel named).
import type { ConversationRow, InboxList } from '@vento/shared'
import { Search, SearchX } from 'lucide-react'
import { useEffect, useState } from 'react'
import { RowsSkeleton } from '@/components/settings/load-states'
import { Pagination } from '@/components/ui/pagination'
import { cn } from '@/lib/cn'
import { ChannelBadge, ChannelFilter } from './channel'
import { ageWords } from './format'
import { INBOX_PAGE_SIZE, type InboxSearch, type OnInboxSearch } from './search'

type Filter = NonNullable<InboxSearch['filter']> | 'all'

const EMPTY: Record<Filter, string> = {
  all: 'No chats yet. When guests message your hotel on WhatsApp or Instagram, they appear here.',
  unread: 'Nothing unread. New messages show here first.',
  mine: "You aren't handling any chats. Open one and take it over.",
  unassigned: 'Every chat has someone handling it.',
}

export function ConversationList({
  data,
  pending,
  search,
  onSearch,
  wide,
  showHotel,
}: {
  data: InboxList | undefined
  pending: boolean
  search: InboxSearch
  onSearch: OnInboxSearch
  wide: boolean
  showHotel: boolean
}) {
  const filter: Filter = search.filter ?? 'all'
  const counts = data?.counts
  const filters: { value: Filter; label: string; count?: number | undefined }[] = [
    { value: 'all', label: 'All' },
    { value: 'unread', label: 'Unread', count: counts?.unread },
    { value: 'mine', label: 'Mine', count: counts?.mine },
    { value: 'unassigned', label: 'Unassigned', count: counts?.unassigned },
  ]
  const items = data?.items ?? []
  return (
    <section
      aria-label="Chats"
      className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-card lg:h-[calc(100dvh-210px)] lg:min-h-[480px]"
    >
      <div className="flex flex-col gap-2 border-b border-border p-3">
        <div role="tablist" aria-label="Show" className="flex gap-1 overflow-x-auto">
          {filters.map((f) => (
            <button
              key={f.value}
              type="button"
              role="tab"
              aria-selected={filter === f.value}
              onClick={() =>
                onSearch({ filter: f.value === 'all' ? undefined : f.value, page: undefined })
              }
              className={cn(
                'num min-h-11 flex-none rounded-sm px-2.5 text-sm font-medium text-text-2 hover:bg-surface-2 lg:min-h-8',
                filter === f.value && 'bg-pri-soft text-pri-ink ring-1 ring-pri-line',
              )}
            >
              {f.label}
              {f.count ? <span className="ml-1 text-text-3">{f.count}</span> : null}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <div className="min-w-0 grow">
            <SearchBox value={search.q ?? ''} onSearch={(q) => onSearch({ q, page: undefined })} />
          </div>
          <ChannelFilter
            value={search.channel}
            onChange={(channel) => onSearch({ channel, page: undefined })}
          />
        </div>
      </div>
      {pending ? (
        <RowsSkeleton rows={6} label="Loading chats" />
      ) : items.length === 0 ? (
        <div className="flex grow flex-col items-center gap-3 px-6 py-12 text-center text-text-2">
          <SearchX className="size-6 text-text-3" aria-hidden="true" />
          <p className="max-w-xs">
            {search.q
              ? `No chats match "${search.q}".`
              : search.channel && filter === 'all'
                ? `No ${search.channel === 'instagram' ? 'Instagram' : 'WhatsApp'} chats yet.`
                : EMPTY[filter]}
          </p>
        </div>
      ) : (
        <ul className="min-h-0 grow overflow-y-auto">
          {items.map((row) => (
            <li key={row.id}>
              <Row
                row={row}
                showHotel={showHotel}
                selected={row.id === search.chat}
                onOpen={() => onSearch({ chat: row.id }, { push: !wide })}
              />
            </li>
          ))}
        </ul>
      )}
      {(data?.total ?? 0) > INBOX_PAGE_SIZE ? (
        <Pagination
          page={search.page ?? 1}
          pageSize={INBOX_PAGE_SIZE}
          total={data?.total ?? 0}
          onPage={(page: number) => onSearch({ page })}
        />
      ) : null}
    </section>
  )
}

// Typing waits a moment before the list is asked again, so a weak network isn't asked per key.
function SearchBox({
  value,
  onSearch,
}: {
  value: string
  onSearch: (q: string | undefined) => void
}) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  useEffect(() => {
    if (text.trim() === value) return
    const timer = setTimeout(() => onSearch(text.trim() || undefined), 300)
    return () => clearTimeout(timer)
  }, [text, value, onSearch])
  return (
    <label className="relative block">
      <span className="sr-only">Search chats</span>
      <Search
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-text-3"
        aria-hidden="true"
      />
      <input
        type="search"
        value={text}
        maxLength={60}
        onChange={(event) => setText(event.target.value)}
        placeholder="Name, @username or last 4 digits"
        className="h-11 w-full rounded-sm border border-input bg-surface pr-3 pl-8 text-base outline-none placeholder:text-text-3 focus-visible:ring-2 focus-visible:ring-ring lg:h-8"
      />
    </label>
  )
}

function Row({
  row,
  showHotel,
  selected,
  onOpen,
}: {
  row: ConversationRow
  showHotel: boolean
  selected: boolean
  onOpen: () => void
}) {
  const unread = row.unread > 0
  return (
    <button
      type="button"
      aria-current={selected ? 'true' : undefined}
      onClick={onOpen}
      className={cn(
        'flex w-full flex-col gap-0.5 border-b border-border px-4 py-3 text-left hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
        selected && 'bg-pri-soft hover:bg-pri-soft',
      )}
    >
      <span className="flex items-center gap-2">
        {unread ? (
          <span className="size-2 flex-none rounded-full bg-pri" aria-hidden="true" />
        ) : null}
        <span className={cn('min-w-0 grow truncate', unread ? 'font-semibold' : 'font-medium')}>
          {row.guestName}
          {unread ? <span className="sr-only">, {row.unread} unread</span> : null}
        </span>
        <span className="num flex-none text-sm text-text-2">{ageWords(row.lastMessageAt)}</span>
      </span>
      <span className={cn('truncate text-sm', unread ? 'text-text' : 'text-text-2')}>
        {row.lastDirection === 'out' ? 'You: ' : ''}
        {row.lastPreview}
      </span>
      <span className="flex items-center gap-1.5 truncate text-xs text-text-2">
        <ChannelBadge channel={row.channel} />
        {showHotel ? <span className="truncate">{row.hotelName} ·</span> : null}
        <span className="truncate">{row.handler ? row.handler.name : 'Unassigned'}</span>
        <span className="num ml-auto flex-none">
          {row.maskedPhone ?? (row.instagramUsername ? `@${row.instagramUsername}` : '')}
        </span>
      </span>
    </button>
  )
}
