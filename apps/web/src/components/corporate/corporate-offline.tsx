// Offline on Corporate accounts (spec: "Offline behaviour"): the list and pages as last loaded,
// under one banner. Nothing is queued: every change, receipt and statement needs a connection.
import { WifiOff } from 'lucide-react'
import { offlineSince, useOnline } from '@/offline/connection'

export const clock = (at: number) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
    at,
  )

export function CorporateOffline({ savedAt }: { savedAt: number }) {
  const online = useOnline()
  if (online) return null
  const since = offlineSince()
  const shown = savedAt || since
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-lg border border-border bg-am-bg px-4 py-2.5 text-am"
    >
      <WifiOff className="mt-0.5 size-4 flex-none" aria-hidden="true" />
      <p>
        <span className="font-semibold">
          {since ? `Offline since ${clock(since)}.` : 'Offline.'}
        </span>{' '}
        {shown ? `Showing corporate accounts as of ${clock(shown)}. ` : ''}Changes, receipts and
        statements need a connection.
      </p>
    </div>
  )
}
