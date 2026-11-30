// Close another person's cashier shift (spec: stage-1-night-audit.md, "Close a cashier shift for
// someone else"): brick 9's blind count and close, unchanged, under a banner naming whose shift it
// is, with one question first: why they aren't closing it. Reached from Night audit's Checks
// ("Close for Chiamaka") and the shift sheet on Cash › Shifts. Needs a connection.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { firstNameOf, type ShiftView } from '@vento/shared'
import { AlertTriangle, CircleCheck, UserRoundCog } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { CashOffline } from './cash-offline'
import { CloseStep } from './close-step'
import { CountStep } from './count-step'
import { ReasonField } from './reason-field'

const SUGGESTIONS = ['Went home without closing', 'Off sick'] as const

export type CloseOtherSearch = { shift?: string | undefined; from?: 'night-audit' | undefined }

export function CloseOtherPage({ search }: { search: CloseOtherSearch }) {
  useScopedTitle('Close a shift')
  const me = useMe()
  if (me.isPending) return null
  if (!me.can('cashier_shift.close_other') || !search.shift) {
    return (
      <NoAccess
        what="closing other people's shifts"
        ask="Only front desk, a GM or finance can close another person's shift. Ask your GM."
      />
    )
  }
  return <CloseOther id={search.shift} from={search.from} />
}

function CloseOther({ id, from }: { id: string; from: CloseOtherSearch['from'] }) {
  const navigate = useNavigate()
  const client = useQueryClient()
  const detail = useQuery(orpc.cash.shifts.get.queryOptions({ input: { id } }))
  const [shift, setShift] = useState<ShiftView>()
  const current = shift ?? detail.data?.shift
  const back = () =>
    from === 'night-audit'
      ? void navigate({ to: '/night-audit' })
      : void navigate({ to: '/cash/shifts', search: { id } })
  // Another hotel in the top bar: this shift isn't there, so back to the list.
  const { scope } = useProperty()
  const hotelId = scope?.kind === 'hotel' ? scope.hotel.id : undefined
  const first = useRef(hotelId)
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the hotel changes.
  useEffect(() => {
    if (first.current !== hotelId) void navigate({ to: '/cash/shifts' })
  }, [hotelId])

  if (detail.isPending) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading the shift"
        className="flex flex-col gap-5"
      >
        <span className="h-8 w-64 animate-pulse rounded-sm bg-surface-2" />
        <span className="h-40 animate-pulse rounded-md bg-surface-2" />
      </div>
    )
  }
  if (!current) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Close a shift" />
        <EmptyState
          icon={AlertTriangle}
          action={
            <Button
              className="max-lg:h-11"
              onClick={() => detail.refetch()}
              loading={detail.isFetching}
            >
              Try again
            </Button>
          }
        >
          {problemMessage(detail.error)}
        </EmptyState>
      </div>
    )
  }
  return (
    <ForShift
      shift={current}
      onCounted={setShift}
      onClosed={async (closed) => {
        setShift(closed)
        await client.invalidateQueries({ queryKey: orpc.nightAudit.key() })
        back()
      }}
      onBack={back}
      backLabel={from === 'night-audit' ? 'Back to night audit' : 'Back to shifts'}
    />
  )
}

function ForShift({
  shift,
  onCounted,
  onClosed,
  onBack,
  backLabel,
}: {
  shift: ShiftView
  onCounted: (shift: ShiftView) => void
  onClosed: (shift: ShiftView) => void
  onBack: () => void
  backLabel: string
}) {
  const fieldId = useId()
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string>()
  const name = shift.member.name
  const first = firstNameOf(name)
  const check = () => {
    const ok = reason.trim().length >= 5
    setProblem(ok ? undefined : `Add why ${name} isn't closing it.`)
    return ok
  }
  const top = (
    <div className="flex flex-col gap-4 rounded-md border border-border bg-surface p-4 shadow-card">
      <p className="flex items-start gap-2.5 rounded-sm bg-bl-bg px-3 py-2.5 text-bl">
        <UserRoundCog className="mt-0.5 size-4 flex-none" aria-hidden="true" />
        <span>
          Closing {name}'s shift {shift.number} · {shift.drawer.name} · counted by you
        </span>
      </p>
      <ReasonField
        id={`${fieldId}-why`}
        label={`Why is ${name} not closing it?`}
        value={reason}
        suggestions={SUGGESTIONS}
        hint={`Recorded with your name and ${first}'s.`}
        error={problem}
        onChange={(next) => {
          setReason(next)
          if (problem && next.trim().length >= 5) setProblem(undefined)
        }}
      />
    </div>
  )
  const forOther = { reason: reason.trim(), check, top, backLabel }

  return (
    <div className="flex flex-col gap-5">
      <CashOffline savedAt={0} what={`${first}'s shift`} />
      {shift.status === 'open' ? (
        <CountStep shift={shift} onCounted={onCounted} onBack={onBack} forOther={forOther} />
      ) : shift.status === 'counted' ? (
        <CloseStep shift={shift} onClosed={onClosed} forOther={forOther} />
      ) : (
        <>
          <PageHeader title={`Shift ${shift.number} is closed`} />
          <EmptyState
            icon={CircleCheck}
            tone="brand"
            action={
              <Button variant="primary" className="max-lg:h-11" onClick={onBack}>
                {backLabel}
              </Button>
            }
          >
            {shift.closedBy
              ? `Closed by ${shift.closedBy.name} · ${shift.closedBy.reason}`
              : `${name} closed it.`}
          </EmptyState>
        </>
      )}
    </div>
  )
}
