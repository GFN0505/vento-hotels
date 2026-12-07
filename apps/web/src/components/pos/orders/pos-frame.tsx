// The POS's own bar (design #11 POSTables, POSSwitch): the outlet with Switch outlet, Online or
// Offline with the sync count, the time, and the person: Switch lists the people on this tablet's
// lock screen and Lock tablet. On a personal sign-in it offers the way back to Home instead. Offline,
// the POS banner says changes sync when the connection is back.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { roleLabel } from '@vento/shared'
import { Home, Lock, UtensilsCrossed, WifiOff } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { SyncChip } from '@/components/shell/sync-chip'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { lockDevice } from '@/lib/device-session'
import { useMe } from '@/lib/me'
import { initials } from '@/lib/team'
import { useOnline } from '@/offline/connection'
import { useOutbox } from '@/offline/outbox'
import type { MenuOutlet } from './order-model'

type Props = {
  outlets: readonly MenuOutlet[]
  outletId: string
  outletName: string
  onSwitch: (outletId: string) => void
  inCheck: boolean
  userName: string
  children: ReactNode
}

export function PosFrame({ outlets, outletId, outletName, onSwitch, userName, children }: Props) {
  const switchId = useId()
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b border-border bg-surface px-3 py-2 sm:px-4">
        <div className="relative flex h-12 min-w-0 items-center gap-2 rounded-md border border-border-strong bg-surface px-3 focus-within:ring-2 focus-within:ring-ring">
          <UtensilsCrossed className="size-4 flex-none text-text-3" aria-hidden="true" />
          <span className="truncate font-semibold">{outletName}</span>
          {outlets.length > 1 ? (
            <>
              <label htmlFor={switchId} className="sr-only">
                Switch outlet
              </label>
              <select
                id={switchId}
                value={outletId}
                onChange={(event) => onSwitch(event.target.value)}
                className="absolute inset-0 cursor-pointer opacity-0"
              >
                {outlets.map((outlet) => (
                  <option key={outlet.id} value={outlet.id}>
                    {outlet.name}
                  </option>
                ))}
              </select>
            </>
          ) : null}
        </div>
        <div className="grow" />
        <SyncChip />
        <Clock />
        <Person userName={userName} />
      </header>
      <PosOfflineBanner />
      <div className="flex min-h-0 grow flex-col">{children}</div>
    </div>
  )
}

function PosOfflineBanner() {
  const online = useOnline()
  const memberId = useMe().data?.member.id
  const waiting = useOutbox().filter(
    (item) => item.state === 'waiting' && item.memberId === memberId,
  ).length
  if (online) return null
  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b border-am-dot/30 bg-am-bg px-4 py-2.5 text-sm text-am"
    >
      <WifiOff className="size-4 flex-none" aria-hidden="true" />
      <p>
        <span className="font-semibold">Offline — changes will sync when you're back online.</span>
        {waiting ? ` ${waiting} waiting to sync.` : ''}
      </p>
    </div>
  )
}

function Clock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15_000)
    return () => clearInterval(timer)
  }, [])
  return (
    <span className="num px-1 font-medium max-sm:hidden">
      {new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(now)}
    </span>
  )
}

const shortName = (name: string) => {
  const [first, ...rest] = name.trim().split(/\s+/)
  const last = rest.at(-1)
  return last ? `${first} ${last[0]?.toUpperCase()}.` : (first ?? name)
}

// The person, with Switch (POSSwitch) on a tablet: the people of its lock screen and Lock tablet.
function Person({ userName }: { userName: string }) {
  const me = useMe()
  const device = me.data?.device
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const ref = useRef<HTMLDivElement>(null)
  const first = userName.split(' ')[0] ?? userName
  const people = useQuery({
    queryKey: ['lock-screen'],
    queryFn: () => api.devices.lockScreen(),
    enabled: Boolean(device) && open,
  })
  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent | KeyboardEvent) => {
      if (
        event instanceof KeyboardEvent
          ? event.key === 'Escape'
          : !ref.current?.contains(event.target as Node)
      ) {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])

  if (!device) {
    return (
      <Link
        to="/"
        className="inline-flex h-12 items-center gap-2 rounded-md border border-border-strong bg-surface px-3 font-medium hover:bg-surface-2"
      >
        <Home className="size-4" aria-hidden="true" />
        <span className="max-md:sr-only">Home</span>
      </Link>
    )
  }
  const list = people.data?.status === 'ready' ? people.data.people : []
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((was) => !was)}
        className="inline-flex h-12 items-center gap-2 rounded-md border border-border-strong bg-surface pr-3 pl-1.5 font-medium hover:bg-surface-2"
      >
        <span
          aria-hidden="true"
          className="inline-grid size-9 place-items-center rounded-full bg-pri-soft text-sm font-semibold text-pri-ink"
        >
          {initials(userName)}
        </span>
        <span className="flex flex-col items-start leading-tight">
          <span>{shortName(userName)}</span>
          <span className="text-[11px] font-normal text-text-3 max-sm:hidden">
            Switch · locks after {device.idleSeconds} s
          </span>
        </span>
      </button>
      {open ? (
        <div
          id={panelId}
          className="absolute top-14 right-0 z-30 flex w-[min(360px,calc(100vw-24px))] flex-col gap-3 rounded-md border border-border bg-surface p-3.5 shadow-[var(--shadow-lg)]"
        >
          <h2 className="font-semibold">Switch user</h2>
          <ul className="flex flex-col gap-0.5">
            {list.map((person) => {
              const signedIn = person.memberId === me.data?.member.id
              return (
                <li key={person.memberId}>
                  <button
                    type="button"
                    onClick={() =>
                      signedIn ? setOpen(false) : void lockDevice(first, { next: person.memberId })
                    }
                    className={cn(
                      'flex min-h-12 w-full items-center gap-2.5 rounded-md px-3 py-2 text-left hover:bg-surface-2',
                      signedIn && 'bg-pri-soft',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className="inline-grid size-9 place-items-center rounded-full bg-pri-soft text-sm font-semibold text-pri-ink"
                    >
                      {initials(person.displayName)}
                    </span>
                    <span className="flex grow flex-col">
                      <span className="font-medium">{person.displayName}</span>
                      <span className="text-sm text-text-2">{roleLabel(person.role)}</span>
                    </span>
                    {signedIn ? <span className="text-sm text-pri-ink">Signed in</span> : null}
                  </button>
                </li>
              )
            })}
          </ul>
          <p className="rounded-md bg-surface-2 px-3 py-2.5 text-sm text-text-2">
            Each check stays with the person who opened it.
          </p>
          <Button variant="primary" size="xl" onClick={() => void lockDevice(first)}>
            <Lock className="size-4" aria-hidden="true" />
            Lock tablet
          </Button>
        </div>
      ) : null}
    </div>
  )
}
