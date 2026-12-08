// Guests › Messages › Message log (spec flow 6; designs Messages, MsgLog, MsgLogM, MsgEmpty,
// MsgError, MsgLoading, MsgOffline): every message to the hotel's guests, newest first, filtered by
// kind, channel, status and dates, searched by guest or booking; Send again on a failed one.
// Anyone who reads reservations at the hotel. Filters and page live in the URL.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  GUEST_MESSAGE_CHANNEL_LABELS,
  GUEST_MESSAGE_CHANNELS,
  GUEST_MESSAGE_KIND_LABELS,
  GUEST_MESSAGE_KINDS,
  GUEST_MESSAGE_STATUS_LABELS,
  GUEST_MESSAGE_STATUSES,
  type GuestMessageRow,
  type Property,
  RESERVATION_READERS,
} from '@vento/shared'
import { MessageSquareText, Search, SearchX } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Field, Input } from '@/components/ui/field'
import { PageHeader } from '@/components/ui/page-header'
import { Pagination } from '@/components/ui/pagination'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { SelectField } from '@/components/ui/select-field'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { LogTable } from './log-table'
import { MessagesHotel, MessagesOffline, NEEDS_CONNECTION } from './messages-hotel'
import type { LogSearch, OnLogSearch } from './search'

const TITLE = 'Message log'
const DESCRIPTION = 'Every message sent to guests, with what happened to it.'
const PAGE_SIZE = 50

type Props = { search: LogSearch; onSearch: OnLogSearch }

export function LogPage(props: Props) {
  return (
    <MessagesHotel
      title={TITLE}
      description={DESCRIPTION}
      allowed={(me) => RESERVATION_READERS.some((permission) => me.can(permission))}
      noAccess={{
        what: 'the message log',
        ask: 'It comes with seeing reservations. Ask your GM if you need it.',
      }}
    >
      {(hotel) => <HotelLog hotel={hotel} {...props} />}
    </MessagesHotel>
  )
}

function HotelLog({ hotel, search, onSearch }: Props & { hotel: Property }) {
  const me = useMe()
  const online = useOnline()
  const queryClient = useQueryClient()
  const page = search.page ?? 1
  const input = {
    propertyId: hotel.id,
    page,
    pageSize: PAGE_SIZE,
    ...(search.kind ? { kind: search.kind } : {}),
    ...(search.channel ? { channel: search.channel } : {}),
    ...(search.status ? { status: search.status } : {}),
    ...(search.from ? { from: search.from } : {}),
    ...(search.to ? { to: search.to } : {}),
    ...(search.q ? { search: search.q } : {}),
  }
  const log = useQuery({
    ...orpc.guestMessages.log.queryOptions({ input }),
    enabled: online,
    placeholderData: (previous) => previous,
  })
  const resend = useMutation(
    orpc.guestMessages.resend.mutationOptions({
      onSuccess: (row) => {
        toast.success(`Sending again to ${row.guestName}`)
        void queryClient.invalidateQueries({ queryKey: orpc.guestMessages.log.key() })
      },
      onError: (error) => toast.error(problemMessage(error)),
    }),
  )
  const filtered = Boolean(
    search.kind || search.channel || search.status || search.from || search.to || search.q,
  )
  const clear = () =>
    onSearch({
      kind: undefined,
      channel: undefined,
      status: undefined,
      from: undefined,
      to: undefined,
      q: undefined,
      page: undefined,
    })
  const data = log.data
  const canSetUp = me.can('guest_messages.setup')

  return (
    <div className="flex flex-col gap-5">
      <MessagesOffline />
      <PageHeader
        title={TITLE}
        description={
          data
            ? `${data.total.toLocaleString('en-GB')} ${data.total === 1 ? 'message' : 'messages'}${filtered ? ' match' : ''}`
            : DESCRIPTION
        }
      />
      <Card className="overflow-hidden">
        <Filters search={search} onSearch={onSearch} disabled={!online} />
        {!online && !data ? (
          <EmptyState icon={MessageSquareText} className="m-4 border-dashed shadow-none">
            {NEEDS_CONNECTION}. The log shows once you’re back online.
          </EmptyState>
        ) : log.isPending ? (
          <RowsSkeleton rows={6} label="Loading messages" />
        ) : !data ? (
          <div className="p-4">
            <LoadError onRetry={() => void log.refetch()} retrying={log.isFetching} />
          </div>
        ) : data.items.length === 0 ? (
          filtered ? (
            <EmptyState
              icon={SearchX}
              className="m-4 border-dashed shadow-none"
              action={
                <Button className="max-lg:h-11" onClick={clear}>
                  Clear filters
                </Button>
              }
            >
              No messages match these filters.
            </EmptyState>
          ) : (
            <EmptyState
              icon={MessageSquareText}
              tone="brand"
              className="m-4 border-dashed shadow-none"
              action={
                canSetUp ? (
                  <Link
                    to="/guests/messages/templates"
                    className="inline-flex h-11 items-center rounded-sm bg-pri px-4 font-medium text-white hover:bg-pri-hover lg:h-10"
                  >
                    Set up templates
                  </Link>
                ) : null
              }
            >
              No messages yet. Confirmations, reminders and review requests appear here once guests
              start booking.
            </EmptyState>
          )
        ) : (
          <ScrollRegion label="Messages" className="md:overflow-x-auto">
            <LogTable
              rows={data.items}
              timeZone={data.timeZone}
              dimmed={log.isPlaceholderData}
              canResend={online}
              resending={resend.isPending ? resend.variables?.id : undefined}
              onResend={(row: GuestMessageRow) =>
                resend.mutate({ propertyId: hotel.id, id: row.id })
              }
            />
          </ScrollRegion>
        )}
      </Card>
      {data ? (
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          total={data.total}
          onPage={(next) => onSearch({ page: next }, { push: true })}
        />
      ) : null}
    </div>
  )
}

function Filters({
  search,
  onSearch,
  disabled,
}: {
  search: LogSearch
  onSearch: OnLogSearch
  disabled: boolean
}) {
  return (
    <div className="flex flex-col gap-3 border-b border-border px-4 py-3">
      <SearchBox
        value={search.q}
        disabled={disabled}
        onChange={(q) => onSearch({ q, page: undefined })}
      />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <SelectField
          label="Message"
          value={search.kind ?? ''}
          placeholder="All messages"
          disabled={disabled}
          options={GUEST_MESSAGE_KINDS.map((value) => ({
            value,
            label: GUEST_MESSAGE_KIND_LABELS[value],
          }))}
          onChange={(event) =>
            onSearch({
              kind: (event.currentTarget.value || undefined) as LogSearch['kind'],
              page: undefined,
            })
          }
        />
        <SelectField
          label="Channel"
          value={search.channel ?? ''}
          placeholder="All channels"
          disabled={disabled}
          options={GUEST_MESSAGE_CHANNELS.map((value) => ({
            value,
            label: GUEST_MESSAGE_CHANNEL_LABELS[value],
          }))}
          onChange={(event) =>
            onSearch({
              channel: (event.currentTarget.value || undefined) as LogSearch['channel'],
              page: undefined,
            })
          }
        />
        <SelectField
          label="Status"
          value={search.status ?? ''}
          placeholder="Any status"
          disabled={disabled}
          options={GUEST_MESSAGE_STATUSES.map((value) => ({
            value,
            label: GUEST_MESSAGE_STATUS_LABELS[value],
          }))}
          onChange={(event) =>
            onSearch({
              status: (event.currentTarget.value || undefined) as LogSearch['status'],
              page: undefined,
            })
          }
        />
        <Field
          label="From"
          type="date"
          value={search.from ?? ''}
          disabled={disabled}
          max={search.to}
          onChange={(event) =>
            onSearch({ from: event.currentTarget.value || undefined, page: undefined })
          }
        />
        <Field
          label="To"
          type="date"
          value={search.to ?? ''}
          disabled={disabled}
          min={search.from}
          onChange={(event) =>
            onSearch({ to: event.currentTarget.value || undefined, page: undefined })
          }
        />
      </div>
    </div>
  )
}

function SearchBox({
  value,
  disabled,
  onChange,
}: {
  value: string | undefined
  disabled: boolean
  onChange: (q: string | undefined) => void
}) {
  const [text, setText] = useState(value ?? '')
  // Cleared or changed from outside (Clear filters, the back button); not while typing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reacts to the address only.
  useEffect(() => {
    if ((value ?? '') !== text.trim()) setText(value ?? '')
  }, [value])
  useEffect(() => {
    const timer = setTimeout(() => {
      const q = text.trim() || undefined
      if (q !== value) onChange(q)
    }, 300)
    return () => clearTimeout(timer)
  }, [text, value, onChange])
  return (
    <label htmlFor="message-search" className="relative flex min-w-0 items-center sm:max-w-sm">
      <span className="sr-only">Search by guest or booking number</span>
      <Search
        className="pointer-events-none absolute left-2.5 size-4 text-text-3"
        aria-hidden="true"
      />
      <Input
        id="message-search"
        type="search"
        value={text}
        disabled={disabled}
        onChange={(event) => setText(event.target.value)}
        placeholder="Search by guest or booking number"
        className="h-11 pl-8 lg:h-9"
      />
    </label>
  )
}
