// Home, shaped by the hotel chosen in the top bar and the person's role.
// - All hotels (people who see the whole group; design: ExecHome): the group's key figures, every
//   hotel as a row that opens that hotel's Home, and what needs attention across the group.
// - One hotel (design: GMHome): that role's figures and first actions, the hotel itself, and what
//   needs attention there.
// Front desk and the people who run a hotel see real figures from one summary endpoint per role, and
// the owner's group view the group's figures and the exceptions strip (spec: docs/specs/stage-1-home-figures.md).
// Housekeeping, the room attendant and maintenance see theirs from their own screens' reads, lazy-loaded
// (spec: docs/specs/stage-2-housekeeping-homes.md). Other roles' figures come with their modules, so
// their tiles say which module brings them.
import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { RESERVATION_READERS, TAPE_CHART_READERS } from '@vento/shared'
import { Building2, Layers } from 'lucide-react'
import { lazy, type ReactNode, Suspense } from 'react'
import { attentionItems, NeedsAttention } from '@/components/home/attention'
import { ExceptionsStrip } from '@/components/home/exceptions-strip'
import { FigureTile } from '@/components/home/figure-tile'
import { useFloorAttention } from '@/components/home/floor-attention'
import { HotelCard, HotelsBoard } from '@/components/home/hotels'
import { DeskFigures, GroupFigures, HotelFigures } from '@/components/home/live-figures'
import { QuickActions } from '@/components/home/quick-actions'
import { type Figure, groupFigures, type RoleFocus, roleFocus } from '@/components/home/role-focus'
import { SetupChecklist } from '@/components/home/setup-checklist'
import { WelcomeBanner } from '@/components/home/welcome-banner'
import { Workspace } from '@/components/home/workspace'
import { useProperty } from '@/components/shell/property-context'
import { EmptyState } from '@/components/ui/empty-state'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { visibleGroups } from '@/lib/navigation'
import { usePageTitle } from '@/lib/title'

const SupervisorHome = lazy(() =>
  import('@/components/home/supervisor-home').then((m) => ({ default: m.SupervisorHome })),
)
const AttendantHome = lazy(() =>
  import('@/components/home/attendant-home').then((m) => ({ default: m.AttendantHome })),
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

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// Roles that run a hotel see its setup facts; everyone else just which hotel and its business date.
const RUNS_HOTEL = new Set(['owner', 'group_admin', 'general_manager', 'front_desk', 'finance'])
// The owner's group view: real group figures, then yesterday's exceptions (design: ExecHome).
const EXCEPTIONS_STRIP = new Set(['owner', 'group_admin'])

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
  const readsDay = me.has('front_desk') && RESERVATION_READERS.some((p) => me.can(p))
  // Brick 13: each floor role's Home needs what its screen needs (the server checks it again).
  const housekeeping = me.has('housekeeping')
  const readsDiscrepancies =
    housekeeping &&
    me.has('front_desk') &&
    (me.can('leakage.view') || me.can('room_discrepancy.resolve'))
  const showStrip =
    !!role && EXCEPTIONS_STRIP.has(role) && me.has('front_desk') && me.can('leakage.view')
  const groupView = allHotels
  const viewName = groupView ? 'All hotels' : current?.name
  usePageTitle(viewName ? `Home · ${viewName}` : 'Home')
  const inView = groupView ? properties : current ? [current] : []
  const focus = role ? roleFocus(role) : undefined
  const live = groupView
    ? null
    : liveOf(focus?.live, {
        readsDay,
        housekeeping,
        canRead: (permission) => me.can(permission),
      })
  const floorAttention = useFloorAttention(live, current?.id, readsDiscrepancies)
  const attention = [
    ...floorAttention,
    ...attentionItems({
      hotels: inView,
      summary: summary.data,
      managesTeam,
      group: groupView,
    }),
  ]

  const date = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Africa/Lagos',
  }).format(new Date())
  const title = `${greeting()}${firstName ? `, ${firstName}` : ''}`
  const workspace = <Workspace groups={role ? visibleGroups(role, me.has, me.can) : []} />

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
          You're not on a hotel yet. An owner can give you access from Settings.
        </EmptyState>
        {workspace}
      </div>
    )
  }

  if (groupView) {
    return (
      <div className="flex flex-col gap-6">
        <WelcomeBanner
          date={date}
          title={title}
          subtitle={[group, plural(properties.length, 'hotel')].filter(Boolean).join(' · ')}
        />
        {showStrip ? (
          <>
            <GroupFigures heading="Across the group" />
            <ExceptionsStrip />
          </>
        ) : (
          <Figures heading="Across the group" figures={role ? groupFigures(role) : []} />
        )}
        <Columns
          // The hotels come first on phones: picking one is the group view's main job.
          mainFirst
          main={
            <HotelsBoard
              hotels={properties}
              summary={summary.data}
              onOpen={openHotel}
              canManage={me.can('setup.manage')}
            />
          }
          side={
            <>
              <SetupChecklist />
              <NeedsAttention items={attention} loading={summary.isPending} />
            </>
          }
        />
        {workspace}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <WelcomeBanner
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
      {focus && current ? (
        live === 'desk' ? (
          <DeskFigures heading={focus.today(current.name)} propertyId={current.id} />
        ) : live === 'hotel' ? (
          <HotelFigures heading={focus.today(current.name)} propertyId={current.id} />
        ) : live ? (
          <Suspense fallback={<FiguresLoading heading={focus.today(current.name)} />}>
            {live === 'housekeeping' ? (
              <SupervisorHome
                heading={focus.today(current.name)}
                propertyId={current.id}
                readsDiscrepancies={readsDiscrepancies}
              />
            ) : live === 'attendant' ? (
              <AttendantHome heading={focus.today(current.name)} propertyId={current.id} />
            ) : (
              <MaintenanceHome
                heading={focus.today(current.name)}
                propertyId={current.id}
                readsPower={
                  housekeeping && (me.can('power_log.view') || me.can('power_log.manage'))
                }
              />
            )}
          </Suspense>
        ) : (
          <Figures heading={focus.today(current.name)} figures={focus.figures} />
        )
      ) : null}
      <Columns
        main={
          current ? (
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
          )
        }
        side={
          <>
            <SetupChecklist />
            <NeedsAttention items={attention} loading={summary.isPending || !current} />
          </>
        }
      />
      {workspace}
    </div>
  )
}

// Which real figures this person gets: the role's, when they can read what its screen reads.
function liveOf(
  live: RoleFocus['live'],
  can: {
    readsDay: boolean
    housekeeping: boolean
    canRead: (permission: Parameters<ReturnType<typeof useMe>['can']>[0]) => boolean
  },
): RoleFocus['live'] | null {
  if (live === 'desk' || live === 'hotel') return can.readsDay ? live : null
  if (!can.housekeeping) return null
  if (live === 'housekeeping') {
    return TAPE_CHART_READERS.some((permission) => can.canRead(permission)) ? live : null
  }
  if (live === 'attendant') return can.canRead('housekeeping.clean') ? live : null
  if (live === 'maintenance') return can.canRead('work_order.manage') ? live : null
  return null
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

function Figures({ heading, figures }: { heading: string; figures: Figure[] }) {
  if (figures.length === 0) return null
  return (
    <section aria-labelledby="figures-heading" className="flex flex-col gap-4">
      <h2 id="figures-heading" className="text-lg font-semibold tracking-[-0.01em]">
        {heading}
      </h2>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {figures.map((figure, index) => (
          <FigureTile key={figure.label} figure={figure} index={index} />
        ))}
      </div>
    </section>
  )
}

// The main card beside what needs doing; on phones, what needs doing comes first unless the main
// card is the page's main job.
function Columns({
  main,
  side,
  mainFirst,
}: {
  main: ReactNode
  side: ReactNode
  mainFirst?: boolean
}) {
  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
      {main}
      <div className={cn('flex flex-col gap-6', !mainFirst && 'max-xl:order-first')}>{side}</div>
    </div>
  )
}
