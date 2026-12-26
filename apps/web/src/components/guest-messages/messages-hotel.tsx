// Guests › Messages is per hotel (UX standard §8): the tabs (Templates for people who set up
// messages, Message log for reservation readers), the access check, and "Messages are set per
// hotel. Pick a hotel." with All hotels chosen. Settings and the log are online only.

import { Link } from '@tanstack/react-router'
import { type Property, RESERVATION_READERS } from '@vento/shared'
import { Building2, WifiOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { FormSkeleton } from '@/components/settings/load-states'
import { NoHotelNote } from '@/components/shell/page-link'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'

export const NEEDS_CONNECTION = 'Needs a connection'

export function useMessageTabs() {
  const me = useMe()
  const tabs = [
    { to: '/guests/messages/templates', label: 'Templates', shown: me.can('guest_messages.setup') },
    {
      to: '/guests/messages',
      label: 'Message log',
      shown: RESERVATION_READERS.some((permission) => me.can(permission)),
    },
  ] as const
  return tabs.filter((tab) => tab.shown)
}

export function MessageTabs() {
  const tabs = useMessageTabs()
  if (tabs.length < 2) return null
  return (
    <nav aria-label="Messages" className="-mt-1 mb-5 border-b border-border">
      <ul className="-mb-px flex gap-1 overflow-x-auto [scrollbar-width:none]">
        {tabs.map((tab) => (
          <li key={tab.to} className="flex-none">
            <Link
              to={tab.to}
              activeOptions={{ exact: true }}
              className={cn(
                'flex h-11 items-center border-b-2 border-transparent px-3 font-medium whitespace-nowrap text-text-2 outline-offset-[-2px] hover:text-text lg:h-10',
                'data-[status=active]:border-pri data-[status=active]:text-text',
              )}
            >
              {tab.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

type Props = {
  title: string
  description: string
  allowed: (me: ReturnType<typeof useMe>) => boolean
  noAccess: { what: string; ask: string }
  children: (hotel: Property) => ReactNode
}

export function MessagesHotel({ title, description, allowed, noAccess, children }: Props) {
  useScopedTitle(title)
  const me = useMe()
  const { current, allHotels, scope, ready } = useProperty()
  if (me.isPending || (!scope && !ready)) return <FormSkeleton />
  if (!allowed(me)) return <NoAccess what={noAccess.what} ask={noAccess.ask} />
  if (allHotels) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader scope="pick" title={title} description={description} />
        <PickHotel title="Guest messages are set per hotel. Pick a hotel." />
      </div>
    )
  }
  if (!current) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={title} />
        <EmptyState icon={Building2} tone="brand">
          <NoHotelNote />
        </EmptyState>
      </div>
    )
  }
  return <div key={current.id}>{children(current)}</div>
}

// Settings and the log need the server: offline, say so instead of showing stale controls.
export function MessagesOffline() {
  const online = useOnline()
  if (online) return null
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-lg border border-border bg-am-bg px-4 py-2.5 text-am"
    >
      <WifiOff className="mt-0.5 size-4 flex-none" aria-hidden="true" />
      <p>
        <span className="font-semibold">Offline.</span> Guest messages need a connection. Messages
        from bookings made offline go out once the desk syncs.
      </p>
    </div>
  )
}
