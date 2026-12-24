// Rates & channels' tabs (spec: "Rooms · Rate plans · Rate calendar"), each shown to who can use
// it: Rooms with rooms.setup, the rates tabs with any rates reader permission, Booking site with
// rates.edit and the booking engine module (Stage 4 brick 1), Channels with the module (brick 4),
// Booking assistant with assistant.setup and its own switch (brick 8, a paid add-on). Links, not ARIA tabs: each one is its own page with its own address.
import { Link } from '@tanstack/react-router'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { useCanReadRates } from './rates-hotel'

const TABS = [
  { to: '/rates/rooms', label: 'Rooms', who: 'rooms' },
  { to: '/rates/plans', label: 'Rate plans', who: 'rates' },
  { to: '/rates/calendar', label: 'Rate calendar', who: 'rates' },
  { to: '/rates/booking-site', label: 'Booking site', who: 'site' },
  { to: '/rates/channels', label: 'Channels', who: 'channels' },
  { to: '/rates/assistant', label: 'Booking assistant', who: 'assistant' },
] as const

export function useRatesTabs() {
  const me = useMe()
  const canReadRates = useCanReadRates()
  const shown = {
    rooms: me.can('rooms.setup'),
    rates: canReadRates,
    site: me.can('rates.edit') && me.has('booking_engine'),
    // Stage 4 brick 4: setup with rates.edit, the sync log with any rates reader permission.
    channels: canReadRates && me.has('booking_engine'),
    // Stage 4 brick 8: Set up booking assistant (GMs, group admins, owners).
    assistant: me.can('assistant.setup') && me.has('booking_assistant'),
  }
  return TABS.filter((tab) => shown[tab.who])
}

export function RatesTabs() {
  const tabs = useRatesTabs()
  if (tabs.length < 2) return null
  return (
    <nav aria-label="Rates & channels" className="-mt-1 mb-5 border-b border-border">
      <ul className="-mb-px flex gap-1 overflow-x-auto [scrollbar-width:none]">
        {tabs.map((tab) => (
          <li key={tab.to} className="flex-none">
            <Link
              to={tab.to}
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
