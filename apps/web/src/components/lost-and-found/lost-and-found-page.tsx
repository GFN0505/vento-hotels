// Lost and found (design #39 RCLost on phones, HKOffice's Lost and found card on desktop; spec:
// docs/specs/stage-2-lost-and-found.md): a hotel page. "Kora Victoria Island · 14 items held", Log a
// found item, chips Held / Due to dispose / Closed, server-paginated. Phones see cards (the item,
// "403 · Housekeeping office, shelf B", "LF-1182 · Kept · 89 days left"); desktop a table (Ref, Item,
// Found, By, Status, Kept until). A card or row opens its side panel. Items saved on this device and
// not sent yet show on top of Held. Offline it reads the last copy and logging still works.
import { useQuery } from '@tanstack/react-query'
import {
  formatRateDate,
  LOST_ITEM_VIEW_LABELS,
  LOST_ITEM_VIEWS,
  type LostItemCard,
  type LostItemView,
  lostItemStatusWords,
  lostItemTone,
  lostItemWhere,
  type Property,
} from '@vento/shared'
import { AlertTriangle, Camera, PackageSearch, Plus } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { TD, TH } from '@/components/settings/table-styles'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Pagination } from '@/components/ui/pagination'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { offlineSince, useOnline } from '@/offline/connection'
import { type LostItemCommand, useOutbox } from '@/offline/outbox'
import { ItemPanel } from './item-panel'
import { foundWords } from './model'

const LogSheet = lazy(() => import('./log-sheet').then((m) => ({ default: m.LogSheet })))

// Picks up items logged on other phones.
const REFRESH_MS = 60_000
const PAGE_SIZE = 25

type Props = {
  view: LostItemView
  page: number
  item: string | undefined
  onView: (view: LostItemView) => void
  onPage: (page: number) => void
  onItem: (id: string | undefined) => void
}

export function LostAndFoundPage(props: Props) {
  const me = useMe()
  const { scope } = useProperty()
  useScopedTitle('Lost and found')
  if (me.isPending || !scope) return <ListSkeleton />
  if (!me.can('lost_found.log') && !me.can('lost_found.manage')) {
    return <NoAccess what="lost and found" ask="Ask your GM if you need it." />
  }
  if (scope.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Lost and found" scope="pick" />
        <PickHotel title="Lost and found is kept per hotel. Pick a hotel." />
      </div>
    )
  }
  return (
    <HotelItems
      key={scope.hotel.id}
      hotel={scope.hotel}
      memberId={me.data?.member.id}
      canLog={me.can('lost_found.log')}
      {...props}
    />
  )
}

function HotelItems({
  hotel,
  memberId,
  canLog,
  view,
  page,
  item,
  onView,
  onPage,
  onItem,
}: Props & { hotel: Property; memberId: string | undefined; canLog: boolean }) {
  const online = useOnline()
  const outbox = useOutbox()
  const [logging, setLogging] = useState(false)
  const query = useQuery({
    ...orpc.lostItems.list.queryOptions({
      input: { propertyId: hotel.id, view, page, pageSize: PAGE_SIZE },
    }),
    refetchInterval: REFRESH_MS,
    placeholderData: (previous) => previous,
  })
  const data = query.data
  // Saved on this device and not sent yet: on top of Held, page 1.
  const saved =
    view === 'held' && page === 1
      ? outbox.filter(
          (q): q is LostItemCommand & { state: 'waiting' } =>
            q.kind === 'lostItems.log' &&
            q.state === 'waiting' &&
            q.memberId === memberId &&
            q.input.propertyId === hotel.id,
        )
      : []
  const log = canLog && memberId ? () => setLogging(true) : undefined

  const header = (
    <PageHeader
      title="Lost and found"
      description={
        data ? (
          <span className="num">
            {data.hotel.name} · {data.counts.held} {data.counts.held === 1 ? 'item' : 'items'} held
            {data.counts.due ? ` · ${data.counts.due} due to dispose` : ''}
          </span>
        ) : undefined
      }
      actions={
        log ? (
          <Button variant="primary" size="xl" className="max-lg:w-full lg:h-9" onClick={log}>
            <Plus className="size-4" aria-hidden="true" />
            <span className="lg:hidden">Log a found item</span>
            <span className="max-lg:hidden">Log item</span>
          </Button>
        ) : undefined
      }
    />
  )

  const chips = (
    <fieldset className="flex gap-1.5 overflow-x-auto">
      <legend className="sr-only">Show items</legend>
      {LOST_ITEM_VIEWS.map((v) => {
        const n = v === 'held' ? data?.counts.held : v === 'due' ? data?.counts.due : undefined
        return (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => onView(v)}
            className={cn(
              'inline-flex h-11 flex-none items-center gap-1.5 rounded-full border px-3 text-sm font-medium lg:h-8',
              view === v
                ? 'border-pri bg-pri-soft text-pri-ink'
                : 'border-border-strong bg-surface text-text-2 hover:bg-surface-2',
            )}
          >
            {LOST_ITEM_VIEW_LABELS[v]}
            {n !== undefined ? (
              <span className={cn('num', view === v ? 'text-pri-ink' : 'text-text-3')}>{n}</span>
            ) : null}
          </button>
        )
      })}
    </fieldset>
  )

  const body =
    query.isPending && !data ? (
      <ListSkeleton />
    ) : !data ? (
      <EmptyState
        icon={AlertTriangle}
        action={
          <Button
            className="max-lg:h-11"
            onClick={() => query.refetch()}
            loading={query.isFetching}
          >
            Try again
          </Button>
        }
      >
        {query.error ? problemMessage(query.error) : "Lost and found didn't load. Try again."}
      </EmptyState>
    ) : data.items.length === 0 && saved.length === 0 ? (
      <EmptyState
        icon={PackageSearch}
        tone="brand"
        action={
          view === 'held' && log ? (
            <Button className="max-lg:h-11" onClick={log}>
              Log item
            </Button>
          ) : undefined
        }
      >
        {view === 'held'
          ? 'Nothing held. Found items logged on phones appear here with photo and location.'
          : view === 'due'
            ? 'Nothing due to dispose.'
            : 'Nothing returned or disposed yet.'}
      </EmptyState>
    ) : (
      <>
        <ul className="flex flex-col gap-2.5 lg:hidden">
          {saved.map((q) => (
            <li key={q.input.idempotencyKey}>
              <SavedCard command={q} />
            </li>
          ))}
          {data.items.map((card) => (
            <li key={card.id}>
              <PhoneCard
                card={card}
                today={data.hotel.businessDate}
                onOpen={() => onItem(card.id)}
              />
            </li>
          ))}
        </ul>
        <section
          aria-labelledby="lf-table"
          className="overflow-hidden rounded-lg border border-border bg-surface shadow-card max-lg:hidden"
        >
          <h2 id="lf-table" className="border-b border-border px-4 py-3 font-semibold">
            Lost and found · {data.counts.held} held
          </h2>
          <Table
            items={data.items}
            saved={saved}
            today={data.hotel.businessDate}
            timeZone={data.hotel.timeZone}
            onOpen={onItem}
          />
        </section>
        <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
      </>
    )

  return (
    <div className="flex flex-col gap-4">
      <Offline online={online} savedAt={query.dataUpdatedAt} />
      {header}
      {chips}
      {body}
      {item && data ? (
        <ItemPanel id={item} timeZone={data.hotel.timeZone} onClose={() => onItem(undefined)} />
      ) : null}
      {logging && memberId ? (
        <Suspense fallback={null}>
          <LogSheet propertyId={hotel.id} memberId={memberId} onClose={() => setLogging(false)} />
        </Suspense>
      ) : null}
    </div>
  )
}

function Thumb({ hasPhoto }: { hasPhoto: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="grid size-14 flex-none place-items-center rounded-[10px] bg-surface-2 text-text-3"
    >
      {hasPhoto ? <Camera className="size-5" /> : <PackageSearch className="size-5" />}
    </span>
  )
}

function PhoneCard({
  card,
  today,
  onOpen,
}: {
  card: LostItemCard
  today: string
  onOpen: () => void
}) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={onOpen}
      className="flex w-full min-w-0 items-center gap-3 rounded-[10px] border border-border bg-surface p-3 text-left shadow-card hover:bg-surface-2"
    >
      <Thumb hasPhoto={card.hasPhoto} />
      <span className="flex min-w-0 grow flex-col gap-0.5">
        <span className="font-medium break-words">{card.description}</span>
        <span className="text-sm text-text-2">
          {lostItemWhere(card)} · {card.storage}
        </span>
        <span className="num text-sm text-text-3">
          {card.number} · {lostItemStatusWords(card, today)}
        </span>
      </span>
    </button>
  )
}

function SavedCard({ command }: { command: LostItemCommand }) {
  return (
    <div className="flex w-full min-w-0 items-center gap-3 rounded-[10px] border border-border bg-surface p-3 shadow-card">
      <Thumb hasPhoto={Boolean(command.input.photo)} />
      <span className="flex min-w-0 grow flex-col gap-0.5">
        <span className="font-medium break-words">{command.input.description}</span>
        <span className="text-sm text-text-2">{command.input.storage}</span>
        <span className="w-fit rounded-full bg-am-bg px-2 py-0.5 text-[11px] font-semibold text-am">
          Saved on this device
        </span>
      </span>
    </div>
  )
}

function Table({
  items,
  saved,
  today,
  timeZone,
  onOpen,
}: {
  items: readonly LostItemCard[]
  saved: readonly LostItemCommand[]
  today: string
  timeZone: string
  onOpen: (id: string) => void
}) {
  return (
    <table className="w-full border-collapse text-left">
      <thead>
        <tr>
          <th scope="col" className={cn(TH, 'pl-4')}>
            Ref
          </th>
          <th scope="col" className={TH}>
            Item
          </th>
          <th scope="col" className={TH}>
            Found
          </th>
          <th scope="col" className={TH}>
            By
          </th>
          <th scope="col" className={TH}>
            Status
          </th>
          <th scope="col" className={cn(TH, 'pr-4')}>
            Kept until
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {saved.map((q) => (
          <tr key={q.input.idempotencyKey}>
            <td className={cn(TD, 'pl-4 text-text-3')}>–</td>
            <td className={TD}>{q.input.description}</td>
            <td className={TD} colSpan={3}>
              <StatusBadge tone="amber">Saved on this device</StatusBadge>
            </td>
            <td className={cn(TD, 'pr-4 text-text-3')}>–</td>
          </tr>
        ))}
        {items.map((card) => (
          <tr
            key={card.id}
            onClick={(event) => {
              if ((event.target as HTMLElement).closest('button')) return
              onOpen(card.id)
            }}
            className="group/row cursor-pointer hover:bg-surface-2/60"
          >
            <td className={cn(TD, 'num pl-4 text-text-2')}>{card.number}</td>
            <td className={TD}>
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => onOpen(card.id)}
                className="text-left font-medium group-hover/row:text-pri-ink"
              >
                {card.description}
              </button>
            </td>
            <td className={cn(TD, 'num text-text-2')}>{foundWords(card, timeZone)}</td>
            <td className={cn(TD, 'text-text-2')}>{card.foundByName}</td>
            <td className={TD}>
              <StatusBadge tone={lostItemTone(card, today)}>
                {lostItemStatusWords(card, today)}
              </StatusBadge>
            </td>
            <td className={cn(TD, 'num pr-4 text-text-2')}>
              {card.status === 'stored' && !card.idDocuments ? formatRateDate(card.keptUntil) : '–'}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Offline({ online, savedAt }: { online: boolean; savedAt: number }) {
  if (online) return null
  const since = offlineSince()
  const clock = (at: number) =>
    new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(at)
  return (
    <div role="status" className="rounded-lg border border-border bg-am-bg px-4 py-2.5 text-am">
      <span className="font-semibold">{since ? `Offline since ${clock(since)}.` : 'Offline.'}</span>{' '}
      {savedAt ? `Items as of ${clock(savedAt)}. ` : ''}Found items you log are saved on this device
      and sent when you're back; changing an item needs a connection.
    </div>
  )
}

function ListSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading lost and found"
      className="flex flex-col gap-2.5"
    >
      {['a', 'b', 'c', 'd'].map((key) => (
        <span key={key} className="h-24 animate-pulse rounded-[10px] bg-surface-2" />
      ))}
    </div>
  )
}
