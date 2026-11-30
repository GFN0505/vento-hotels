// The wizard for one hotel (design #15): eyebrow, "Night audit · business date 25 Nov 2026", the
// five steps, the step's card with the posting preview beside it, and one primary. A clean night
// runs from Checks in 3 clicks. While a run posts, its progress; when it completes, the done state.
// Later visits show the next night with last night's card and Earlier closes.
import { formatRateDate, type Property } from '@vento/shared'
import { AlertTriangle } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { StatusBadge } from '@/components/ui/status-badge'
import { useOnline } from '@/offline/connection'
import { AuditOffline, AuditTiming } from './audit-banners'
import { AuditFixes, type Fix } from './audit-fixes'
import { AuditSkeleton, WizardFrame } from './audit-skeleton'
import { AuditSteps } from './audit-steps'
import { ChecksCard } from './checks-card'
import { EarlierCloses, LastNight } from './closes'
import { DoneView } from './done-view'
import { activeRun, primaryFor, RUN_ONLY, reachable, type Step, stepMarks, subtitle } from './model'
import type { AuditSearch, OnAuditSearch } from './night-audit-page'
import { NoShowsStep } from './no-shows-step'
import { PreviewCard } from './preview-card'
import { PrimaryBar } from './primary-bar'
import { RunConfirm } from './run-confirm'
import { RunProgress } from './run-progress'
import { useAuditState } from './use-audit-state'
import { useRun } from './use-run'

type Props = { hotel: Property; search: AuditSearch; onSearch: OnAuditSearch }

export function HotelAudit({ hotel, search, onSearch }: Props) {
  const online = useOnline()
  const audit = useAuditState(hotel.id)
  const data = audit.query.data
  const run = useRun(data, audit)
  const [fix, setFix] = useState<Fix | null>(null)
  const [confirming, setConfirming] = useState(false)

  if (audit.query.isPending) return <AuditSkeleton />
  if (!data) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Night audit" />
        <EmptyState
          icon={AlertTriangle}
          action={
            <Button
              className="max-lg:h-11"
              onClick={() => audit.query.refetch()}
              loading={audit.query.isFetching}
            >
              Try again
            </Button>
          }
        >
          Night audit didn't load. Nothing changed. Try again.
        </EmptyState>
      </div>
    )
  }

  const closed = audit.closed
  const active = activeRun(data)
  const step: Step = search.step && reachable(data, search.step) ? search.step : 'checks'
  const go = (next: Step) =>
    onSearch({ step: next === 'checks' ? undefined : next }, { push: true })
  const primary = closed || active ? null : primaryFor(data, step, online)
  const press = () => {
    if (!primary?.action) return
    if (primary.action.kind === 'run') {
      run.clearProblem()
      setConfirming(true)
    } else go(primary.action.step)
  }
  const footer = primary ? (
    <PrimaryBar primary={primary} onPress={press} />
  ) : closed || active || data.canRun ? undefined : (
    <p className="text-sm text-text-2">{RUN_ONLY}</p>
  )
  const D = closed ? closed.businessDate : data.hotel.businessDate
  const badge = closed ? (
    <StatusBadge tone="emerald">Closed</StatusBadge>
  ) : active?.status === 'interrupted' ? (
    <StatusBadge tone="rose">Stopped</StatusBadge>
  ) : active ? (
    <StatusBadge tone="blue">Running</StatusBadge>
  ) : (
    <StatusBadge>Not started</StatusBadge>
  )

  return (
    <div className="flex flex-col gap-5">
      <AuditOffline savedAt={audit.query.dataUpdatedAt} />
      <PageHeader
        title={
          closed
            ? `Night audit complete for ${formatRateDate(D)}!`
            : `Night audit · business date ${formatRateDate(D)}`
        }
        badge={badge}
        description={subtitle(data, closed)}
      />
      {closed || active ? null : <AuditTiming state={data} />}
      {run.problem ? (
        <p role="alert" className="rounded-lg bg-ro-bg px-4 py-2.5 text-ro">
          {run.problem}
        </p>
      ) : null}
      <WizardFrame
        steps={
          <AuditSteps
            marks={stepMarks(data, step, closed)}
            canOpen={(s) => !closed && !active && reachable(data, s)}
            onOpen={go}
          />
        }
      >
        {closed ? (
          <DoneView run={closed} timeZone={data.hotel.timeZone} online={online} />
        ) : active ? (
          <RunProgress
            run={active}
            canRun={data.canRun}
            online={online}
            resuming={run.resume.isPending}
            onResume={() => run.resume.mutate(active)}
          />
        ) : (
          <>
            {step === 'checks' ? (
              <ChecksCard
                state={data}
                online={online}
                fixes={{
                  onCheckOut: (stayId) => setFix({ kind: 'check_out', stayId }),
                  onExtend: (reservationId, departure) =>
                    setFix({ kind: 'extend', reservationId, departure }),
                  onArrivals: () => go('no-shows'),
                }}
              />
            ) : step === 'no-shows' ? (
              <NoShowsStep
                state={data}
                online={online}
                onAction={(action, a) =>
                  setFix(
                    action === 'check_in'
                      ? { kind: 'check_in', stayId: a.stayId }
                      : {
                          kind: action,
                          reservationId: a.reservationId,
                          ...(a.group
                            ? {
                                room: {
                                  stayId: a.stayId,
                                  label: `${a.roomTypeName} · ${a.guestName}`,
                                },
                              }
                            : {}),
                        },
                  )
                }
              />
            ) : (
              <PreviewCard state={data} />
            )}
            {step === 'post' ? (
              <Card className="flex flex-col gap-3 p-4">
                <h2 className="font-semibold">Post room & tax, file the day, roll the date</h2>
                <p className="text-text-2">
                  Every in-house room is charged once for the night of {formatRateDate(D)}, the
                  day's figures are filed, and the business date moves on.
                </p>
                <div className={primary ? 'max-lg:hidden' : undefined}>{footer}</div>
              </Card>
            ) : (
              <PreviewCard state={data} footer={footer} phoneBar={Boolean(primary)} />
            )}
            {primary ? <PrimaryBar primary={primary} onPress={press} phone /> : null}
          </>
        )}
      </WizardFrame>
      {closed || active ? null : <LastNight state={data} online={online} />}
      <EarlierCloses
        state={data}
        page={search.page ?? 1}
        online={online}
        onPage={(page) => onSearch({ page: page > 1 ? page : undefined }, { push: true })}
      />
      <RunConfirm
        open={confirming}
        state={data}
        online={online}
        pending={run.start.isPending}
        onClose={() => setConfirming(false)}
        onRun={() => run.start.mutate(undefined, { onSettled: () => setConfirming(false) })}
      />
      <AuditFixes
        fix={fix}
        propertyId={data.hotel.id}
        businessDate={data.hotel.businessDate}
        onClose={() => setFix(null)}
      />
    </div>
  )
}
