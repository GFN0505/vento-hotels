// Offline on Matching (spec: "Offline behaviour"): the queue as last loaded, under one banner.
// Nothing is queued: importing and matching need a connection.
import { offlineSince, useOnline } from '@/offline/connection'

export const NEEDS_CONNECTION = 'Matching needs a connection.'

const clock = (at: number) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
    at,
  )

export function MatchingOffline() {
  const online = useOnline()
  if (online) return null
  const since = offlineSince()
  return (
    <div role="status" className="rounded-lg border border-border bg-am-bg px-4 py-2.5 text-am">
      <span className="font-semibold">{since ? `Offline since ${clock(since)}.` : 'Offline.'}</span>{' '}
      {since ? `Showing matching as of ${clock(since)}. ` : ''}Importing and matching need a
      connection.
    </div>
  )
}
