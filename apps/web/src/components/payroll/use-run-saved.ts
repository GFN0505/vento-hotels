import { useQueryClient } from '@tanstack/react-query'
import { orpc } from '@/lib/api'

// After any change to a run: refresh the run and the list.
export function useRunSaved() {
  const client = useQueryClient()
  return () => void client.invalidateQueries({ queryKey: orpc.payrollRuns.key() })
}
