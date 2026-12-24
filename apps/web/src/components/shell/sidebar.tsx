// Navy sidebar from the designs (Shell components · Sidebar): Home, the modules grouped as Front
// office, Revenue, Operations and Back office, and Settings at the foot. Each person sees the
// modules switched on for their group (decision 0021) that their role uses (lib/navigation.ts).
import { useQuery } from '@tanstack/react-query'
import { createLink, useRouterState } from '@tanstack/react-router'
import { Settings } from 'lucide-react'
import {
  type AnchorHTMLAttributes,
  type ComponentType,
  type Ref,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { Logo } from '@/components/logo'
import { useOptionalProperty } from '@/components/shell/property-context'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { HOME_ENTRY, type NavGroup } from '@/lib/navigation'
import { activeModule } from '@/lib/via'

type SidebarProps = {
  groupName: string
  groups: NavGroup[]
  // Settings shows only for people who can use it; the API checks anyway.
  showSettings: boolean
  onNavigate?: () => void
}

const itemClass = cn(
  'flex h-11 flex-none items-center gap-3 rounded-sm px-3 text-[14px] font-medium text-side-text lg:h-10 [@media(max-height:820px)]:lg:h-8',
  'hover:bg-side-2 hover:text-white',
  'data-[status=active]:bg-brand/22 data-[status=active]:text-white',
)

// The router marks a link active by its address alone; the menu decides for itself, since a page
// opened from another menu keeps that menu highlighted (lib/via.ts).
function MenuAnchor({
  current,
  ref,
  'data-status': _status,
  'aria-current': _current,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & {
  current?: boolean
  ref?: Ref<HTMLAnchorElement>
  'data-status'?: string
}) {
  return (
    <a
      ref={ref}
      {...props}
      data-status={current ? 'active' : undefined}
      aria-current={current ? 'page' : undefined}
    />
  )
}
const MenuLink = createLink(MenuAnchor)

function Item({
  to,
  label,
  icon: Icon,
  current,
  badge,
  onNavigate,
}: {
  to: string
  label: string
  icon: ComponentType<{ className?: string }>
  current: boolean
  // Unread guest chats beside Guest inbox; nothing at zero.
  badge?: number | undefined
  onNavigate: (() => void) | undefined
}) {
  return (
    <MenuLink to={to} onClick={onNavigate} current={current} className={itemClass}>
      <Icon className="size-[18px] flex-none" aria-hidden="true" />
      <span className="truncate">{label}</span>
      {badge ? (
        <span className="num ml-auto rounded-full bg-pri px-1.5 text-xs leading-5 font-semibold text-white">
          {badge > 99 ? '99+' : badge}
          <span className="sr-only"> unread</span>
        </span>
      ) : null}
    </MenuLink>
  )
}

// Unread guest chats at the selected hotel (or every hotel), every 15 seconds while the app is open
// (INBOX_RULES.pollMs, written out so the shell loads without @vento/shared).
function useInboxUnread(shown: boolean): number | undefined {
  const scope = useOptionalProperty()?.scope
  const propertyId = scope?.kind === 'hotel' ? scope.hotel.id : undefined
  const unread = useQuery({
    ...orpc.inbox.unread.queryOptions({ input: propertyId ? { propertyId } : {} }),
    enabled: shown && scope !== undefined,
    refetchInterval: 15_000,
  })
  return unread.data?.unread
}

export function Sidebar({ groupName, groups, showSettings, onNavigate }: SidebarProps) {
  const unread = useInboxUnread(groups.some((g) => g.entries.some((e) => e.to === '/inbox')))
  const paths = [
    ...groups.flatMap((g) => g.entries.map((e) => e.to)),
    ...(showSettings ? ['/settings'] : []),
  ]
  const active = useRouterState({
    select: (state) => activeModule(state.location.pathname, state.location.state.via, paths),
  })
  // The fade at the bottom shows only while there's more menu to scroll to.
  const scroller = useRef<HTMLDivElement>(null)
  const [moreBelow, setMoreBelow] = useState(false)
  const update = useCallback(() => {
    const el = scroller.current
    if (el) setMoreBelow(el.scrollTop + el.clientHeight < el.scrollHeight - 4)
  }, [])
  useEffect(() => {
    update()
    const el = scroller.current
    if (!el) return
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [update])
  // The current menu is always in sight, above the fade: on a short window an item near the bottom
  // (Finance at 1348×896) was scrolled out of view or under the fade and looked disabled.
  useEffect(() => {
    const el = scroller.current
    const item = el?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!el || !item || active === undefined) return
    const fade = 32
    const top = item.offsetTop - el.offsetTop
    const bottom = top + item.offsetHeight
    if (bottom > el.scrollTop + el.clientHeight - fade)
      el.scrollTop = bottom - el.clientHeight + fade
    else if (top < el.scrollTop) el.scrollTop = top
    update()
  }, [active, update])
  return (
    <nav
      aria-label="Main"
      className="flex h-full w-[280px] flex-none flex-col bg-side px-3 py-4 text-side-text lg:w-[248px] xl:w-[280px]"
    >
      <div className="flex flex-col gap-1 px-2 pt-1 pb-4">
        <Logo size={28} wordmark product className="text-[16px] text-white" />
        <span className="truncate pl-[38px] text-sm font-medium text-side-mute" title={groupName}>
          {groupName}
        </span>
      </div>
      {/* A soft fade at the bottom says there's more to scroll on short screens. */}
      <div className="relative flex min-h-0 grow flex-col">
        <div
          ref={scroller}
          onScroll={update}
          className="flex min-h-0 grow flex-col gap-0.5 overflow-y-auto pb-2"
        >
          <Item {...HOME_ENTRY} current={active === '/'} onNavigate={onNavigate} />
          {groups.map((group) => (
            <div key={group.label ?? 'main'} className="flex flex-col gap-0.5">
              {group.label ? (
                <div className="px-3 pt-4 pb-1.5 text-xs font-semibold tracking-[0.05em] text-side-mute uppercase [@media(max-height:820px)]:pt-2.5 [@media(max-height:820px)]:pb-1">
                  {group.label}
                </div>
              ) : null}
              {group.entries.map((entry) => (
                <Item
                  key={entry.to}
                  {...entry}
                  current={active === entry.to}
                  badge={entry.to === '/inbox' ? unread : undefined}
                  onNavigate={onNavigate}
                />
              ))}
            </div>
          ))}
        </div>
        {moreBelow ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-linear-to-t from-side to-transparent"
          />
        ) : null}
      </div>
      {showSettings ? (
        <div className="mt-2 border-t border-side-2 pt-2">
          <Item
            to="/settings"
            label="Settings"
            icon={Settings}
            current={active === '/settings'}
            onNavigate={onNavigate}
          />
        </div>
      ) : null}
    </nav>
  )
}
