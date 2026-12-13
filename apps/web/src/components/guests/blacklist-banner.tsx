// The blacklist warning (spec: "Warning"): "Blacklisted · <reason>" wherever a blacklisted guest is
// booked, walked in, checked in or opened, with the hotel's block when it has one. Rose with an icon
// and the word, never colour alone.
import { useQuery } from '@tanstack/react-query'
import { blacklistedBookingMessage } from '@vento/shared'
import { ShieldAlert } from 'lucide-react'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'

export function BlacklistBanner({
  reason,
  blockedAt,
  className,
}: {
  reason: string
  // The hotel's name when it blocks blacklisted guests.
  blockedAt?: string | null | undefined
  className?: string
}) {
  return (
    <div
      role="status"
      className={cn(
        'flex items-start gap-2.5 rounded-lg border border-ro-dot/30 bg-ro-bg px-4 py-3 text-sm text-ro',
        className,
      )}
    >
      <ShieldAlert className="mt-0.5 size-4 flex-none" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-semibold break-words">Blacklisted · {reason}</p>
        {blockedAt ? <p className="mt-0.5">{blacklistedBookingMessage(blockedAt)}</p> : null}
      </div>
    </div>
  )
}

// The hotel's name when it blocks blacklisted guests, asked only once a blacklisted guest is on
// screen (one small read, cached a minute).
export function useBlockedAt(
  hotel: { id: string; name: string } | undefined,
  blacklisted: boolean,
): string | null {
  const block = useQuery({
    ...orpc.guests.blacklistBlock.queryOptions({ input: { propertyId: hotel?.id ?? '' } }),
    enabled: blacklisted && Boolean(hotel),
    staleTime: 60_000,
  })
  return block.data?.on && hotel ? hotel.name : null
}
