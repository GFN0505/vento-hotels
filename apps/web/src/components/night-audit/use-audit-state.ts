// The night audit state for one hotel, read again every 10 seconds and on focus, every 2 seconds
// while a run posts (spec: "Checks … live"). When a run this page watched completes, the business
// date has moved: `closed` holds that run for the done state, and the rest of the app hears of the
// new date (top bar, Front desk, tape chart).
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { addDays, formatRateDate, type NightAuditRun } from '@vento/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { orpc } from '@/lib/api'
import { useOnline } from '@/offline/connection'
import { activeRun } from './model'

export function useAuditState(propertyId: string) {
  const online = useOnline()
  const client = useQueryClient()
  const query = useQuery({
    ...orpc.nightAudit.state.queryOptions({ input: { propertyId } }),
    refetchOnWindowFocus: true,
    refetchInterval: (q) => {
      if (!online) return false
      const data = q.state.data
      return data && activeRun(data)?.status === 'posting' ? 2000 : 10_000
    },
  })
  const [closed, setClosed] = useState<NightAuditRun | null>(null)
  const watching = useRef<string | null>(null)

  // Called when this page learns a run finished (from start, resume or a read).
  const finished = useCallback(
    (run: NightAuditRun) => {
      watching.current = null
      setClosed(run)
      toast.success(`Business date is now ${formatRateDate(addDays(run.businessDate, 1))}.`)
      // The new day close joins Earlier closes; the rest of the app reads the new date.
      for (const key of [
        orpc.nightAudit.closes.key(),
        orpc.properties.key(),
        orpc.frontDesk.key(),
        orpc.tapeChart.key(),
        orpc.reservations.key(),
        orpc.folios.key(),
        orpc.cash.key(),
        orpc.approvals.key(),
      ]) {
        void client.invalidateQueries({ queryKey: key })
      }
    },
    [client],
  )

  const data = query.data
  useEffect(() => {
    if (!data) return
    const run = activeRun(data)
    if (run) {
      watching.current = run.id
      return
    }
    // The run we watched is now the completed run of the date before.
    if (watching.current && data.run?.id === watching.current && data.run.status === 'completed') {
      finished(data.run)
    }
  }, [data, finished])

  return {
    query,
    closed,
    finished,
    watch: (run: NightAuditRun) => {
      watching.current = run.id
    },
    dismiss: () => setClosed(null),
  }
}
