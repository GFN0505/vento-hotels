// Every role's Home (spec: docs/specs/stage-5-role-homes-polish.md): one `home.work` read shaped by
// role-model.ts into a hero figure with its progress, what needs the person now, supporting tiles
// and one list. Lazy-loaded with its own stylesheet, so none of it is on the first page. The read is
// kept on the device (offline/saved-data.ts), so a power cut shows the last copy with its time.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { MemberRole } from '@vento/shared'
import {
  ArrowUpRight,
  Ban,
  BedDouble,
  Boxes,
  Building2,
  CalendarCheck,
  CalendarOff,
  ChefHat,
  CircleCheck,
  ClipboardCheck,
  ClipboardList,
  DoorOpen,
  HandCoins,
  Landmark,
  LogIn,
  LogOut,
  type LucideIcon,
  MailPlus,
  MonitorSmartphone,
  MoonStar,
  Receipt,
  RotateCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  ToggleLeft,
  Truck,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { StatTile } from '@/components/ui/stat-tile'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import type { HeroPart } from './model-kit'
import {
  type Hero,
  type Need,
  partsFor,
  type RoleIcon,
  type RoleView,
  type Row,
  roleView,
  workBasis,
} from './role-model'
import './role-home.css'

const ICONS: Record<RoleIcon, LucideIcon> = {
  arrivals: LogIn,
  ready: ClipboardCheck,
  balance: HandCoins,
  bills: Receipt,
  covers: Users,
  tickets: ChefHat,
  unavailable: Ban,
  voids: Ban,
  requisitions: ClipboardList,
  deliveries: Truck,
  reorder: Boxes,
  counts: ClipboardCheck,
  shift: Wallet,
  payments: HandCoins,
  audit: MoonStar,
  unmatched: Landmark,
  shifts: Scale,
  approvals: ShieldCheck,
  staff: UserCheck,
  leave: CalendarOff,
  payroll: CalendarCheck,
  bookings: CalendarCheck,
  inHouse: BedDouble,
  roomsLeft: DoorOpen,
  invites: MailPlus,
  devices: MonitorSmartphone,
  hotels: Building2,
  modules: ToggleLeft,
  departures: LogOut,
  exceptions: ShieldAlert,
}

// Floor roles work from a shared phone: one column, big targets, no charts.
const FLOOR: readonly MemberRole[] = ['waiter']

type Props = {
  role: MemberRole
  // Null: All hotels, added up.
  propertyId: string | null
  // The heading over the Home; left out when the day figures above already carry one.
  heading?: string | undefined
}

export function RoleHome({ role, propertyId, heading }: Props) {
  const parts = partsFor(role, propertyId === null)
  const query = useQuery({
    ...orpc.home.work.queryOptions({ input: { propertyId, parts: parts ?? ['desk'] } }),
    enabled: parts !== null,
  })
  if (!parts) return null
  const work = query.data
  const shaped = work ? roleView(role, work, new Date(), propertyId === null) : null
  const floor = FLOOR.includes(role)
  const basis = work ? workBasis(work) : null
  const headingId = `role-home-${role}`
  return (
    <section
      className={cn('rh', floor && 'is-floor')}
      aria-labelledby={heading ? headingId : undefined}
      aria-label={heading ? undefined : 'Your work today'}
      aria-busy={work ? undefined : true}
    >
      {heading ? (
        <div className="rh-head">
          <h2 id={headingId} className="rh-title">
            {heading}
          </h2>
          {basis && !shaped?.hero ? <p className="rh-basis">{basis}</p> : null}
        </div>
      ) : null}
      {query.isError && !work ? (
        <div role="alert" className="rh-card rh-failed">
          <p>We couldn't load your figures.</p>
          <Button variant="default" size="lg" onClick={() => void query.refetch()}>
            <RotateCw className="size-4" aria-hidden="true" />
            Try again
          </Button>
        </div>
      ) : shaped ? (
        <Shaped view={shaped} basis={basis ?? ''} floor={floor} />
      ) : (
        <div className="rh-top">
          <div className="rh-skeleton" aria-hidden="true" />
          <div className="rh-skeleton" aria-hidden="true" />
        </div>
      )}
    </section>
  )
}

function Tiles({ tiles }: { tiles: RoleView['tiles'] }) {
  if (tiles.length === 0) return null
  return (
    <div className="rh-tiles">
      {tiles.map((tile, index) => (
        <StatTile
          key={tile.key}
          icon={ICONS[tile.icon]}
          label={tile.label}
          value={tile.value}
          context={tile.context}
          tone={tile.tone}
          to={tile.to}
          search={tile.search}
          via="/"
          className={cn(index === tiles.length - 1 && tiles.length % 2 === 1 && 'is-wide')}
        />
      ))}
    </div>
  )
}

// Hero, then what needs the person now beside at most four tiles, then one list. Floor roles: hero,
// their list, then the figures in one row.
function Shaped({ view, basis, floor }: { view: RoleView; basis: string; floor: boolean }) {
  const list = view.list ? <ListCard heading={view.list.heading} rows={view.list.rows} /> : null
  if (floor) {
    return (
      <>
        {view.hero ? <HeroCard hero={view.hero} basis={basis} /> : null}
        {list}
        <PairRow tiles={view.tiles} />
        <NeedsYou needs={view.needs} />
      </>
    )
  }
  // The hero across the top (design: GMHome's first row), then what needs the person beside the
  // tiles; on a phone, Needs you now sits right under the hero.
  if (view.hero) {
    return (
      <>
        <HeroCard hero={view.hero} basis={basis} />
        <div className={cn('rh-split', view.tiles.length === 0 && 'is-single')}>
          <NeedsYou needs={view.needs} />
          <Tiles tiles={view.tiles} />
        </div>
        {list}
      </>
    )
  }
  return (
    <>
      {view.tiles.length > 0 ? (
        <div className="rh-top is-plain">
          <Tiles tiles={view.tiles} />
          <NeedsYou needs={view.needs} />
        </div>
      ) : (
        <NeedsYou needs={view.needs} />
      )}
      {list}
    </>
  )
}

// A floor role's supporting figures side by side in one card, each half its own link.
function PairRow({ tiles }: { tiles: RoleView['tiles'] }) {
  if (tiles.length === 0) return null
  return (
    <div className="rh-card rh-pair">
      {tiles.map((tile) => {
        const Icon = ICONS[tile.icon]
        return (
          <Link key={tile.key} to={tile.to} search={tile.search ?? {}} className="rh-pair-item">
            <span className="rh-pair-label">
              <Icon className="size-4" aria-hidden="true" strokeWidth={1.9} />
              {tile.label}
            </span>
            <span className="rh-pair-value num">{tile.value}</span>
            <span className="rh-pair-context">{tile.context}</span>
          </Link>
        )
      })}
    </div>
  )
}

function Bar({ progress }: { progress: NonNullable<Hero['progress']> }) {
  const percent = progress.of > 0 ? Math.round((progress.done / progress.of) * 100) : 0
  return (
    <span
      className="rh-bar"
      role="progressbar"
      aria-label={progress.label}
      aria-valuemin={0}
      aria-valuemax={progress.of}
      aria-valuenow={progress.done}
    >
      <span style={{ width: `${percent}%` }} />
    </span>
  )
}

function HeroPartLink({ part }: { part: HeroPart }) {
  return (
    <Link to={part.to} search={part.search ?? {}} className="rh-part">
      <span className="rh-label">{part.label}</span>
      <span className="rh-value">{part.value}</span>
      <span className="rh-context">{part.context}</span>
      {part.progress ? <Bar progress={part.progress} /> : null}
    </Link>
  )
}

function HeroCard({ hero, basis }: { hero: Hero; basis: string }) {
  const Icon = ICONS[hero.icon]
  const tone = hero.tone === 'amber' || hero.tone === 'emerald' ? hero.tone : null
  if (hero.parts) {
    return (
      <div className="rh-card rh-hero is-parts">
        <div className="rh-parts">
          {hero.parts.map((part) => (
            <HeroPartLink key={part.key} part={part} />
          ))}
        </div>
        <span className="rh-hero-basis">{basis}</span>
      </div>
    )
  }
  const body = (
    <>
      <span className="rh-hero-top">
        <span className={cn('rh-icon', `is-${hero.tone}`)}>
          <Icon aria-hidden="true" strokeWidth={1.9} />
        </span>
        <span className="rh-label">{hero.label}</span>
        {hero.action ? null : <ArrowUpRight className="rh-arrow size-4" aria-hidden="true" />}
      </span>
      <span className="rh-value">{hero.value}</span>
      <span className="rh-context">{hero.context}</span>
      {hero.progress ? <Bar progress={hero.progress} /> : null}
    </>
  )
  // With a button, the card isn't a link itself (no link inside a link).
  if (hero.action) {
    return (
      <div className={cn('rh-card rh-hero', tone && `is-${tone}`)}>
        {body}
        <Link
          to={hero.action.to}
          className={cn(buttonVariants({ variant: 'primary', size: 'xl' }), 'rh-hero-action')}
        >
          {hero.action.label}
        </Link>
        <span className="rh-hero-basis">{basis}</span>
      </div>
    )
  }
  return (
    <Link
      to={hero.to}
      search={hero.search ?? {}}
      className={cn('rh-card rh-hero', tone && `is-${tone}`)}
    >
      {body}
      <span className="rh-hero-basis">{basis}</span>
    </Link>
  )
}

function NeedsYou({ needs }: { needs: Need[] }) {
  const amber = needs.some((need) => need.tone === 'amber')
  return (
    <section className="rh-card" aria-labelledby="needs-you-heading">
      <header className="rh-needs-head">
        <h3 id="needs-you-heading">Needs you now</h3>
        {needs.length > 0 ? (
          <span className={cn('rh-badge num', amber && 'is-amber')}>{needs.length}</span>
        ) : null}
      </header>
      {needs.length === 0 ? (
        <div className="rh-clear">
          <span className="rh-clear-icon">
            <CircleCheck className="size-5" aria-hidden="true" strokeWidth={1.9} />
          </span>
          <span className="rh-need-text">
            <span className="rh-need-title">Nothing needs you right now</span>
          </span>
        </div>
      ) : (
        <ul className="rh-list">
          {needs.map((need) => (
            <li key={need.key}>
              <Link to={need.to} search={need.search ?? {}} className="rh-need">
                <span className={cn('rh-dot', need.tone === 'amber' && 'is-amber')} />
                <span className="rh-need-text">
                  <span className="rh-need-title">{need.title}</span>
                  <span className="rh-need-detail">{need.detail}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function ListCard({ heading, rows }: { heading: string; rows: Row[] }) {
  return (
    <section className="rh-card" aria-labelledby="role-list-heading">
      <h3 id="role-list-heading" className="rh-rows-head">
        {heading}
      </h3>
      <ul className="rh-list">
        {rows.map((row) => (
          <li key={row.key}>
            <Link to={row.to} search={row.search ?? {}} className="rh-row">
              <span className="rh-row-text">
                <span className="rh-row-label">{row.label}</span>
                <span className="rh-row-detail">{row.detail}</span>
              </span>
              <span className={cn('rh-row-value', row.tone && `is-${row.tone}`)}>{row.value}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
