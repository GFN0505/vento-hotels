// The Front desk header's "Transfers to confirm 3 · 1 says paid" (decision 0053): shown only while
// booking-site transfers wait at this hotel, for people who can read them.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Landmark } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { viaState } from '@/lib/via'
import { countWords, TRANSFERS_REFRESH_MS } from './format'

export function TransfersLink({ propertyId }: { propertyId: string }) {
  const me = useMe()
  const reads = me.can('payment.take') || me.can('reservation.manage') || me.can('leakage.view')
  const count = useQuery({
    ...orpc.bookingTransfers.count.queryOptions({ input: { propertyId } }),
    enabled: reads,
    refetchInterval: TRANSFERS_REFRESH_MS,
    refetchOnWindowFocus: true,
  })
  const words = countWords(count.data)
  if (!reads || !words) return null
  return (
    <Link
      to="/transfers"
      state={viaState('/front-desk')}
      className={cn(buttonVariants(), 'max-lg:h-11')}
    >
      <Landmark className="size-4" aria-hidden="true" />
      Transfers to confirm
      <span className="num rounded-full bg-am-bg px-1.5 text-xs font-semibold text-am">
        {words}
      </span>
    </Link>
  )
}
