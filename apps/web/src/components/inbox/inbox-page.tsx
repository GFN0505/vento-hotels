// Guest inbox (specs: stage-4-whatsapp-inbox, stage-4-instagram-inbox): the hotel's WhatsApp and
// Instagram chats beside the open one on
// desktop, the list or the chat on a phone. Follows the hotel switch; All hotels lists the chats of
// every hotel the person answers, each row naming its hotel. Read every 15 seconds (no sockets).
// Offline, what loaded stays on screen read-only and sending waits for the connection.

import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { MessageCircle } from 'lucide-react'
import { LoadError } from '@/components/settings/load-states'
import { useOfflineNote } from '@/components/shell/offline-banner'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { orpc } from '@/lib/api'
import { useMediaQuery } from '@/lib/media'
import { keepWithinHotel, scopeName, scopePropertyId } from '@/lib/scope'
import { useOnline } from '@/offline/connection'
import { ChatPanel } from './chat-panel'
import { ConversationList } from './conversation-list'
import { DemoMessage } from './demo-message'
import { INBOX_PAGE_SIZE, type InboxSearch, type OnInboxSearch } from './search'

export function InboxPage({ search, onSearch }: { search: InboxSearch; onSearch: OnInboxSearch }) {
  const { scope } = useProperty()
  const online = useOnline()
  const wide = useMediaQuery('(min-width: 1024px)')
  useScopedTitle('Guest inbox')
  const propertyId = scopePropertyId(scope)
  const list = useQuery({
    ...orpc.inbox.list.queryOptions({
      input: {
        propertyId,
        filter: search.filter ?? 'all',
        channel: search.channel,
        search: search.q,
        page: search.page ?? 1,
        pageSize: INBOX_PAGE_SIZE,
      },
    }),
    enabled: scope !== undefined,
    placeholderData: keepWithinHotel(propertyId),
    refetchInterval: online ? 15_000 : false,
  })
  const data = list.data
  useOfflineNote(data ? 'Replies need a connection.' : "Chats show again when you're back.", {
    savedAt: list.dataUpdatedAt,
  })
  const where = scope ? scopeName(scope) : ''
  const connected = data?.hotels.some((hotel) => hotel.connected) ?? true
  const showList = wide || !search.chat
  const demoHotel =
    data?.demoAllowed && scope?.kind === 'hotel' && connected
      ? data.hotels.find((hotel) => hotel.id === scope.hotel.id)
      : undefined

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Guest inbox"
        description={`WhatsApp and Instagram chats with guests · ${where}`}
        actions={
          demoHotel ? (
            <DemoMessage hotel={demoHotel} onOpenChat={(chat) => onSearch({ chat })} />
          ) : null
        }
      />
      {list.isError && !data ? (
        online ? (
          <div className="flex flex-col gap-2">
            <p className="font-medium">Couldn't load chats at {where}.</p>
            <LoadError onRetry={() => list.refetch()} retrying={list.isFetching} />
          </div>
        ) : null
      ) : data &&
        !connected &&
        data.total === 0 &&
        !search.q &&
        !search.filter &&
        !search.channel ? (
        <NotConnected canSetUp={data.canSetUp} where={where} />
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
          {showList ? (
            <ConversationList
              data={data}
              pending={list.isPending || !scope}
              search={search}
              onSearch={onSearch}
              wide={wide}
              showHotel={scope?.kind === 'all'}
            />
          ) : null}
          {search.chat ? (
            <ChatPanel
              key={search.chat}
              conversationId={search.chat}
              onBack={wide ? undefined : () => onSearch({ chat: undefined })}
              onGone={() => onSearch({ chat: undefined })}
            />
          ) : wide ? (
            <EmptyState icon={MessageCircle} className="border-dashed lg:min-h-[480px]">
              Pick a chat to read it and reply.
            </EmptyState>
          ) : null}
        </div>
      )}
    </div>
  )
}

function NotConnected({ canSetUp, where }: { canSetUp: boolean; where: string }) {
  return (
    <EmptyState
      icon={MessageCircle}
      tone="brand"
      className="border-dashed"
      action={
        canSetUp ? (
          <Link
            to="/guests/messages"
            className="inline-flex min-h-11 items-center font-medium text-pri-ink hover:underline"
          >
            Open Guest messages
          </Link>
        ) : null
      }
    >
      {canSetUp
        ? 'Connect WhatsApp or Instagram in Guest messages to see chats here.'
        : `Neither WhatsApp nor Instagram is connected at ${where} yet. Ask your GM to connect them in Guest messages.`}
    </EmptyState>
  )
}
