// Watching a folio for changes made elsewhere (a manager confirming a transfer from their phone):
// a cheap background read every 8 seconds (folios.watch, which doesn't keep a shared PC's PIN
// session awake); when its stamp changes, the folio and the check-out sheet load again.
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { orpc } from '@/lib/api'

export const WATCH_MS = 8000

export function useFolioWatch(stayId: string, enabled: boolean, onChange: () => void) {
  const watch = useQuery({
    ...orpc.folios.watch.queryOptions({ input: { stayId } }),
    enabled,
    refetchInterval: enabled ? WATCH_MS : false,
  })
  const last = useRef<string | undefined>(undefined)
  const change = useRef(onChange)
  change.current = onChange
  const stamp = watch.data?.stamp
  useEffect(() => {
    if (!stamp) return
    if (last.current !== undefined && last.current !== stamp) change.current()
    last.current = stamp
  }, [stamp])
}
