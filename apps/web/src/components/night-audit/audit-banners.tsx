// The lines above the wizard: offline (night audit is online only, nothing is queued), not open
// yet ("Night audit for 25 Nov opens at 23:00."), and days behind the calendar.

import type { NightAuditState } from '@vento/shared'
import { Clock } from 'lucide-react'
import { useOfflineNote } from '@/components/shell/offline-banner'
import { behindLine, opensLine } from './model'

// The words go in the app's one offline banner (D28), which has the only clock.
export function AuditOffline(_: { savedAt: number }) {
  useOfflineNote('Running, resuming and closing shifts need a connection.')
  return null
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
