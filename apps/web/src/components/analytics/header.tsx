// The lines under Analytics' title, the offline note and the empty group (spec: stage-6-analytics,
// "UI copy"): where and when the figures are from, hotels whose audit is behind, and what fills the
// page before the first night audit.

import { Link } from '@tanstack/react-router'
import type { AnalyticsOverview } from '@vento/shared'
import { ChartColumn, Info } from 'lucide-react'
import { useOfflineNote } from '@/components/shell/offline-banner'
import { buttonVariants } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { headerLine, noteLines } from './model'

export function HeaderLines({
  data,
  where,
}: {
  data: AnalyticsOverview | undefined
  where: string | undefined
}) {
  if (!data || !where) {
    return (
      <span className="an-header">
        <span className="an-bone" style={{ width: 280, height: 14 }} aria-hidden="true" />
      </span>
    )
  }
  const notes = data.hasFigures ? noteLines(data) : []
  return (
    <span className="an-header">
      <span className="an-strong">{headerLine(where, data)}</span>
      <span className="an-faint">Figures run to last night's audit.</span>
      {notes.length > 0 ? (
        <span className="an-notes">
          {notes.map((note) => (
            <span key={note} className="an-note">
              <Info aria-hidden="true" />
              {note}
            </span>
          ))}
        </span>
      ) : null}
    </span>
  )
}

// Its words go in the app's one offline banner (D28), which has the only clock.
export function usePeriodOffline(savedAt: number) {
  useOfflineNote('Changing the period needs a connection.', { savedAt })
}

export function NoFigures({ canRunAudit }: { canRunAudit: boolean }) {
  return (
    <EmptyState
      icon={ChartColumn}
      tone="brand"
      action={
        canRunAudit ? (
          <Link
            to="/night-audit"
            className={`${buttonVariants({ variant: 'primary', size: 'lg' })} an-tap`}
          >
            Open night audit
          </Link>
        ) : undefined
      }
    >
      No figures yet. Analytics fills in after each night audit.
    </EmptyState>
  )
}
