// Guests & sales' pages: Guests (profiles, brick 9), Travel agents (brick 10) and Messages, each
// shown to the people who can open it.
import { Link } from '@tanstack/react-router'
import { GUEST_READERS } from '@vento/shared'
import { CORPORATE_READ } from '@/components/corporate/permissions'
import { useMessageTabs } from '@/components/guest-messages/messages-hotel'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'

export function useGuestsTabs() {
  const me = useMe()
  const messages = useMessageTabs()
  const tabs = [
    { to: '/guests', label: 'Guests', shown: GUEST_READERS.some((p) => me.can(p)), exact: true },
    {
      to: '/guests/agents',
      label: 'Travel agents',
      shown: CORPORATE_READ.some((p) => me.can(p)),
      exact: false,
    },
    {
      to: messages[0]?.to ?? '/guests/messages',
      label: 'Messages',
      shown: messages.length > 0,
      exact: false,
    },
  ]
  return tabs.filter((tab) => tab.shown)
}

export function GuestsTabs() {
  const tabs = useGuestsTabs()
  if (tabs.length < 2) return null
  return (
    <nav aria-label="Guests & sales" className="-mt-1 mb-5 flex gap-1">
      {tabs.map((tab) => (
        <Link
          key={tab.label}
          to={tab.to}
          activeOptions={{ exact: tab.exact }}
          className={cn(
            'flex h-11 items-center rounded-full px-3.5 font-medium text-text-2 hover:bg-surface-2 hover:text-text lg:h-8',
            'data-[status=active]:bg-pri-soft data-[status=active]:text-pri-ink',
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  )
}
