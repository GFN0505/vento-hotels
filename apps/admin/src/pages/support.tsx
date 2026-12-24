// The read-only support view (decision 0050): the hotel's Home, reservations, rooms, bills and
// settings as its owner sees them, with guest phone, email and ID masked by the server. Nothing
// here can change anything: these pages only call the support reads.

import { LoadError, Loading, Table, td, th } from '@admin/components/page'
import { api, isViewEnded, orpc } from '@admin/lib/api'
import { clock, day, featureLabel, naira } from '@admin/lib/format'
import { useTitle } from '@admin/lib/title'
import { SUPPORT_TABS } from '@admin/router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import type { HomeHotel, Page, ReservationRow, RoomView } from '@vento/shared'
import type { SupportSettings, SupportView } from '@vento/shared/admin'
import { Eye, LogOut } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Pagination } from '@/components/ui/pagination'
import { StatusBadge } from '@/components/ui/status-badge'
import { cn } from '@/lib/cn'

const route = getRouteApi('/staff/support/$viewId')
type Tab = (typeof SUPPORT_TABS)[number]
const TAB_LABELS: Record<Tab, string> = {
  home: 'Home',
  reservations: 'Reservations',
  rooms: 'Rooms',
  bills: 'Bills',
  settings: 'Settings',
}

export function SupportPage() {
  const { viewId } = route.useParams()
  const current = useQuery(orpc.support.current.queryOptions())
  if (current.isPending) return <Loading />
  if (current.isError) {
    return <LoadError error={current.error} onRetry={() => void current.refetch()} />
  }
  if (!current.data || current.data.id !== viewId) return <Ended />
  return <OpenView view={current.data} />
}

function Ended() {
  useTitle('Support view ended')
  return (
    <Card className="flex flex-col items-start gap-3 p-6">
      <h1 className="text-[18px] font-semibold">This support view has ended</h1>
      <p className="text-text-2">
        Support views last 60 minutes and end when you leave or sign out. Open a new one from the
        group.
      </p>
      <Link to="/" className="text-pri-ink hover:underline">
        Go to Groups
      </Link>
    </Card>
  )
}

function OpenView({ view }: { view: SupportView }) {
  const { tab = 'home' } = route.useSearch()
  const navigate = useNavigate()
  useTitle(`Support view · ${view.hotelName}`)
  const leave = useMutation({
    mutationFn: () => api.support.close({ viewId: view.id }),
    onSettled: () => navigate({ to: '/groups/$groupId', params: { groupId: view.organizationId } }),
  })

  return (
    <div className="flex flex-col gap-5">
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-am/30 bg-am-bg px-4 py-3 text-am"
      >
        <span className="flex items-center gap-2 font-medium">
          <Eye className="size-4" aria-hidden="true" />
          Support view · {view.groupName} · {view.hotelName} · read only · ends {clock(view.endsAt)}
        </span>
        <Button size="sm" onClick={() => leave.mutate()} loading={leave.isPending}>
          <LogOut className="size-4" aria-hidden="true" />
          Leave
        </Button>
      </div>
      <p className="text-text-2">Reason: {view.reason}</p>
      <nav aria-label="Support view" className="flex gap-1 overflow-x-auto border-b border-border">
        {SUPPORT_TABS.map((item) => (
          <Link
            key={item}
            to="/support/$viewId"
            params={{ viewId: view.id }}
            search={{ tab: item }}
            className={cn(
              '-mb-px flex h-11 shrink-0 items-center border-b-2 px-3 font-medium lg:h-9',
              item === tab
                ? 'border-pri text-text'
                : 'border-transparent text-text-2 hover:text-text',
            )}
            aria-current={item === tab ? 'page' : undefined}
          >
            {TAB_LABELS[item]}
          </Link>
        ))}
      </nav>
      {tab === 'home' ? <HomeTab viewId={view.id} /> : null}
      {tab === 'reservations' ? <ReservationsTab viewId={view.id} bills={false} /> : null}
      {tab === 'bills' ? <ReservationsTab viewId={view.id} bills /> : null}
      {tab === 'rooms' ? <RoomsTab viewId={view.id} /> : null}
      {tab === 'settings' ? <SettingsTab viewId={view.id} /> : null}
    </div>
  )
}

// Ended mid-look (60 minutes, signed out elsewhere): say so instead of a bare error.
function Failed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  if (isViewEnded(error)) return <Ended />
  return <LoadError error={error} onRetry={onRetry} />
}

function Figure({ label, value, detail }: { label: string; value: ReactNode; detail?: string }) {
  return (
    <Card className="flex flex-col gap-1 p-4">
      <span className="text-[12px] font-medium text-text-2">{label}</span>
      <span className="num text-[22px] leading-7 font-semibold">{value}</span>
      {detail ? <span className="text-[12px] text-text-2">{detail}</span> : null}
    </Card>
  )
}

function HomeTab({ viewId }: { viewId: string }) {
  const home = useQuery(orpc.support.home.queryOptions({ input: { viewId } }))
  if (home.isPending) return <Loading />
  if (home.isError) return <Failed error={home.error} onRetry={() => void home.refetch()} />
  const data: HomeHotel = home.data
  return (
    <div className="flex flex-col gap-4">
      <p className="text-text-2">
        Business date {day(data.hotel.businessDate)} · figures as of {clock(data.asOf)}
      </p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Figure
          label="Arrivals"
          value={data.arrivals.total}
          detail={`${data.arrivals.checkedIn} checked in · ${data.arrivals.toCome} to come`}
        />
        <Figure
          label="Departures"
          value={data.departures.total}
          detail={`${data.departures.checkedOut} checked out · ${data.departures.due} due`}
        />
        <Figure
          label="In house"
          value={data.inHouse.rooms}
          detail={`${data.inHouse.guests} guests`}
        />
        <Figure
          label="Tonight"
          value={`${data.tonight.sold} / ${data.tonight.sellable}`}
          detail={`${data.tonight.left} rooms left`}
        />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Figure label="Approvals waiting" value={data.approvals} />
        <Figure
          label="Exceptions"
          value={data.exceptions?.count ?? '—'}
          {...(data.exceptions?.date ? { detail: `on ${day(data.exceptions.date)}` } : {})}
        />
        <Figure label="Overbooked" value={data.overbooked?.length ?? '—'} />
        <Figure
          label="Last night audit"
          value={data.nightAudit?.lastClose ? day(data.nightAudit.lastClose.businessDate) : '—'}
          {...(data.nightAudit?.lastClose
            ? { detail: `closed by ${data.nightAudit.lastClose.closedByName}` }
            : {})}
        />
      </div>
    </div>
  )
}

const STATUS_TONE = {
  tentative: 'amber',
  confirmed: 'blue',
  checked_in: 'emerald',
  checked_out: 'slate',
  cancelled: 'rose',
  no_show: 'rose',
} as const

function ReservationsTab({ viewId, bills }: { viewId: string; bills: boolean }) {
  const { page = 1 } = route.useSearch()
  const navigate = useNavigate({ from: '/support/$viewId' })
  const query = useQuery(
    bills
      ? orpc.support.bills.queryOptions({ input: { viewId, page } })
      : orpc.support.reservations.queryOptions({ input: { viewId, page } }),
  )
  if (query.isPending) return <Loading />
  if (query.isError) return <Failed error={query.error} onRetry={() => void query.refetch()} />
  const data: Page<ReservationRow> = query.data
  if (data.items.length === 0) {
    return (
      <p className="text-text-2">
        {bills ? 'Nobody is in house right now.' : 'No upcoming reservations.'}
      </p>
    )
  }
  return (
    <>
      <Table label={bills ? 'Bills of guests in house' : 'Upcoming reservations'}>
        <thead>
          <tr>
            <th className={th}>Reservation</th>
            <th className={th}>Guest</th>
            <th className={th}>Stay</th>
            <th className={th}>Room type</th>
            <th className={th}>Status</th>
            <th className={`${th} text-right`}>{bills ? 'Room total' : 'Total'}</th>
            {bills ? <th className={`${th} text-right`}>Charged so far</th> : null}
            <th className={`${th} text-right`}>Paid</th>
            {bills ? <th className={`${th} text-right`}>Balance</th> : null}
          </tr>
        </thead>
        <tbody>
          {data.items.map((row) => (
            <tr key={row.id}>
              <td className={`${td} num`}>{row.number}</td>
              <td className={td}>{row.guestName}</td>
              <td className={`${td} whitespace-nowrap`}>
                {day(row.arrival)} – {day(row.departure)}
              </td>
              <td className={td}>{row.roomTypeName}</td>
              <td className={td}>
                <StatusBadge tone={STATUS_TONE[row.status]}>{sentence(row.status)}</StatusBadge>
              </td>
              <td className={`${td} num text-right`}>{naira(row.total)}</td>
              {bills ? (
                <td className={`${td} num text-right`}>
                  {'charged' in row && typeof row.charged === 'string' ? naira(row.charged) : '—'}
                </td>
              ) : null}
              <td className={`${td} num text-right`}>{naira(row.paid)}</td>
              {bills ? (
                <td className={`${td} num text-right`}>
                  {'balance' in row && typeof row.balance === 'string' ? naira(row.balance) : '—'}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </Table>
      <Pagination
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        onPage={(next) => void navigate({ search: (prev) => ({ ...prev, page: next }) })}
      />
    </>
  )
}

const HOUSEKEEPING_TONE = {
  clean: 'emerald',
  inspected: 'blue',
  dirty: 'amber',
  out_of_order: 'rose',
} as const

function RoomsTab({ viewId }: { viewId: string }) {
  const { page = 1 } = route.useSearch()
  const navigate = useNavigate({ from: '/support/$viewId' })
  const rooms = useQuery(orpc.support.rooms.queryOptions({ input: { viewId, page } }))
  if (rooms.isPending) return <Loading />
  if (rooms.isError) return <Failed error={rooms.error} onRetry={() => void rooms.refetch()} />
  const data: Page<RoomView> = rooms.data
  if (data.items.length === 0) return <p className="text-text-2">No rooms set up yet.</p>
  return (
    <>
      <Table label="Rooms">
        <thead>
          <tr>
            <th className={th}>Room</th>
            <th className={th}>Floor</th>
            <th className={th}>Type</th>
            <th className={th}>Front office</th>
            <th className={th}>Housekeeping</th>
          </tr>
        </thead>
        <tbody>
          {data.items.map((room) => (
            <tr key={room.id}>
              <td className={`${td} num font-medium`}>{room.number}</td>
              <td className={`${td} num`}>{room.floor}</td>
              <td className={td}>{room.roomTypeName}</td>
              <td className={td}>
                {room.frontOfficeStatus === 'occupied' ? 'Occupied' : 'Vacant'}
              </td>
              <td className={td}>
                <StatusBadge tone={HOUSEKEEPING_TONE[room.housekeepingStatus]}>
                  {sentence(room.housekeepingStatus)}
                </StatusBadge>
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      <Pagination
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        onPage={(next) => void navigate({ search: (prev) => ({ ...prev, page: next }) })}
      />
    </>
  )
}

function SettingsTab({ viewId }: { viewId: string }) {
  const settings = useQuery(orpc.support.settings.queryOptions({ input: { viewId } }))
  if (settings.isPending) return <Loading />
  if (settings.isError) {
    return <Failed error={settings.error} onRetry={() => void settings.refetch()} />
  }
  const data: SupportSettings = settings.data
  const rows: [string, ReactNode][] = [
    ['Hotel', data.name],
    ['Booking prefix', data.bookingPrefix ?? '—'],
    ['State', data.state ?? '—'],
    ['Time zone', data.timeZone],
    ['Business date', day(data.businessDate)],
    ['Live since', data.liveSince ? day(data.liveSince) : 'Setting up'],
    ['Check-in and check-out', `${data.checkInTime} · ${data.checkOutTime}`],
    ['Rooms', `${data.rooms} in ${data.roomTypes} room types`],
    ['SMS sender', data.smsSender],
    ['Email sender', data.emailFromAddress ?? `${data.emailSender}@… (shared domain)`],
    [
      'Modules on',
      `${data.modulesOn.length ? data.modulesOn.map(featureLabel).join(', ') : 'None'}${
        data.everythingOnHere ? ' (this server turns every module on for testing)' : ''
      }`,
    ],
  ]
  return (
    <Card className="p-0">
      <dl className="divide-y divide-border">
        {rows.map(([label, value]) => (
          <div key={label} className="grid gap-1 px-4 py-3 sm:grid-cols-[200px_1fr]">
            <dt className="text-text-2">{label}</dt>
            <dd className="m-0">{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}

function sentence(value: string): string {
  const words = value.replaceAll('_', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}
