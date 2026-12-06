// The top bar's connection status (Shell · Top bar): Online or Offline, and how many of the signed-in
// person's changes are still on this device, amber when one needs them. It opens the sync queue.
import { Link } from '@tanstack/react-router'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { useOutbox } from '@/offline/outbox'
import { syncCount } from '@/offline/sync-queue-model'

export function SyncChip() {
  const online = useOnline()
  const { total, needsYou } = syncCount(useOutbox(), useMe().data?.member.id)
  const status = online ? 'Online' : 'Offline'
  // The name reads the visible words in order ("Sync queue: Offline 3 saved here, 1 needs you"),
  // so voice control users can say what they see.
  return (
    <Link
      to="/sync"
      className="inline-flex h-12 min-w-12 shrink-0 items-center justify-center gap-1.5 rounded-md px-2 text-sm text-text-3 hover:bg-surface-2 hover:text-text-2 lg:h-8"
    >
      <span
        className={cn('size-2 rounded-full', online ? 'bg-em-dot' : 'bg-am-dot')}
        aria-hidden="true"
      />
      <span className="sr-only">Sync queue: </span>
      <span className="max-md:sr-only">{status}</span>
      {total ? (
        <span
          className={cn(
            'num inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold',
            needsYou ? 'bg-am-bg text-am' : 'bg-sl-bg text-sl',
          )}
        >
          {total}
          <span className="sr-only">
            {' saved here'}
            {needsYou ? `, ${needsYou} ${needsYou === 1 ? 'needs' : 'need'} you` : ''}
          </span>
        </span>
      ) : null}
    </Link>
  )
}
