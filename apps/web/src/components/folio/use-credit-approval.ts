// A settlement over a corporate account's limit waiting for a manager (kind credit_limit): the
// request held for it, its answer read every 3 seconds while this screen is open, and a cancel when
// the screen goes (the hotel switch, Cancel). Approved here by PIN, the caller settles at once.
import { useMutation, useQuery } from '@tanstack/react-query'
import { type ApprovalView, firstNameOf, newId } from '@vento/shared'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { Asked } from '@/components/front-desk/settle-model'
import { orpc } from '@/lib/api'

export function useCreditApproval() {
  // One key per settlement: one open request for it, whoever asks again.
  const settlementKey = useRef(newId())
  const [asked, setAsked] = useState<Asked>()
  const cancel = useMutation(orpc.approvals.cancel.mutationOptions())
  const watched = useQuery({
    ...orpc.approvals.get.queryOptions({ input: { id: asked?.id ?? '' } }),
    enabled: asked?.status === 'pending',
    refetchInterval: 3000,
    refetchOnWindowFocus: true,
    retry: false,
  })
  useEffect(() => {
    const view = watched.data
    if (!view || !asked || view.id !== asked.id || view.status === asked.status) return
    const name = view.approver?.name ?? asked.approverName
    if (view.status === 'approved') {
      setAsked({ ...asked, status: 'approved' })
      toast.success(`${name} approved the settlement`)
    } else {
      setAsked(undefined)
      toast.info(
        view.status === 'declined'
          ? `${name} declined the settlement${view.comment ? `: “${view.comment}”` : ''}`
          : `Your request to ${firstNameOf(name)} ${view.status === 'expired' ? 'expired' : 'was cancelled'}.`,
      )
    }
  }, [watched.data, asked])
  const held = (view: ApprovalView): Asked => ({
    id: view.id,
    status: view.status === 'approved' ? 'approved' : 'pending',
    approverName: view.approver?.name ?? 'the manager',
  })
  return {
    key: settlementKey.current,
    asked,
    hold: (view: ApprovalView) => setAsked(held(view)),
    // Leaving with a request still out withdraws it ("Your request to Tunde is cancelled.").
    withdraw: () => {
      if (asked?.status !== 'pending') return
      cancel.mutate({ id: asked.id, reason: 'discarded' })
      toast.info(`Your request to ${firstNameOf(asked.approverName)} is cancelled.`)
      setAsked(undefined)
    },
    used: () => {
      setAsked(undefined)
      settlementKey.current = newId()
    },
  }
}
