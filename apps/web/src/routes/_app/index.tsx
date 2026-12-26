// Home, shaped by the hotel chosen in the top bar and the person's role.
// - All hotels (design: ExecHome): the owner sees the group's figures, what needs her, each hotel's
//   day (a click opens it) and yesterday's exceptions; finance, HR and the other group roles their
//   work added up; anyone else picks a hotel.
// - One hotel (design: GMHome): the role's Home from home.work (a hero, Needs you now, at most four
//   tiles, one list), lazy-loaded with its own stylesheet (spec: docs/specs/stage-5-role-homes-polish.md),
//   then the hotel itself. Housekeeping, the room attendant and maintenance see theirs from their own
//   screens' reads (spec: docs/specs/stage-2-housekeeping-homes.md), with what needs attention there.

import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { calendarDateIn } from '@vento/shared'
import { Building2, Layers } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { attentionItems, NeedsAttention } from '@/components/home/attention'
import { ExceptionsStrip } from '@/components/home/exceptions-strip'
import { useFloorAttention } from '@/components/home/floor-attention'
import { liveOf, readsDiscrepancies, readsPowerLog } from '@/components/home/floor-gates'
import { HotelCard, HotelsBoard } from '@/components/home/hotels'
import { GroupFigures } from '@/components/home/live-figures'
import { QuickActions } from '@/components/home/quick-actions'
import { roleFocus } from '@/components/home/role-focus'
import { SetupChecklist } from '@/components/home/setup-checklist'
import { WelcomeBanner } from '@/components/home/welcome-banner'
import { NoHotelNote } from '@/components/shell/page-link'
import { useProperty } from '@/components/shell/property-context'
import { EmptyState } from '@/components/ui/empty-state'
import { orpc } from '@/lib/api'
import { useMe } from '@/lib/me'
import { usePageTitle } from '@/lib/title'

const SupervisorHome = lazy(() =>
  import('@/components/home/supervisor-home').then((m) => ({ default: m.SupervisorHome })),
)
const AttendantHome = lazy(() =>
  import('@/components/home/attendant-home').then((m) => ({ default: m.AttendantHome })),
)
const RoleHome = lazy(() =>
  import('@/components/role-home/role-home').then((m) => ({ default: m.RoleHome })),
)
const GroupDays = lazy(() =>
  import('@/components/role-home/group-days').then((m) => ({ default: m.GroupDays })),
)
// Stage 6 brick 1c: the owner's and GM's Ask Vento box, with its own stylesheet.
const AskBox = lazy(() =>
  import('@/components/ask-vento/ask-box').then((m) => ({ default: m.AskBox })),
)
const MaintenanceHome = lazy(() =>
  import('@/components/home/maintenance-home').then((m) => ({ default: m.MaintenanceHome })),
)

export const Route = createFileRoute('/_app/')({
  // The tab title as soon as navigation starts (components/shell/route-title.ts).
  staticData: { title: 'Home' },
  component: Home,
})

// "Good morning" by the time in Lagos, where the group works.
function greeting(): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', {
      hour: 'numeric',
      hour12: false,
      timeZone: 'Africa/Lagos',
    }).format(new Date()),
  )
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
}

// "23 Dec" from a stay or business date (a calendar day, so no time zone shift).
const dayMonth = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(iso),
  )

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// Roles that run a hotel see its setup facts; everyone else just which hotel and its business date.
const RUNS_HOTEL = new Set(['owner', 'group_admin', 'general_manager', 'front_desk', 'finance'])
// The owner's group view: real group figures, then yesterday's exceptions (design: ExecHome).
const EXCEPTIONS_STRIP = new Set(['owner', 'group_admin', 'viewer'])
// Roles whose Home has its own All hotels view (role-home/role-model.ts GROUP_PARTS).
const GROUP_HOME = new Set([
  'finance',
  'hr',
  'revenue_manager',
  'sales',
  'storekeeper',
  'fnb_manager',
])
// Floor roles work from a phone: a compact banner and no hotel card.
const FLOOR = new Set(['waiter', 'room_attendant', 'maintenance'])
// Who sees the Ask Vento box (spec: stage-6-ask-vento.md, "Home box").
const ASKS_VENTO = new Set(['owner', 'general_manager'])
// Roles with a Home of their own screens' reads (and the old attention card beside it).
const OWN_SCREENS = new Set(['housekeeping', 'attendant', 'maintenance'])

function Home() {
  const me = useMe()
  // From the sign-in check, so the greeting works offline too.
  const { user } = Route.useRouteContext()
  const hotelsQuery = useQuery(orpc.properties.list.queryOptions({ input: { pageSize: 100 } }))
  const summary = useQuery(orpc.organization.home.queryOptions())
  const { properties, current, allHotels, canSeeAll, select, selectAll } = useProperty()
  const role = me.role
  const firstName = user.name.split(' ')[0]
  const group = me.data?.organization.name ?? ''
  // Team and device prompts are for people who run the setup (and not while previewing a role).
  const managesTeam = me.can('setup.manage') && summary.data?.members != null
  // Real figures need the front desk module and reservation read; the server checks it again.
  // Brick 13: each floor role's Home needs what its screen needs (the server checks it again).
  const discrepancies = readsDiscrepancies(me)
  const showStrip =
    !!role && EXCEPTIONS_STRIP.has(role) && me.has('front_desk') && me.can('leakage.view')
  const groupView = allHotels
  const asksVento =
    !!role && ASKS_VENTO.has(role) && me.has('ask_vento') && me.can('analytics.view')
  const askBox = asksVento ? (
    <Suspense fallback={null}>
      <AskBox />
    </Suspense>
  ) : null
  const viewName = groupView ? 'All hotels' : current?.name
  usePageTitle(viewName ? `Home · ${viewName}` : 'Home')
  const inView = groupView ? properties : current ? [current] : []
  const focus = role ? roleFocus(role) : undefined
  const live = groupView ? null : liveOf(focus?.live, me)
  // Housekeeping, the attendant and maintenance keep their own Homes and attention card; everyone
  // else's Needs you now comes from home.work.
  const ownScreens = live !== null && live !== undefined && OWN_SCREENS.has(live)
  const floor = !!role && FLOOR.has(role)
  const floorAttention = useFloorAttention(ownScreens ? live : null, current?.id, discrepancies)
  const attention = [
    ...floorAttention,
    ...attentionItems({
      hotels: inView,
      summary: summary.data,
      managesTeam,
      group: groupView,
    }),
  ]

  const today = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Africa/Lagos',
  }).format(new Date())
  // Before night audit runs the hotel is still on yesterday, so the banner shows both dates.
  const behind = current && !groupView && current.businessDate !== calendarDateIn(current.timeZone)
  const date = behind ? `${today} · Business date ${dayMonth(current.businessDate)}` : today
  const title = `${greeting()}${firstName ? `, ${firstName}` : ''}`

  // The shell moves focus to the greeting and says what's shown when the view changes
  // (components/shell/hotel-change.tsx).
  const openHotel = (id: string) => select(id, { moveFocus: true })
  const openGroup = () => selectAll({ moveFocus: true })

  if (hotelsQuery.isError) {
    return (
      <div className="flex flex-col gap-6">
        <WelcomeBanner date={date} title={title} subtitle={group} />
        <p role="alert" className="rounded-lg border border-border bg-surface p-5 text-ro">
          We couldn't load your hotels. Check your connection and refresh.
        </p>
      </div>
    )
  }

  if (!hotelsQuery.isPending && !current) {
    return (
      <div className="flex flex-col gap-6">
        <WelcomeBanner date={date} title={title} subtitle={group} />
        <EmptyState icon={Building2} tone="brand">
          <NoHotelNote />
        </EmptyState>
      </div>
    )
  }

  if (groupView) {
    const groupHome = !!role && GROUP_HOME.has(role)
    return (
      <div className="flex flex-col gap-6">
        <WelcomeBanner
          date={date}
          title={title}
          subtitle={[group, plural(properties.length, 'hotel')].filter(Boolean).join(' · ')}
        />
        <SetupChecklist />
        {askBox}
        {showStrip && role ? (
          <>
            <GroupFigures heading="Across the group" />
            <Suspense fallback={<FiguresLoading heading="Each hotel today" />}>
              <RoleHome
                role={role}
                propertyId={null}
                heading={role === 'group_admin' ? 'Setup health' : undefined}
              />
              <GroupDays onOpen={openHotel} />
            </Suspense>
            <ExceptionsStrip />
          </>
        ) : groupHome && role ? (
          <Suspense fallback={<FiguresLoading heading="Across your hotels" />}>
            <RoleHome role={role} propertyId={null} heading="Across your hotels" />
          </Suspense>
        ) : (
          // No group Home for this role: pick a hotel.
          <HotelsBoard
            hotels={properties}
            summary={summary.data}
            onOpen={openHotel}
            canManage={me.can('setup.manage')}
          />
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <WelcomeBanner
        compact={floor}
        date={date}
        title={title}
        subtitle={[focus?.job, current?.name].filter(Boolean).join(' · ')}
        aside={
          role && focus ? (
            <QuickActions actions={focus.actions} role={role}>
              {canSeeAll ? (
                <button
                  type="button"
                  onClick={openGroup}
                  className="inline-flex h-11 items-center gap-2 rounded-md border border-white/20 bg-white/10 px-4 text-sm font-medium text-white backdrop-blur-sm transition hover:bg-white/20 lg:h-10"
                >
                  <Layers className="size-4" aria-hidden="true" strokeWidth={1.9} />
                  All hotels
                </button>
              ) : null}
            </QuickActions>
          ) : undefined
        }
      />
      <SetupChecklist />
      {askBox}
      {focus && current && role ? (
        <Suspense fallback={<FiguresLoading heading={focus.today(current.name)} />}>
          {live === 'housekeeping' ? (
            <SupervisorHome
              heading={focus.today(current.name)}
              propertyId={current.id}
              readsDiscrepancies={discrepancies}
            />
          ) : live === 'attendant' ? (
            <AttendantHome heading={focus.today(current.name)} propertyId={current.id} />
          ) : live === 'maintenance' ? (
            <MaintenanceHome
              heading={focus.today(current.name)}
              propertyId={current.id}
              readsPower={readsPowerLog(me)}
            />
          ) : (
            <RoleHome role={role} propertyId={current.id} heading={focus.today(current.name)} />
          )}
        </Suspense>
      ) : null}
      {ownScreens ? (
        <NeedsAttention items={attention} loading={summary.isPending || !current} />
      ) : null}
      {floor ? null : current ? (
        <HotelCard
          hotel={current}
          summary={summary.data}
          managesTeam={managesTeam}
          canSetUpRooms={me.can('rooms.setup')}
          compact={!role || !RUNS_HOTEL.has(role)}
        />
      ) : (
        <div
          role="status"
          aria-label="Loading your hotel"
          className="h-64 animate-pulse rounded-lg bg-surface-2"
        />
      )}
    </div>
  )
}

// The figures' place while a role's Home loads (the tiles' own pulse follows).
function FiguresLoading({ heading }: { heading: string }) {
  return (
    <section aria-busy="true" className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold tracking-[-0.01em]">{heading}</h2>
      <div className="h-[120px] animate-pulse rounded-lg border border-border bg-surface-2 sm:h-[140px]" />
    </section>
  )
}
