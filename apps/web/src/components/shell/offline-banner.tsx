// Shown under the top bar while Vento can't be reached (UX standard: offline state). Says what
// still works and how old the data on screen is; it goes away by itself when the connection is back.
// Mark clean and Mark dirty are kept on the device and sync when the connection is back (the
// outbox); everything else needs a connection. See what's waiting opens the sync queue.
import { Link } from '@tanstack/react-router'
import { WifiOff } from 'lucide-react'
import { useEffect, useId, useSyncExternalStore } from 'react'
import { useMe } from '@/lib/me'
import { offlineSince, useOnline } from '@/offline/connection'
import { useOutbox } from '@/offline/outbox'
import { lastSavedAt } from '@/offline/saved-data'
import { setOfflineBanner } from './banner-edge'

function savedTime(at: number): string {
  const sameDay = new Date(at).toDateString() === new Date().toDateString()
  return new Intl.DateTimeFormat('en-GB', {
    ...(sameDay ? {} : { day: 'numeric', month: 'short' }),
    hour: '2-digit',
    minute: '2-digit',
  }).format(at)
}

// One banner (fix brief D28): a page whose offline rules differ says them here instead of showing
// a second banner with its own clock. Notes stack in mount order and the newest shows, so a page
// and a panel inside it can both set one and closing the panel brings the page's back.
type Note = {
  text: string
  // When the page's own data was loaded; the banner prefers it to the device's last save.
  savedAt?: number | undefined
  // What the time is about, e.g. "Room readiness" for "Room readiness is as of 14:32".
  asOf?: string | undefined
}
const notes = new Map<string, Note>()
let latest: Note | null = null
const noteListeners = new Set<() => void>()
const changed = () => {
  latest = [...notes.values()].at(-1) ?? null
  for (const listener of noteListeners) listener()
}
const subscribeNote = (listener: () => void) => {
  noteListeners.add(listener)
  return () => noteListeners.delete(listener)
}

export function useOfflineNote(text: string, options: Omit<Note, 'text'> = {}) {
  const id = useId()
  const { savedAt, asOf } = options
  useEffect(() => {
    // Re-set on change keeps its place: a Map keeps first-insert order unless deleted.
    notes.set(id, { text, savedAt: savedAt || undefined, asOf })
    changed()
  }, [id, text, savedAt, asOf])
  useEffect(
    () => () => {
      notes.delete(id)
      changed()
    },
    [id],
  )
}

function savedLine(note: Note | null): string {
  if (note?.savedAt) {
    const at = savedTime(note.savedAt)
    return note.asOf ? `${note.asOf} is as of ${at}.` : `Last updated ${at}.`
  }
  const at = lastSavedAt()
  return at
    ? `Showing what was saved on this device at ${savedTime(at)}.`
    : 'Showing what was saved on this device.'
}

export function OfflineBanner() {
  const pageNote = useSyncExternalStore(subscribeNote, () => latest)
  const online = useOnline()
  // This person's own: someone else's changes on a shared device sync when they sign in.
  const memberId = useMe().data?.member.id
  const waiting = useOutbox().filter(
    (item) => item.state === 'waiting' && item.memberId === memberId,
  ).length
  if (online) return null
  const since = offlineSince()
  return (
    <div
      ref={(element) => {
        setOfflineBanner(element)
        return () => setOfflineBanner(null)
      }}
      role="status"
      className="flex items-start gap-3 border-b border-am-dot/30 bg-am-bg px-4 py-2.5 text-sm text-am lg:items-center lg:px-6"
    >
      <WifiOff className="mt-0.5 size-4 flex-none lg:mt-0" aria-hidden="true" />
      <p>
        <span className="font-semibold">You're offline.</span>{' '}
        {since ? `Since ${savedTime(since)}. ` : ''}
        {savedLine(pageNote)}{' '}
        {pageNote?.text ?? (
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
