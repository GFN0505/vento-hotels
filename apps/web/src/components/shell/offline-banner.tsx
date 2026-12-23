// Shown under the top bar while Vento can't be reached (UX standard: offline state). Says what
// still works and how old the data on screen is; it goes away by itself when the connection is back.
// Mark clean and Mark dirty are kept on the device and sync when the connection is back (the
// outbox); everything else needs a connection. See what's waiting opens the sync queue.
import { Link } from '@tanstack/react-router'
import { WifiOff } from 'lucide-react'
import { useEffect, useSyncExternalStore } from 'react'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { useOutbox } from '@/offline/outbox'
import { lastSavedAt } from '@/offline/saved-data'

function savedTime(at: number): string {
  const sameDay = new Date(at).toDateString() === new Date().toDateString()
  return new Intl.DateTimeFormat('en-GB', {
    ...(sameDay ? {} : { day: 'numeric', month: 'short' }),
    hour: '2-digit',
    minute: '2-digit',
  }).format(at)
}

// One banner (fix brief D28): a page whose offline rules differ says them here instead of showing
// a second banner with its own clock. The last page to mount wins; it clears on unmount.
let note: string | null = null
const noteListeners = new Set<() => void>()
const setNote = (next: string | null) => {
  note = next
  for (const listener of noteListeners) listener()
}
const subscribeNote = (listener: () => void) => {
  noteListeners.add(listener)
  return () => noteListeners.delete(listener)
}

export function useOfflineNote(text: string) {
  useEffect(() => {
    setNote(text)
    return () => setNote(null)
  }, [text])
}

export function OfflineBanner() {
  const pageNote = useSyncExternalStore(subscribeNote, () => note)
  const online = useOnline()
  // This person's own: someone else's changes on a shared device sync when they sign in.
  const memberId = useMe().data?.member.id
  const waiting = useOutbox().filter(
    (item) => item.state === 'waiting' && item.memberId === memberId,
  ).length
  if (online) return null
  const at = lastSavedAt()
  return (
    <div
      role="status"
      className="flex items-start gap-3 border-b border-am-dot/30 bg-am-bg px-4 py-2.5 text-sm text-am lg:items-center lg:px-6"
    >
      <WifiOff className="mt-0.5 size-4 flex-none lg:mt-0" aria-hidden="true" />
      <p>
        <span className="font-semibold">You're offline.</span>{' '}
        {at
          ? `Showing what was saved on this device at ${savedTime(at)}.`
          : 'Showing what was saved on this device.'}{' '}
        {pageNote ?? (
          <>
            Marking rooms clean or dirty, and Start, Done and Do not disturb on your rooms, still
            work and sync when you're back; other changes need a connection.
          </>
        )}
        {waiting ? ` ${waiting === 1 ? '1 change' : `${waiting} changes`} will sync.` : ''} This
        clears by itself.{' '}
        <Link to="/sync" className="font-semibold underline underline-offset-2">
          See what's waiting
        </Link>
      </p>
    </div>
  )
}
