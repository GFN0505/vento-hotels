// A group booking (design #32 GroupRes, GroupResM; spec stage-1-group-reservations.md): the group's
// header and figures, the rooming list with its unnamed rooms, rooms and rates, and the master folio.
// Names are added from the list (Add names) or one room at a time; each room is cancelled or marked
// no-show on its own. Group blocks, Add rooms and Check in group come later (spec "Out of scope").
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  type GroupRoom,
  type GroupView,
  NAME_TO_COME,
  newId,
  type ReservationDetail,
} from '@vento/shared'
import {
  AlertTriangle,
  ArrowRight,
  BedDouble,
  CalendarDays,
  ListPlus,
  Receipt,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { SettleFolioDialog } from '@/components/folio/settle-folio-dialog'
import { Message } from '@/components/rooms/message'
import { TH } from '@/components/settings/table-styles'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { EndDialog } from '../reservations/end-dialog'
import {
  dateLabel,
  naira,
  nightsBetweenDates,
  statusLabel,
  statusTone,
  stayRange,
} from '../reservations/format'
import { ReservationsOffline } from '../reservations/offline-note'
import { AddNamesSheet } from './add-names-sheet'
import { NameRoomDialog } from './name-room-dialog'

type Pill = 'all' | 'unnamed'
type Open =
  | { kind: 'names' }
  | { kind: 'name'; room: GroupRoom }
  | { kind: 'cancel' | 'no_show'; room: GroupRoom }
  | { kind: 'settle_city_ledger' }
  | null

type Tone = 'emerald' | 'amber' | 'blue' | 'rose' | 'slate'
const ROOM_STATUS: Record<GroupRoom['status'], { label: string; tone: Tone }> = {
  confirmed: { label: 'Confirmed', tone: 'blue' },
  checked_in: { label: 'In house', tone: 'emerald' },
  checked_out: { label: 'Checked out', tone: 'slate' },
  cancelled: { label: 'Cancelled', tone: 'rose' },
  no_show: { label: 'No-show', tone: 'rose' },
}

export function GroupPage({ detail }: { detail: ReservationDetail }) {
  const group = useQuery(orpc.groups.get.queryOptions({ input: { reservationId: detail.id } }))
  useScopedTitle(group.data?.groupName ?? detail.group ?? 'Group')
  const [open, setOpen] = useState<Open>(null)
  const [pill, setPill] = useState<Pill>('all')

  if (group.isPending) return <GroupSkeleton />
  if (group.isError && !group.data) {
    return (
      <div className="flex flex-col gap-4">
        <Crumbs number={detail.number} />
        <Card>
          <Message icon={AlertTriangle} title="Couldn’t load the group" alert>
            <p className="text-text-2">
              Nothing changed. {problemMessage(group.error)} Individual reservations in the group
              still work.
            </p>
            <Button className="max-lg:h-11" onClick={() => group.refetch()}>
              Try again
            </Button>
          </Message>
        </Card>
      </div>
    )
  }
  const g = group.data
  const unnamed = g.rooms.filter((r) => r.guest === null && r.status === 'confirmed')
  const shown = pill === 'unnamed' ? unnamed : g.rooms
  return (
    <div className="flex flex-col gap-4">
      <ReservationsOffline savedAt={group.dataUpdatedAt} />
      <Crumbs number={g.number} />
      <Header group={g} unnamed={unnamed.length} onNames={() => setOpen({ kind: 'names' })} />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <RoomingList
          group={g}
          rooms={shown}
          pill={pill}
          unnamed={unnamed.length}
          onPill={setPill}
          onOpen={setOpen}
        />
        <div className="flex min-w-0 flex-col gap-4">
          <RatesCard group={g} />
          <MasterCard group={g} onCityLedger={() => setOpen({ kind: 'settle_city_ledger' })} />
        </div>
      </div>
      {open?.kind === 'names' ? (
        <AddNamesSheet group={g} rooms={unnamed} onClose={() => setOpen(null)} />
      ) : null}
      {open?.kind === 'name' ? (
        <NameRoomDialog group={g} room={open.room} onClose={() => setOpen(null)} />
      ) : null}
      {open?.kind === 'cancel' || open?.kind === 'no_show' ? (
        <EndDialog
          detail={detail}
          mode={open.kind}
          room={{
            stayId: open.room.stayId,
            label: `${open.room.roomTypeName} · ${open.room.guest?.name ?? NAME_TO_COME}`,
          }}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.kind === 'settle_city_ledger' && g.master?.folioId ? (
        <SettleFolioDialog
          folioId={g.master.folioId}
          accountName={g.master.payerName}
          balance={g.master.balance}
          timeZone={detail.property.timeZone}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  )
}

function Crumbs({ number }: { number: string }) {
  return (
    <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm text-text-2">
      <Link
        to="/reservations"
        className="inline-flex min-h-11 items-center hover:text-pri-ink hover:underline lg:min-h-0"
      >
        Reservations
      </Link>
      <span className="text-text-3" aria-hidden="true">
        /
      </span>
      <span className="num" aria-current="page">
        {number} · Group
      </span>
    </nav>
  )
}

function Header({
  group: g,
  unnamed,
  onNames,
}: {
  group: GroupView
  unnamed: number
  onNames: () => void
}) {
  const online = useOnline()
  const who = g.corporate?.name ?? g.contact.name
  const days = nightsBetweenDates(g.property.businessDate, g.arrival)
  const arrives =
    days > 1 ? `in ${days} days` : days === 1 ? 'tomorrow' : days === 0 ? 'today' : 'arrived'
  const namedShare = g.live ? Math.round((g.named / g.live) * 100) : 0
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-4">
        <div className="flex min-w-0 items-start gap-3.5">
          <span
            aria-hidden="true"
            className="grid size-12 flex-none place-items-center rounded-full bg-pri-soft text-pri-ink"
          >
            <Users className="size-5" strokeWidth={1.9} />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1
                tabIndex={-1}
                className="truncate text-[22px] leading-tight font-semibold tracking-[-0.02em] focus:outline-none"
                title={g.groupName}
              >
                {g.groupName}
              </h1>
              <StatusBadge tone={statusTone(g.status)}>{statusLabel(g.status)}</StatusBadge>
            </div>
            <span className="num text-sm text-text-2">
              {g.number} · {who} · {stayRange(g.arrival, g.departure)} · one booking,{' '}
              {g.live === 1 ? '1 room' : `${g.live} rooms`}
            </span>
          </div>
        </div>
        {g.can.manage && unnamed > 0 ? (
          <Button variant="primary" className="max-lg:h-11" disabled={!online} onClick={onNames}>
            <ListPlus className="size-4" aria-hidden="true" />
            Add names
          </Button>
        ) : null}
      </div>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-t border-border px-5 py-4 lg:grid-cols-4">
        <Figure icon={BedDouble} label="Rooms">
          {g.types.map((t) => `${t.rooms} ${t.name}`).join(' · ') || 'None left'}
        </Figure>
        <Figure icon={Users} label="Named">
          <span className="num">
            {g.named} of {g.live}
          </span>
          <span
            className="mt-1.5 block h-1.5 w-full max-w-40 overflow-hidden rounded-full bg-surface-3"
            role="img"
            aria-label={`${namedShare}% named`}
          >
            <span
              className="block h-full rounded-full bg-pri transition-[width] duration-500"
              style={{ width: `${namedShare}%` }}
            />
          </span>
        </Figure>
        <Figure icon={Wallet} label="Master folio">
          {g.master ? (
            <>
              <span className="num">{naira(g.master.balance)}</span>
              <span className="block text-xs font-normal text-text-2">
                {naira(g.master.received)} received
              </span>
            </>
          ) : (
            <span className="text-text-2">Each guest pays</span>
          )}
        </Figure>
        <Figure icon={CalendarDays} label="Arrives">
          <span className="num">{dateLabel(g.arrival, false)}</span>
          <span className="block text-xs font-normal text-text-2">{arrives}</span>
        </Figure>
      </dl>
    </Card>
  )
}

function Figure({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof Users
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="flex items-center gap-1.5 text-[11px] leading-4 font-semibold tracking-[0.05em] text-text-3 uppercase">
        <Icon className="size-3.5" aria-hidden="true" />
        {label}
      </dt>
      <dd className="min-w-0 font-medium">{children}</dd>
    </div>
  )
}

function RoomingList({
  group: g,
  rooms,
  pill,
  unnamed,
  onPill,
  onOpen,
}: {
  group: GroupView
  rooms: GroupRoom[]
  pill: Pill
  unnamed: number
  onPill: (pill: Pill) => void
  onOpen: (open: Open) => void
}) {
  const online = useOnline()
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 className="text-base font-semibold">Rooming list · {g.rooms.length}</h2>
        <fieldset className="flex gap-1.5">
          <legend className="sr-only">Show</legend>
          {(
            [
              ['all', 'All', null],
              ['unnamed', 'Unnamed', unnamed],
            ] as const
          ).map(([value, label, n]) => (
            <button
              key={value}
              type="button"
              aria-pressed={pill === value}
              onClick={() => onPill(value)}
              className={cn(
                'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-sm font-medium lg:min-h-7',
                pill === value
                  ? 'border-pri-line bg-pri-soft text-pri-ink'
                  : 'border-border text-text-2 hover:bg-surface-2',
              )}
            >
              {label}
              {n !== null ? <span className="num text-xs">{n}</span> : null}
            </button>
          ))}
        </fieldset>
      </div>
      {rooms.length === 0 ? (
        <p className="px-4 py-10 text-center text-text-2">
          {pill === 'unnamed' ? 'Every room has its guest’s name.' : 'No rooms in this group now.'}
        </p>
      ) : (
        <table className="w-full border-collapse text-left max-md:block">
          <thead className="max-md:sr-only">
            <tr>
              <th className={TH}>Guest</th>
              <th className={TH}>Room type</th>
              <th className={TH}>Stay</th>
              <th className={TH}>Room</th>
              <th className={TH}>Status</th>
              <th className={cn(TH, 'text-right')}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="max-md:flex max-md:flex-col max-md:gap-2 max-md:p-3">
            {rooms.map((room) => (
              <RoomRow
                key={room.stayId}
                room={room}
                online={online}
                manage={g.can.manage}
                onOpen={onOpen}
              />
            ))}
          </tbody>
        </table>
      )}
    </Card>
  )
}

function RoomRow({
  room,
  online,
  manage,
  onOpen,
}: {
  room: GroupRoom
  online: boolean
  manage: boolean
  onOpen: (open: Open) => void
}) {
  const status = ROOM_STATUS[room.status]
  const ended = room.status === 'cancelled' || room.status === 'no_show'
  const label = room.guest?.name ?? NAME_TO_COME
  return (
    <tr className="border-b border-border last:border-0 max-md:grid max-md:grid-cols-[1fr_auto] max-md:gap-x-3 max-md:gap-y-1 max-md:rounded-md max-md:border max-md:p-3">
      <td className="px-3 py-2.5 max-md:p-0">
        {room.guest ? (
          <span className={cn('font-medium', ended && 'text-text-3 line-through')}>
            {room.guest.name}
          </span>
        ) : (
          <span className={cn('text-text-3 italic', ended && 'line-through')}>{NAME_TO_COME}</span>
        )}
      </td>
      <td className="px-3 py-2.5 text-text-2 max-md:col-start-1 max-md:p-0 max-md:text-sm">
        {room.roomTypeName}
      </td>
      <td className="num px-3 py-2.5 text-text-2 max-md:col-start-1 max-md:p-0 max-md:text-sm">
        {stayRange(room.arrival, room.departure)}
      </td>
      <td className="num px-3 py-2.5 max-md:hidden">
        {room.room ?? <span className="text-text-3">–</span>}
      </td>
      <td className="px-3 py-2.5 max-md:col-start-2 max-md:row-start-1 max-md:p-0">
        <StatusBadge
          tone={room.guest || ended || room.status !== 'confirmed' ? status.tone : 'amber'}
        >
          {room.guest || ended || room.status !== 'confirmed' ? status.label : 'Unnamed'}
        </StatusBadge>
      </td>
      <td className="px-3 py-2 text-right max-md:col-span-2 max-md:p-0 max-md:pt-1.5 max-md:text-left">
        <div className="inline-flex flex-wrap gap-1.5 max-md:flex">
          {manage && room.can.name ? (
            <Button
              size="sm"
              variant={room.guest ? 'ghost' : 'default'}
              className="max-lg:h-11"
              disabled={!online}
              aria-label={`${room.guest ? 'Change name' : 'Add name'} · ${room.roomTypeName} · ${label}`}
              onClick={() => onOpen({ kind: 'name', room })}
            >
              {room.guest ? null : <UserPlus className="size-3.5" aria-hidden="true" />}
              {room.guest ? 'Change name' : 'Add name'}
            </Button>
          ) : null}
          {room.can.folio && room.status !== 'cancelled' ? (
            <Link
              to="/folio/$stayId"
              params={{ stayId: room.stayId }}
              className="inline-flex h-7 items-center rounded-sm px-2.5 text-sm font-medium text-text-2 hover:bg-surface-3 max-lg:h-11"
              aria-label={`Folio · ${label}`}
            >
              Folio
            </Link>
          ) : null}
          {room.can.cancel ? (
            <Button
              size="sm"
              variant="ghost"
              className="text-ro max-lg:h-11"
              disabled={!online}
              aria-label={`Cancel room · ${room.roomTypeName} · ${label}`}
              onClick={() => onOpen({ kind: 'cancel', room })}
            >
              Cancel room
            </Button>
          ) : null}
          {room.can.noShow ? (
            <Button
              size="sm"
              variant="ghost"
              className="text-ro max-lg:h-11"
              disabled={!online}
              aria-label={`Mark no-show · ${room.roomTypeName} · ${label}`}
              onClick={() => onOpen({ kind: 'no_show', room })}
            >
              Mark no-show
            </Button>
          ) : null}
        </div>
      </td>
    </tr>
  )
}

function RatesCard({ group: g }: { group: GroupView }) {
  const nights = nightsBetweenDates(g.arrival, g.departure)
  return (
    <Card>
      <div className="border-b border-border px-4 py-3">
        <h2 className="text-base font-semibold">Rooms and rates</h2>
      </div>
      {g.types.length === 0 ? (
        <p className="px-4 py-6 text-text-2">
          No rooms in this group now. Every room was cancelled.
        </p>
      ) : (
        <table className="w-full border-collapse text-left">
          <thead>
            <tr>
              <th className={TH}>Room type</th>
              <th className={cn(TH, 'text-right')}>Rooms</th>
              <th className={cn(TH, 'text-right')}>Rate</th>
              <th className={cn(TH, 'text-right')}>Per night</th>
            </tr>
          </thead>
          <tbody>
            {g.types.map((t) => (
              <tr key={t.roomTypeId} className="border-b border-border last:border-0">
                <td className="px-3 py-2.5">{t.name}</td>
                <td className="num px-3 py-2.5 text-right">{t.rooms}</td>
                <td className="num px-3 py-2.5 text-right">{naira(t.rate)}</td>
                <td className="num px-3 py-2.5 text-right font-medium">{naira(t.perNight)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="num border-t border-border px-4 py-2.5 text-sm text-text-2">
        Booked {naira(g.quotedTotal)} incl. taxes · {nights === 1 ? '1 night' : `${nights} nights`}
        {g.depositDue ? ` · deposit ${naira(g.depositDue.amount)}` : ''}
      </p>
    </Card>
  )
}

function MasterCard({ group: g, onCityLedger }: { group: GroupView; onCityLedger: () => void }) {
  const client = useQueryClient()
  const online = useOnline()
  const key = useRef(newId())
  const settle = useMutation({
    mutationFn: () => api.groups.settleMaster({ idempotencyKey: key.current, reservationId: g.id }),
    onSuccess: () => {
      toast.success('Master folio settled')
      void client.invalidateQueries({ queryKey: orpc.groups.key() })
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  const m = g.master
  const routed = g.routing === 'everything' ? 'Everything' : 'Room, meals in the rate and taxes'
  return (
    <Card>
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 className="text-base font-semibold">Master folio</h2>
        {m ? <span className="num text-sm text-text-3">{m.number}</span> : null}
      </div>
      {m ? (
        <>
          <ul className="flex flex-col">
            <RouteLine what={routed} to={`Master folio · ${m.payerName}`} />
            {g.routing !== 'everything' ? (
              <RouteLine what="Everything else" to="Each guest pays" />
            ) : null}
          </ul>
          <dl className="grid grid-cols-3 gap-3 border-t border-border px-4 py-3">
            <Amount label="Charged" value={m.charged} />
            <Amount label="Received" value={m.received} />
            <Amount label="Balance" value={m.balance} strong />
          </dl>
          <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
            {g.can.folio ? (
              <Link
                to="/folio/$stayId"
                params={{ stayId: m.stayId }}
                search={{ letter: 'M' }}
                className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-border-strong bg-surface px-3 font-medium hover:bg-surface-2 max-lg:h-11"
              >
                <Receipt className="size-4" aria-hidden="true" />
                Open master folio
              </Link>
            ) : null}
            {m.status === 'open' && g.can.settle ? (
              m.settle.cityLedger && m.settle.allowed ? (
                <Button className="max-lg:h-11" disabled={!online} onClick={onCityLedger}>
                  Settle to {m.payerName}
                </Button>
              ) : (
                <Button
                  className="max-lg:h-11"
                  disabled={!online || !m.settle.allowed}
                  loading={settle.isPending}
                  onClick={() => settle.mutate()}
                >
                  Settle master folio
                </Button>
              )
            ) : null}
            {m.status !== 'open' ? <StatusBadge tone="slate">Settled</StatusBadge> : null}
          </div>
          {m.status === 'open' && m.settle.blocked ? (
            <p className="border-t border-border px-4 py-2.5 text-sm text-text-2">
              {m.settle.blocked}
            </p>
          ) : null}
        </>
      ) : (
        <p className="px-4 py-4 text-text-2">
          No master folio: each guest pays for their own room
          {g.corporate ? `, or ${g.corporate.name} on each room’s folio` : ''}.
        </p>
      )}
    </Card>
  )
}

function RouteLine({ what, to }: { what: string; to: string }) {
  return (
    <li className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5 text-sm last:border-0">
      <span>{what}</span>
      <span className="flex min-w-0 items-center gap-1.5 text-right text-text-2">
        <ArrowRight className="size-3.5 flex-none" aria-hidden="true" />
        <span className="truncate">{to}</span>
      </span>
    </li>
  )
}

function Amount({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-text-3">{label}</dt>
      <dd className={cn('num truncate', strong && 'font-semibold')}>{naira(value)}</dd>
    </div>
  )
}

function GroupSkeleton() {
  return (
    <div
      role="status"
      className="flex flex-col gap-4"
      aria-busy="true"
      aria-label="Loading the group"
    >
      <div className="h-11 w-48 animate-pulse rounded-sm bg-surface-2" />
      <Card className="h-[164px] animate-pulse" />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <Card className="flex flex-col">
          {['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8'].map((row) => (
            <div key={row} className="flex gap-4 border-b border-border px-4 py-3.5 last:border-0">
              <div className="h-2.5 flex-[2] rounded-full bg-surface-3" />
              <div className="h-2.5 flex-1 rounded-full bg-surface-3" />
              <div className="h-2.5 flex-1 rounded-full bg-surface-3" />
              <div className="h-2.5 flex-1 rounded-full bg-surface-3" />
            </div>
          ))}
        </Card>
        <Card className="h-64 animate-pulse" />
      </div>
    </div>
  )
}
