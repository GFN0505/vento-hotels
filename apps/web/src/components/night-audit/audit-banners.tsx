// The lines above the wizard: offline (night audit is online only, nothing is queued), not open
// yet ("Night audit for 25 Nov opens at 23:00."), and days behind the calendar.
import type { NightAuditState } from '@vento/shared'
import { Clock, WifiOff } from 'lucide-react'
import { offlineSince, useOnline } from '@/offline/connection'
import { behindLine, opensLine } from './model'

const clock = (at: number) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
    at,
  )

export function AuditOffline({ savedAt }: { savedAt: number }) {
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
      <span>
        <span className="font-semibold">{since ? `Offline since ${clock(since)}` : 'Offline'}</span>
        {shown ? ` · Showing night audit as of ${clock(shown)}.` : '.'} Running, resuming and
        closing shifts need a connection.
      </span>
    </div>
  )
}

export function AuditTiming({ state }: { state: NightAuditState }) {
  const behind = behindLine(state)
  const line = behind ?? (state.open ? null : opensLine(state))
  if (!line) return null
  return (
    <p className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-2 px-4 py-2.5 text-text-2">
      <Clock className="mt-0.5 size-4 flex-none text-text-3" aria-hidden="true" />
      {line}
    </p>
  )
}
