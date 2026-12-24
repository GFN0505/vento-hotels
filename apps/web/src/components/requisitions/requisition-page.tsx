// One requisition (spec: stage-5-requisitions.md, "Pages"): the store, department and who raised
// and approved it, its lines with Asked, Issued and To issue, and its issues. The actions are the
// ones the person may take now: Edit and Submit a draft, Approve (PIN) or Decline, Cancel, Issue.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { REQUISITION_DEPARTMENT_LABELS, type RequisitionDetail } from '@vento/shared'
import { Ban, Check, ChevronLeft, PackageCheck, Pencil, Send } from 'lucide-react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useOfflineNote } from '@/components/shell/offline-banner'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { PageHeader } from '@/components/ui/page-header'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { errorCode, problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import {
  naira,
  plain,
  raisedByYouLine,
  requisitionBadge,
  shortDate,
  stockWords,
  unitsWords,
} from './format'
import { PinConfirm } from './pin-confirm'
import type { RequisitionSearch } from './search'

type Props = {
  requisitionId: string
  search: RequisitionSearch
  onSearch: (patch: RequisitionSearch, push?: boolean) => void
}

export function RequisitionPage({ requisitionId, search, onSearch }: Props) {
  const requisition = useQuery({
    ...orpc.requisitions.get.queryOptions({ input: { requisitionId } }),
    retry: (count, error) => errorCode(error) !== 'REQUISITION_NOT_FOUND' && count < 2,
  })
  useScopedTitle(requisition.data?.number ?? 'Requisition')
  if (requisition.isPending) return <RowsSkeleton rows={6} label="Loading the requisition" />
  if (!requisition.data) {
    return (
      <div className="flex flex-col gap-3">
        <BackLink />
        {errorCode(requisition.error) === 'REQUISITION_NOT_FOUND' ? (
          <p className="font-medium">
            This requisition doesn't exist or isn't at a hotel you work at.
          </p>
        ) : (
          <>
            <p className="font-medium">Couldn't load the requisition.</p>
            <LoadError
              subject="this requisition"
              onRetry={() => requisition.refetch()}
              retrying={requisition.isFetching}
            />
          </>
        )}
      </div>
    )
  }
  return <View r={requisition.data} search={search} onSearch={onSearch} />
}

function BackLink() {
  return (
    <Link
      to="/stores/requisitions"
      className="flex min-h-11 items-center gap-2 self-start text-sm text-text-2 hover:text-text"
    >
      <ChevronLeft className="size-4" aria-hidden="true" />
      Requisitions
    </Link>
  )
}

function View({ r, search, onSearch }: { r: RequisitionDetail } & Omit<Props, 'requisitionId'>) {
  const online = useOnline()
  // The app's one offline banner says what this page can't do offline (D28).
  useOfflineNote('Changes need a connection.')
  const navigate = useNavigate()
  const client = useQueryClient()
  const badge = requisitionBadge(r.status)
  const name = r.number ?? 'this requisition'
  const refresh = () => void client.invalidateQueries({ queryKey: orpc.requisitions.key() })
  const submit = useMutation({
    mutationFn: () => api.requisitions.submit({ requisitionId: r.id, version: r.version }),
    onSuccess: (saved) => {
      refresh()
      // The owner's is approved at once (decision 0041).
      toast.success(
        saved.status === 'approved'
          ? `${saved.number} approved`
          : `${saved.number} sent for approval`,
      )
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  const decline = useMutation({
    mutationFn: (reason: string) => api.requisitions.decline({ requisitionId: r.id, reason }),
    onSuccess: () => {
      refresh()
      toast.success(`${name} declined: back to ${r.raisedByName} as a draft`)
      close()
    },
  })
  const cancel = useMutation({
    mutationFn: (reason: string) => api.requisitions.cancel({ requisitionId: r.id, reason }),
    onSuccess: () => {
      refresh()
      toast.success(`${name} cancelled`)
      close()
    },
  })
  const close = () => onSearch({ dialog: undefined })
  const disabled = !online
  const title = online ? undefined : 'Changes need a connection.'
  const can = r.can
  return (
    <div className="flex flex-col gap-5">
      <BackLink />
      <PageHeader
        title={`${r.number ?? 'Draft requisition'} · ${REQUISITION_DEPARTMENT_LABELS[r.department]}`}
        badge={<StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>}
        description={
          <span className="num">
            {[r.storeName, `Asked ${shortDate(r.requestDate)} by ${r.raisedByName}`].join(' · ')}
          </span>
        }
        actions={
          <>
            {can.cancel ? (
              <Button
                variant="danger"
                size="lg"
                className="max-lg:h-11"
                disabled={disabled}
                title={title}
                onClick={() => onSearch({ dialog: 'cancel' }, true)}
              >
                <Ban className="size-4" aria-hidden="true" />
                Cancel
              </Button>
            ) : null}
            {can.decline ? (
              <Button
                size="lg"
                className="max-lg:h-11"
                disabled={disabled}
                title={title}
                onClick={() => onSearch({ dialog: 'decline' }, true)}
              >
                Decline
              </Button>
            ) : null}
            {can.edit ? (
              <Button
                size="lg"
                className="max-lg:h-11"
                disabled={disabled}
                title={title}
                onClick={() =>
                  void navigate({
                    to: '/stores/requisitions/$requisitionId/edit',
                    params: { requisitionId: r.id },
                  })
                }
              >
                <Pencil className="size-4" aria-hidden="true" />
                Edit
              </Button>
            ) : null}
            {can.submit ? (
              <Button
                variant="primary"
                size="lg"
                className="max-lg:h-11"
                disabled={disabled}
                title={title}
                loading={submit.isPending}
                onClick={() => submit.mutate()}
              >
                <Send className="size-4" aria-hidden="true" />
                Submit
              </Button>
            ) : null}
            {can.approve ? (
              <Button
                variant="primary"
                size="lg"
                className="max-lg:h-11"
                disabled={disabled}
                title={title}
                onClick={() => onSearch({ dialog: 'approve' }, true)}
              >
                <Check className="size-4" aria-hidden="true" />
                Approve
              </Button>
            ) : null}
            {can.issue ? (
              <Button
                variant="primary"
                size="lg"
                className="max-lg:h-11"
                disabled={disabled}
                title={title}
                onClick={() =>
                  void navigate({
                    to: '/stores/requisitions/$requisitionId/issue',
                    params: { requisitionId: r.id },
                  })
                }
              >
                <PackageCheck className="size-4" aria-hidden="true" />
                Issue
              </Button>
            ) : null}
          </>
        }
      />
      <Facts r={r} />
      <Card className="overflow-hidden">
        <h2 className="border-b border-border px-5 py-3 font-semibold">Lines</h2>
        <ul className="divide-y divide-border">
          {r.lines.map((line) => {
            const left = Number(line.toIssue) > 0
            // D35: what the store holds, beside what is still to issue.
            const held = stockWords(
              { onHand: line.onHand, short: line.short },
              line.issueUnit,
              r.storeName,
            )
            return (
              <li
                key={line.id}
                className="flex flex-wrap items-baseline justify-between gap-x-3 px-5 py-3"
              >
                <span className="font-medium">{line.name}</span>
                <span className="num text-sm text-text-2">
                  {[
                    `Asked ${unitsWords(line.asked, line.issueUnit)}`,
                    `issued ${plain(line.issued)}`,
                  ].join(' · ')}
                  {' · '}
                  <span
                    className={cn(left && r.issues.length > 0 ? 'font-medium text-am' : undefined)}
                  >
                    {left ? `${plain(line.toIssue)} to issue` : 'nothing to issue'}
                  </span>
                  {held ? (
                    <span className={cn('block', held.short ? 'font-medium text-am' : undefined)}>
                      {held.text}
                    </span>
                  ) : null}
                </span>
              </li>
            )
          })}
        </ul>
      </Card>
      {r.issues.length > 0 ? (
        <Card className="overflow-hidden">
          <h2 className="border-b border-border px-5 py-3 font-semibold">Issued</h2>
          <ul className="divide-y divide-border">
            {r.issues.map((issue) => (
              <li key={issue.id} className="flex flex-col gap-1 px-5 py-3">
                <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-medium">
                    {`${shortDate(issue.businessDate)} · ${issue.issuedByName}`}
                  </span>
                  {issue.value ? (
                    <span className="num font-medium whitespace-nowrap">{naira(issue.value)}</span>
                  ) : null}
                </span>
                <span className="num text-sm text-text-2">
                  {[
                    issue.lines
                      .map((l) => `${unitsWords(l.quantity, l.issueUnit)} ${l.name.toLowerCase()}`)
                      .join(', '),
                    issue.nothingMore ? 'nothing more to come' : null,
                    issue.journalNumber ? `Journal ${issue.journalNumber}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      {search.dialog === 'approve' && can.approve ? (
        <PinConfirm
          title={`Approve ${name}`}
          description={`${r.raisedByName} asks the ${r.storeName} for ${r.lines.length} ${r.lines.length === 1 ? 'item' : 'items'}.`}
          confirmLabel="Approve"
          run={(pin) => api.requisitions.approve({ requisitionId: r.id, pin })}
          onClose={close}
          onDone={(saved) => {
            refresh()
            toast.success(`${saved.number} approved: the storekeeper can issue it`)
            close()
          }}
        />
      ) : search.dialog === 'decline' && can.decline ? (
        <ReasonDialog
          open
          title={`Decline ${name}?`}
          description={`It goes back to ${r.raisedByName} as a draft, with your comment.`}
          label="Comment"
          confirmLabel="Decline"
          maxLength={200}
          pending={decline.isPending}
          error={decline.error ? problemMessage(decline.error) : undefined}
          onConfirm={(reason) => decline.mutate(reason)}
          onClose={close}
        />
      ) : search.dialog === 'cancel' && can.cancel ? (
        <ReasonDialog
          open
          title={`Cancel ${name}?`}
          description="Nothing can be issued on it after this."
          label="Reason"
          confirmLabel="Cancel requisition"
          destructive
          maxLength={200}
          pending={cancel.isPending}
          error={cancel.error ? problemMessage(cancel.error) : undefined}
          onConfirm={(reason) => cancel.mutate(reason)}
          onClose={close}
        />
      ) : null}
    </div>
  )
}

// Where it stands, in a line each: declined with the comment, approved by whom, cancelled why.
function Facts({ r }: { r: RequisitionDetail }) {
  const facts = [
    r.declined ? `Declined by ${r.declined.byName}: “${r.declined.comment}”` : null,
    // D37: say why the reader's own requisition waits for someone else.
    raisedByYouLine(r) ??
      (r.status === 'submitted'
        ? 'Waiting for the GM, or the F&B manager for kitchen and bar.'
        : null),
    r.approvedByName ? `Approved by ${r.approvedByName}` : null,
    r.nothingMore ? 'Issued · nothing more to come' : null,
    r.cancelled ? `Cancelled by ${r.cancelled.byName}: ${r.cancelled.reason}` : null,
    r.note ? `Note: ${r.note}` : null,
  ].filter(Boolean)
  if (facts.length === 0) return null
  return (
    <ul className="flex flex-col gap-1 text-sm text-text-2">
      {facts.map((fact) => (
        <li key={fact}>{fact}</li>
      ))}
    </ul>
  )
}
