// Run and Resume (spec: "Run", "Interrupted and resume"). Start takes an idempotency key, kept when
// the connection drops so pressing again can't start twice. With the job queue on, the run comes
// back `posting` and the page follows it; without it (tests), it comes back completed.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type NightAuditRun, type NightAuditState, newId } from '@vento/shared'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { api, orpc } from '@/lib/api'
import { errorCode, isConnectionProblem, problemMessage } from '@/lib/errors'

type Audit = { finished: (run: NightAuditRun) => void; watch: (run: NightAuditRun) => void }

// Codes after which the page reads the state again: something changed, or a run already exists.
const REFRESH = new Set([
  'NIGHT_AUDIT_BLOCKED',
  'NIGHT_AUDIT_RUNNING',
  'NIGHT_AUDIT_ALREADY_CLOSED',
  'NIGHT_AUDIT_WRONG_DATE',
  'NIGHT_AUDIT_NOT_INTERRUPTED',
  'NIGHT_AUDIT_STOPPED',
  'NIGHT_AUDIT_CHANGED',
])

export function useRun(state: NightAuditState | undefined, audit: Audit) {
  const client = useQueryClient()
  const key = useRef(newId())
  const [problem, setProblem] = useState<string>()
  const refresh = () => client.invalidateQueries({ queryKey: orpc.nightAudit.key() })

  const landed = (run: NightAuditRun) => {
    setProblem(undefined)
    if (run.status === 'completed') audit.finished(run)
    else {
      audit.watch(run)
      // Show the run at once: until the read below lands, the cached state still offers Run, and
      // if the connection drops now that read never comes (the run goes on on the server).
      if (state) {
        client.setQueryData(
          orpc.nightAudit.state.queryKey({ input: { propertyId: state.hotel.id } }),
          (old: NightAuditState | undefined) => (old ? { ...old, run } : old),
        )
      }
    }
    void refresh()
  }
  const failed = (error: unknown) => {
    if (!isConnectionProblem(error as { status?: number })) key.current = newId()
    setProblem(problemMessage(error))
    const code = errorCode(error)
    if (code && REFRESH.has(code)) void refresh()
  }

  const start = useMutation({
    mutationFn: () => {
      if (!state) throw new Error('No state')
      return api.nightAudit.start({
        idempotencyKey: key.current,
        propertyId: state.hotel.id,
        businessDate: state.hotel.businessDate,
      })
    },
    onSuccess: (run) => {
      key.current = newId()
      if (run.status !== 'completed') toast.success('Night audit started')
      landed(run)
    },
    onError: failed,
  })

  const resume = useMutation({
    mutationFn: (run: NightAuditRun) =>
      api.nightAudit.resume({ runId: run.id, version: run.version }),
    onSuccess: landed,
    onError: failed,
  })

  return { start, resume, problem, clearProblem: () => setProblem(undefined) }
}
