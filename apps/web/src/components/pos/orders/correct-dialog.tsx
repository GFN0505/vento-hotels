// Void a sent item, or comp an item (Stage 3 brick 4, design #22 ApprovalPOS, spec:
// docs/specs/stage-3-voids-and-comps.md): the reason first, then, for someone without the
// permission, the approving manager and their PIN on this tablet. Online the PIN is checked by the
// server (an approval of kind pos_void or pos_comp); offline the tablet checks it against the
// verifiers it saved and the server checks the approver again when it syncs. The F&B manager and the
// GM act on their own permission with no PIN (plan ⚑ 6). The person stays signed in throughout.
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  COMP_LABELS,
  COMP_REASONS,
  type CompReason,
  firstNameOf,
  newId,
  offlineApprovalBinding,
  PIN_LENGTH,
  type PosCheckLine,
  totalWords,
  VOID_SENT_LABELS,
  VOID_SENT_REASONS,
  type VoidSentReason,
  wrongPinMessage,
} from '@vento/shared'
import { ShieldCheck } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { PinPad } from '@/components/ui/pin-pad'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { errorCode, problemMessage } from '@/lib/errors'
import { initials } from '@/lib/team'
import { useOnline } from '@/offline/connection'
import { checkPinOffline } from './offline-pin'
import { lineDetail } from './order-model'
import type { Approval } from './use-pos'

export type Correction = 'void' | 'comp'
type Reason = VoidSentReason | CompReason

type Props = {
  kind: Correction
  line: PosCheckLine
  propertyId: string
  checkId: string
  // The person has pos.void_after_send: no PIN (⚑ 6).
  own: boolean
  userName: string
  onClose: () => void
  onDone: (reason: Reason, note: string | undefined, approval: Approval) => Promise<void>
}

export function CorrectDialog({
  kind,
  line,
  propertyId,
  checkId,
  own,
  userName,
  onClose,
  onDone,
}: Props) {
  const online = useOnline()
  const noteId = useId()
  const reasons = kind === 'void' ? VOID_SENT_REASONS : COMP_REASONS
  const labels: Record<string, string> = kind === 'void' ? VOID_SENT_LABELS : COMP_LABELS
  const [reason, setReason] = useState<Reason>()
  const [note, setNote] = useState('')
  const [picked, setPicked] = useState<string>()
  const [pin, setPin] = useState('')
  const [shake, setShake] = useState(0)
  const [problem, setProblem] = useState<{ message: string; locked?: boolean }>()
  const [busy, setBusy] = useState(false)
  const key = useRef(newId())
  const approvers = useQuery({
    ...orpc.pos.approvers.queryOptions({ input: { propertyId } }),
    enabled: !own,
    retry: false,
  })
  const approveHere = useMutation(orpc.approvals.approveHere.mutationOptions())
  const people = approvers.data?.approvers ?? []
  const approver =
    people.find((p) => p.memberId === picked) ?? (people.length === 1 ? people[0] : undefined)
  const verb = kind === 'void' ? 'Void' : 'Comp'
  const noteText = reason === 'other' || note.trim() ? note.trim() || undefined : undefined

  const ready = () => {
    if (!reason) {
      setProblem({ message: 'Pick a reason.' })
      return false
    }
    if (reason === 'other' && note.trim().length < 3) {
      setProblem({ message: 'Say why in a few words.' })
      return false
    }
    return true
  }

  const finish = async (approval: Approval) => {
    if (!reason) return
    setBusy(true)
    await onDone(reason, noteText, approval)
  }

  const approve = async () => {
    if (!ready() || !reason || !approver || pin.length !== PIN_LENGTH || busy) return
    setProblem(undefined)
    if (!online) {
      // The command's key is made here: the proof is bound to it, the line, the reason and value.
      const idempotencyKey = newId()
      const binding = offlineApprovalBinding({
        checkId,
        lineId: line.id,
        kind: kind === 'void' ? 'pos_void' : 'pos_comp',
        reason,
        value: line.comp?.value ?? line.lineTotal,
        idempotencyKey,
      })
      const checked = await checkPinOffline(approver, pin, binding)
      if (checked.ok) {
        return finish({
          offlineApproverId: approver.memberId,
          offlinePinProof: checked.proof,
          idempotencyKey,
        })
      }
      setPin('')
      setShake((n) => n + 1)
      setProblem(
        checked.locked
          ? {
              message: `${firstNameOf(approver.name)}'s PIN is locked on this tablet for 15 minutes.`,
              locked: true,
            }
          : { message: wrongPinMessage(checked.triesLeft) },
      )
      return
    }
    try {
      const approval = await approveHere.mutateAsync({
        kind: kind === 'void' ? 'pos_void' : 'pos_comp',
        pos: {
          propertyId,
          checkId,
          lineId: line.id,
          reason,
          ...(noteText ? { note: noteText } : {}),
        },
        idempotencyKey: key.current,
        approverMemberId: approver.memberId,
        pin,
      })
      await finish({ approvalId: approval.id })
    } catch (error) {
      const code = errorCode(error)
      key.current = newId()
      setPin('')
      setShake((n) => n + 1)
      setProblem({
        message: problemMessage(error),
        locked: code === 'PIN_LOCKED' || code === 'PIN_NEEDS_RESET',
      })
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`${verb} ${line.name}? Why?`}
      description={`${line.quantity} × ${line.name} · ${lineDetail(line)} · ${totalWords(line.lineTotal)}`}
      className={own ? '' : 'max-w-[860px]'}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-text-3">
            {own
              ? 'Recorded with your name. The owner sees it in the next report.'
              : `Logged with both names, the reason and this tablet. ${firstNameOf(userName)} stays signed in.`}
          </span>
          <div className="flex gap-2">
            <Button size="xl" onClick={onClose}>
              Keep it
            </Button>
            {own ? (
              <Button
                size="xl"
                variant="primary"
                loading={busy}
                onClick={() => {
                  if (ready()) void finish({})
                }}
              >
                {verb} {line.name}
              </Button>
            ) : null}
          </div>
        </div>
      }
    >
      <div className={cn('grid gap-5', !own && 'md:grid-cols-[minmax(0,1fr)_280px]')}>
        <div className="flex min-w-0 flex-col gap-4">
          {kind === 'void' ? (
            <p className="text-sm text-text-2">
              It's with the kitchen. A VOID ticket goes there so they stop it.
            </p>
          ) : (
            <p className="text-sm text-text-2">
              It stays on the check at ₦0.00. Its menu price is recorded as the comp.
            </p>
          )}
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1.5 text-sm font-medium text-text-2">Reason</legend>
            <div className="flex flex-wrap gap-2">
              {reasons.map((value) => (
                <label
                  key={value}
                  className={cn(
                    'relative flex h-12 cursor-pointer items-center rounded-full border border-border-strong bg-surface px-4 font-medium',
                    'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring',
                    reason === value && 'border-pri bg-pri-soft text-pri-ink',
                  )}
                >
                  <input
                    type="radio"
                    name="reason"
                    checked={reason === value}
                    onChange={() => {
                      setReason(value)
                      setProblem(undefined)
                    }}
                    className="absolute inset-0 cursor-pointer opacity-0"
                  />
                  {labels[value]}
                </label>
              ))}
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={noteId} className="text-sm font-medium text-text-2">
                {reason === 'other' ? 'Why' : 'Note (optional)'}
              </label>
              <input
                id={noteId}
                value={note}
                maxLength={200}
                onChange={(event) => {
                  setNote(event.target.value)
                  setProblem(undefined)
                }}
                className="h-12 rounded-sm border border-input bg-surface px-3 text-base"
              />
            </div>
          </fieldset>
          {own ? (
            <p role="alert" className="min-h-5 text-sm text-ro">
              {problem?.message ?? ''}
            </p>
          ) : approvers.isPending ? (
            <span
              role="status"
              aria-label="Checking who can approve"
              className="h-11 animate-pulse rounded-sm bg-surface-2"
            />
          ) : approvers.isError ? (
            <p role="alert" className="rounded-sm bg-am-bg px-3 py-2 text-am">
              {problemMessage(approvers.error)}
            </p>
          ) : people.length === 0 ? (
            <p role="alert" className="rounded-sm bg-am-bg px-3 py-2 text-am">
              No F&B manager or GM with a PIN can approve this here. Ask your GM to set one.
            </p>
          ) : (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1.5 text-sm font-medium text-text-2">Approving manager</legend>
              <div className="flex flex-wrap gap-2">
                {people.map((person) => {
                  const on = approver?.memberId === person.memberId
                  return (
                    <label
                      key={person.memberId}
                      className={cn(
                        'inline-flex min-h-11 max-w-full cursor-pointer items-center gap-2 rounded-full border py-1 pr-3.5 pl-1.5 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                        on
                          ? 'border-pri bg-pri-soft font-medium text-pri-ink'
                          : 'border-border bg-surface hover:bg-surface-2',
                      )}
                    >
                      <input
                        type="radio"
                        name="approver"
                        className="sr-only"
                        checked={on}
                        onChange={() => {
                          setPicked(person.memberId)
                          setPin('')
                          setProblem(undefined)
                        }}
                      />
                      <span
                        aria-hidden="true"
                        className="grid size-8 flex-none place-items-center rounded-full bg-surface-3 text-xs font-semibold text-text-2"
                      >
                        {initials(person.name)}
                      </span>
                      <span className="truncate">
                        {person.name} · {person.role}
                      </span>
                    </label>
                  )
                })}
              </div>
            </fieldset>
          )}
        </div>
        {own ? null : (
          <div className="flex flex-col items-center gap-3 rounded-sm border border-border bg-surface-2 p-4">
            <span className="text-center font-semibold">
              {approver ? `${firstNameOf(approver.name)}, enter your PIN` : 'Pick who approves'}
            </span>
            <PinPad
              size="md"
              length={pin.length}
              shake={shake}
              error={Boolean(problem)}
              disabled={!approver || busy || Boolean(problem?.locked)}
              onDigit={(digit) => {
                setProblem(undefined)
                setPin((value) => (value.length < PIN_LENGTH ? value + digit : value))
              }}
              onErase={() => setPin((value) => value.slice(0, -1))}
              onEnter={() => void approve()}
            />
            <p role="alert" className="min-h-5 text-center text-sm text-ro">
              {problem?.message ?? ''}
            </p>
            <Button
              variant="primary"
              size="xl"
              className="w-full"
              disabled={!approver || pin.length !== PIN_LENGTH || Boolean(problem?.locked)}
              loading={busy || approveHere.isPending}
              onClick={() => void approve()}
            >
              <ShieldCheck className="size-4" aria-hidden="true" />
              Approve {kind === 'void' ? 'void' : 'comp'}
            </Button>
          </div>
        )}
      </div>
    </Dialog>
  )
}
