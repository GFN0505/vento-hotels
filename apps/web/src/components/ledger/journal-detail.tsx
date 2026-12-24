// One journal's lines (design #15: "JE-… · lines"), its totals and who drafted and approved it.
// A draft can be edited, submitted for approval (finance or the owner, never its drafter) or
// discarded; a posted manual journal can be reversed once, with a reason and an approval.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  JOURNAL_SOURCE_LABELS,
  type JournalDetail,
  LEDGER_DEPARTMENT_LABELS,
  type LedgerCompany,
  newId,
} from '@vento/shared'
import { type FormEvent, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { TD, TH } from '@/components/settings/table-styles'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { SelectField } from '@/components/ui/select-field'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { DebitCreditHint } from './debit-credit-hint'
import { longDate, naira, STATUS_TONES, statusLabel } from './format'

type Props = {
  journalId: string
  company: LedgerCompany
  canPost: boolean
  onEdit: () => void
  onOpen: (id: string) => void
}

export function JournalDetailCard({ journalId, company, canPost, onEdit, onOpen }: Props) {
  const online = useOnline()
  const client = useQueryClient()
  const query = useQuery(orpc.ledger.journal.queryOptions({ input: { id: journalId } }))
  const [asking, setAsking] = useState<'submit' | 'reverse' | 'discard'>()
  // Decision 0041: the owner's journal posts at once, with no approver to pick.
  const owner = useMe().role === 'owner'
  const refresh = () => client.invalidateQueries({ queryKey: orpc.ledger.key() })
  const journal = query.data
  if (query.isPending) return <RowsSkeleton rows={4} label="Loading the journal" />
  if (!journal) {
    return (
      <Card className="flex flex-col gap-2 p-4">
        <p className="font-medium">Couldn't load this journal.</p>
        <LoadError
          subject="this journal"
          onRetry={() => query.refetch()}
          retrying={query.isFetching}
        />
      </Card>
    )
  }
  const title = journal.number ?? `${JOURNAL_SOURCE_LABELS[journal.source]} draft`
  return (
    <Card className="flex min-w-0 flex-col overflow-hidden" aria-labelledby="journal-title">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id="journal-title" className="num font-semibold">
            {title} · lines
          </h2>
          <p className="text-sm text-text-2">
            {journal.memo} · {longDate(journal.date)}
          </p>
          <p className="text-sm text-text-3">{whoLine(journal)}</p>
        </div>
        <StatusBadge tone={STATUS_TONES[journal.status]}>{statusLabel(journal.status)}</StatusBadge>
      </div>
      {journal.rejected ? (
        <p className="mx-4 mt-3 rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
          Sent back by {journal.rejected.byName}: {journal.rejected.comment}
        </p>
      ) : null}
      {journal.reason ? (
        <p className="mx-4 mt-3 text-sm text-text-2">Reason: {journal.reason}</p>
      ) : null}
      <ScrollRegion label="Journal lines" className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-left">
          <thead>
            <tr>
              <th scope="col" className={cn(TH, 'pl-4')}>
                Account
              </th>
              <th scope="col" className={TH}>
                Description
              </th>
              <th scope="col" className={cn(TH, 'text-right')}>
                Debit
              </th>
              <th scope="col" className={cn(TH, 'pr-4 text-right')}>
                Credit
              </th>
            </tr>
          </thead>
          <tbody className="[&>tr>td]:border-b [&>tr>td]:border-border">
            {journal.lines.map((line) => (
              <tr key={line.id}>
                <td className={cn(TD, 'pl-4 max-md:px-4 max-md:py-2')}>
                  <span className="num font-medium">{line.accountNumber}</span>{' '}
                  <span className="text-text-2">{line.accountName}</span>
                </td>
                <td className={cn(TD, 'text-sm text-text-2 max-md:px-2 max-md:py-2')}>
                  {[
                    line.hotelName,
                    line.department ? LEDGER_DEPARTMENT_LABELS[line.department] : null,
                    line.memo,
                  ]
                    .filter(Boolean)
                    .join(' · ') || '—'}
                </td>
                <td className={cn(TD, 'num text-right whitespace-nowrap max-md:px-2 max-md:py-2')}>
                  {line.debit !== '0.00' ? naira(line.debit) : ''}
                </td>
                <td
                  className={cn(
                    TD,
                    'num pr-4 text-right whitespace-nowrap max-md:px-4 max-md:py-2',
                  )}
                >
                  {line.credit !== '0.00' ? naira(line.credit) : ''}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              <td className="px-4 py-3">Total</td>
              <td className="px-3 py-3">
                <StatusBadge tone={journal.totals.balanced ? 'emerald' : 'rose'}>
                  {journal.totals.balanced ? 'Balanced' : 'Not balanced'}
                </StatusBadge>
              </td>
              <td className="num px-3 py-3 text-right whitespace-nowrap">
                {naira(journal.totals.debit)}
              </td>
              <td className="num px-4 py-3 text-right whitespace-nowrap">
                {naira(journal.totals.credit)}
              </td>
            </tr>
          </tfoot>
        </table>
      </ScrollRegion>
      <DebitCreditHint className="px-4 py-3" />
      <Links journal={journal} onOpen={onOpen} />
      {canPost && (journal.can.edit || journal.can.reverse) ? (
        <div className="flex flex-wrap gap-2 border-t border-border px-4 py-3">
          {journal.can.submit ? (
            <Button
              variant="primary"
              className="max-lg:h-11"
              disabled={!online}
              onClick={() => setAsking('submit')}
            >
              {owner ? 'Post' : 'Submit for approval'}
            </Button>
          ) : null}
          {journal.can.edit ? (
            <Button className="max-lg:h-11" disabled={!online} onClick={onEdit}>
              Edit
            </Button>
          ) : null}
          {journal.can.discard ? (
            <Button
              variant="danger"
              className="max-lg:h-11"
              disabled={!online}
              onClick={() => setAsking('discard')}
            >
              Discard
            </Button>
          ) : null}
          {journal.can.reverse ? (
            <Button className="max-lg:h-11" disabled={!online} onClick={() => setAsking('reverse')}>
              Reverse
            </Button>
          ) : null}
        </div>
      ) : null}
      {asking === 'submit' ? (
        <SubmitDialog
          journal={journal}
          company={company}
          owner={owner}
          onClose={() => setAsking(undefined)}
          onDone={() => void refresh()}
        />
      ) : null}
      {asking === 'reverse' ? (
        <ReverseDialog
          journal={journal}
          company={company}
          owner={owner}
          onClose={() => setAsking(undefined)}
          onDone={(id) => {
            void refresh()
            onOpen(id)
          }}
        />
      ) : null}
      {asking === 'discard' ? (
        <DiscardDialog
          journal={journal}
          onClose={() => setAsking(undefined)}
          onDone={() => void refresh()}
        />
      ) : null}
    </Card>
  )
}

function whoLine(journal: JournalDetail): string {
  // Stage 5 brick 2: a closed day's journal is posted by the job, with no drafter or approver.
  if (journal.source === 'night_audit') {
    return ['Created by night audit', journal.hotelName].filter(Boolean).join(' · ')
  }
  const parts = [`Drafted by ${journal.draftedByName}`]
  if (journal.status === 'pending_approval' && journal.approval?.approverName) {
    parts.push(`waiting for ${journal.approval.approverName}`)
  }
  if (journal.status === 'posted' && journal.approverName) {
    // Only the owner ever approves their own journal (decision 0041).
    parts.push(
      journal.approverName === journal.draftedByName
        ? 'self-approved by the owner'
        : `approved by ${journal.approverName}`,
    )
  }
  return parts.join(' · ')
}

function Links({ journal, onOpen }: { journal: JournalDetail; onOpen: (id: string) => void }) {
  const link = journal.reverses ?? journal.reversedBy
  if (!link) return null
  return (
    <p className="px-4 py-3 text-sm text-text-2">
      {journal.reverses ? 'Reverses ' : 'Reversed by '}
      <button
        type="button"
        className="num inline-flex min-h-11 items-center font-medium text-pri-ink hover:underline lg:min-h-0"
        onClick={() => onOpen(link.id)}
      >
        {link.number ?? 'a journal waiting for approval'}
      </button>
    </p>
  )
}

function useApprovers(entityId: string, journalId: string | undefined) {
  return useQuery(orpc.ledger.approvers.queryOptions({ input: { entityId, journalId } }))
}

function ApproverField({
  entityId,
  journalId,
  value,
  onChange,
  error,
}: {
  entityId: string
  journalId?: string | undefined
  value: string
  onChange: (id: string) => void
  error?: string | undefined
}) {
  const approvers = useApprovers(entityId, journalId)
  const options = (approvers.data?.approvers ?? []).map((a) => ({
    value: a.memberId,
    label: `${a.name} · ${a.role}`,
  }))
  const none = approvers.data && options.length === 0
  return (
    <SelectField
      label="Approver"
      value={value}
      placeholder={approvers.isPending ? 'Loading…' : 'Pick who approves'}
      options={options}
      onChange={(event) => onChange(event.target.value)}
      error={error}
      hint={
        none
          ? 'Nobody else can approve journals for this company yet. Finance and the owner need a PIN.'
          : 'Finance or the owner, with access to every hotel of the company. They approve with their PIN.'
      }
    />
  )
}

function SubmitDialog({
  journal,
  company,
  owner,
  onClose,
  onDone,
}: {
  journal: JournalDetail
  company: LedgerCompany
  owner: boolean
  onClose: () => void
  onDone: () => void
}) {
  const formId = useId()
  const key = useRef(newId())
  const [approver, setApprover] = useState('')
  const [problem, setProblem] = useState<string>()
  const submit = useMutation({
    mutationFn: () =>
      api.ledger.submitJournal({
        id: journal.id,
        ...(owner ? {} : { approverMemberId: approver }),
        idempotencyKey: key.current,
      }),
    onSuccess: (saved) => {
      toast.success(
        saved.status === 'posted'
          ? `Journal ${saved.number} posted`
          : `Sent to ${saved.approval?.approverName ?? 'the approver'}`,
      )
      onDone()
      onClose()
    },
    onError: (error) => {
      key.current = newId()
      setProblem(problemMessage(error))
    },
  })
  const send = (event: FormEvent) => {
    event.preventDefault()
    if (!owner && !approver) return setProblem('Pick who approves.')
    submit.mutate()
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={owner ? 'Post this journal?' : 'Submit for approval'}
      description={
        owner
          ? `${journal.memo} · ${naira(journal.totals.debit)}. It posts now, self-approved by the owner.`
          : `${journal.memo} · ${naira(journal.totals.debit)}. It posts when they approve.`
      }
      footer={
        <>
          <Button onClick={onClose} disabled={submit.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={submit.isPending}>
            {owner ? 'Post' : 'Submit for approval'}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={send} noValidate className="flex flex-col gap-4">
        {owner ? null : (
          <ApproverField
            entityId={company.id}
            journalId={journal.id}
            value={approver}
            onChange={setApprover}
          />
        )}
        {problem ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
            {problem}
          </p>
        ) : null}
      </form>
    </Dialog>
  )
}

function ReverseDialog({
  journal,
  company,
  owner,
  onClose,
  onDone,
}: {
  journal: JournalDetail
  company: LedgerCompany
  owner: boolean
  onClose: () => void
  onDone: (id: string) => void
}) {
  const formId = useId()
  const key = useRef(newId())
  const [date, setDate] = useState(company.latestDate)
  const [reason, setReason] = useState('')
  const [approver, setApprover] = useState('')
  const [problem, setProblem] = useState<string>()
  const reverse = useMutation({
    mutationFn: () =>
      api.ledger.reverseJournal({
        id: journal.id,
        date,
        reason: reason.trim(),
        ...(owner ? {} : { approverMemberId: approver }),
        idempotencyKey: key.current,
      }),
    onSuccess: (saved) => {
      toast.success(
        saved.status === 'posted'
          ? `Reversal ${saved.number} posted`
          : `Reversal sent to ${saved.approval?.approverName ?? 'the approver'}`,
      )
      onDone(saved.id)
      onClose()
    },
    onError: (error) => {
      key.current = newId()
      setProblem(problemMessage(error))
    },
  })
  const send = (event: FormEvent) => {
    event.preventDefault()
    if (reason.trim().length < 3) return setProblem('Say why it is reversed.')
    if (!owner && !approver) return setProblem('Pick who approves.')
    reverse.mutate()
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Reverse ${journal.number ?? 'this journal'}?`}
      description={
        owner
          ? "A reversing journal swaps every line's sides. It posts now, self-approved by the owner; the original stays as it was."
          : "A reversing journal swaps every line's sides. It posts when it is approved; the original stays as it was."
      }
      footer={
        <>
          <Button onClick={onClose} disabled={reverse.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={reverse.isPending}>
            Reverse
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={send} noValidate className="flex flex-col gap-4">
        <Field
          label="Date of the reversal"
          type="date"
          value={date}
          max={company.latestDate}
          onChange={(event) => setDate(event.target.value)}
          hint="In an open month."
          className="h-11 lg:h-9"
        />
        <Field
          label="Reason"
          value={reason}
          maxLength={500}
          onChange={(event) => setReason(event.target.value)}
          hint="Recorded with your name."
          className="h-11 lg:h-9"
        />
        {owner ? null : (
          <ApproverField entityId={company.id} value={approver} onChange={setApprover} />
        )}
        {problem ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
            {problem}
          </p>
        ) : null}
      </form>
    </Dialog>
  )
}

function DiscardDialog({
  journal,
  onClose,
  onDone,
}: {
  journal: JournalDetail
  onClose: () => void
  onDone: () => void
}) {
  const discard = useMutation({
    mutationFn: () => api.ledger.discardJournal({ id: journal.id, version: journal.version }),
    onSuccess: () => {
      toast.success('Draft discarded')
      onDone()
      onClose()
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  return (
    <Dialog
      open
      onClose={onClose}
      title="Discard this draft?"
      description={`${journal.memo}. A discarded draft can't be brought back.`}
      footer={
        <>
          <Button onClick={onClose} disabled={discard.isPending}>
            Keep it
          </Button>
          <Button variant="danger" loading={discard.isPending} onClick={() => discard.mutate()}>
            Discard draft
          </Button>
        </>
      }
    >
      <span />
    </Dialog>
  )
}
