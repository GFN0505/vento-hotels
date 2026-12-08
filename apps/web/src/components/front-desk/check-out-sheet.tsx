// Check out (design #7's aside as steps; spec "Check-out"): Room nights (what posts now, until night
// audit exists), Settle (each folio's balance after them, with Take payment, Refund and the transfer
// confirmations inline), then Check out Room 405. A settled stay opens on the last step (2 clicks).
// Leaving early says which nights are released. A company folio settles to its city ledger in the
// same check-out (brick 12): Settle to Acme Energy Ltd is chosen by default, with the credit line,
// an LPO number, and over the limit a reason and a manager's approval; the last step then offers
// Print invoice and Print folio. Needs a connection.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  type CheckedOut,
  dec,
  type FolioLetter,
  formatRateDate,
  newId,
  toAmount,
} from '@vento/shared'
import { AlertTriangle, CircleCheck } from 'lucide-react'
import { useCallback, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ApprovalPrompt } from '@/components/approvals/approval-prompt'
import { ConfirmTransferDialog } from '@/components/folio/confirm-transfer-dialog'
import { naira } from '@/components/folio/format'
import { RefundDialog } from '@/components/folio/refund-dialog'
import { TakePaymentDialog } from '@/components/folio/take-payment-dialog'
import { useCreditApproval } from '@/components/folio/use-credit-approval'
import { useFolioWatch } from '@/components/folio/use-folio-watch'
import { useLeaveGuard } from '@/components/shell/property-context'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { CheckedOutStep } from './checked-out-step'
import { SettleCompanyRow } from './settle-company-row'
import { checkedOutToast, REASON_MIN, settleButton } from './settle-model'

type Props = { stayId: string; onClose: () => void; onDone?: () => void }

type Inner =
  | { kind: 'take'; letter: FolioLetter; balance: string }
  | { kind: 'refund'; folioId: string; credit: string }
  | {
      kind: 'confirm'
      payment: {
        paymentId: string
        amount: string
        reference: string | null
        byName: string
        businessDate: string
        byMemberId: string | null
      }
    }
  | null

const dayList = (dates: readonly string[]) =>
  dates.map((d) => formatRateDate(d, false).replace(/ \w+$/, '')).join(', ')

export function CheckOutSheet({ stayId, onClose, onDone }: Props) {
  const online = useOnline()
  const me = useMe()
  const client = useQueryClient()
  const started = useRef(Date.now())
  const key = useRef(newId())
  const prep = useQuery({
    ...orpc.checkOut.prepare.queryOptions({ input: { stayId } }),
    staleTime: 0,
  })
  // A transfer confirmed from a manager's phone: the background watch reloads the sheet.
  useFolioWatch(stayId, Boolean(prep.data?.unconfirmed.length), () => void prep.refetch())
  const out = useMutation(orpc.checkOut.checkOut.mutationOptions())
  const [inner, setInner] = useState<Inner>(null)
  const [problem, setProblem] = useState<string>()
  // The company folio's settlement (brick 12): chosen by default when offered.
  const [settling, setSettling] = useState(true)
  const [lpo, setLpo] = useState('')
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState<string>()
  const [prompt, setPrompt] = useState(false)
  const [done, setDone] = useState<CheckedOut>()
  const approval = useCreditApproval()
  // The hotel switch withdraws a request still out ("Your request to Tunde is cancelled.").
  const withdraw = useRef(approval.withdraw)
  withdraw.current = approval.withdraw
  useLeaveGuard(
    useCallback((proceed: () => void) => {
      withdraw.current()
      proceed()
    }, []),
  )
  const data = prep.data
  const company = data?.folios.find((f) => f.cityLedger)
  const option = company?.cityLedger ?? null
  const owed = company ? dec(company.balance).greaterThan(0) : false
  const settlingNow = Boolean(option?.available && owed && settling)
  // Not settling a company folio that is offered: it has to be paid like any other.
  const unpaid =
    company && option?.available && owed && !settling
      ? `Folio ${company.letter} still has ${naira(company.balance)} to pay.`
      : null
  const ready = Boolean(data && data.blockers.length === 0 && !unpaid)
  const button = settleButton({
    settling: settlingNow,
    check: option?.check ?? null,
    reason,
    asked: approval.asked,
    roomNumber: data?.stay.roomNumber ?? null,
  })

  const finish = (result: CheckedOut) => {
    approval.used()
    toast.success(checkedOutToast(result))
    for (const k of [
      orpc.frontDesk.key(),
      orpc.folios.key(),
      orpc.tapeChart.key(),
      orpc.corporate.key(),
    ])
      void client.invalidateQueries({ queryKey: k })
    // A company invoice: the last step offers Print invoice and Print folio.
    if (result.invoice) return setDone(result)
    onDone?.()
    onClose()
  }

  const submit = async (approvalId?: string) => {
    if (!data || !ready || out.isPending) return
    setProblem(undefined)
    try {
      const result = await out.mutateAsync({
        idempotencyKey: key.current,
        stayId,
        version: data.stay.version,
        durationSeconds: Math.round((Date.now() - started.current) / 1000),
        ...(settlingNow && company?.id
          ? {
              cityLedger: {
                folioId: company.id,
                ...(lpo.trim() ? { lpoNumber: lpo.trim() } : {}),
                ...(option?.check?.over && reason.trim() ? { reason: reason.trim() } : {}),
                ...(approvalId ? { approvalId } : {}),
              },
            }
          : {}),
      })
      finish(result)
    } catch (error) {
      const code = errorCode(error)
      // The server's check decides: over the limit since the sheet opened, ask with a reason.
      if (code === 'CREDIT_LIMIT_EXCEEDED' || code === 'CREDIT_REASON_REQUIRED') {
        key.current = newId()
      }
      setProblem(problemMessage(error))
      void prep.refetch()
    }
  }

  const press = () => {
    if (button.blocked) {
      setReasonError(
        option?.check?.over && reason.trim().length < REASON_MIN ? button.blocked : undefined,
      )
      if (!option?.check?.over || reason.trim().length >= REASON_MIN) setProblem(button.blocked)
      return
    }
    if (button.action === 'ask') return setPrompt(true)
    if (button.action === 'check_out')
      void submit(approval.asked?.status === 'approved' ? approval.asked.id : undefined)
  }

  const stay = data?.stay
  const title = stay
    ? `Check out · ${stay.guestName}${stay.roomNumber ? ` · Room ${stay.roomNumber}` : ''}`
    : 'Check out'
  return (
    <Sheet
      open
      onClose={() => {
        approval.withdraw()
        if (done) onDone?.()
        onClose()
      }}
      title={title}
      description={
        stay
          ? `${formatRateDate(stay.arrival, false)}–${formatRateDate(stay.departure)} · ${stay.nights} ${stay.nights === 1 ? 'night' : 'nights'}`
          : undefined
      }
      footer={
        done ? (
          <div className="flex w-full justify-end">
            <Button
              variant="primary"
              className="max-lg:h-11"
              onClick={() => {
                onDone?.()
                onClose()
              }}
            >
              Done
            </Button>
          </div>
        ) : (
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            {!online ? (
              <span className="text-sm text-text-3">
                Check-out needs a connection to settle the final balance.
              </span>
            ) : null}
            <Button
              className="max-lg:h-11"
              onClick={() => {
                approval.withdraw()
                onClose()
              }}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              className="max-lg:h-11"
              disabled={!ready || !online || button.action === 'wait'}
              loading={out.isPending}
              aria-keyshortcuts="Enter"
              onClick={press}
            >
              {button.label}
            </Button>
          </div>
        )
      }
    >
      {done ? (
        <CheckedOutStep done={done} stayId={stayId} online={online} />
      ) : prep.isPending ? (
        <span
          role="status"
          aria-label="Getting the bill ready"
          className="block h-48 animate-pulse rounded-sm bg-surface-2"
        />
      ) : !data ? (
        <p role="alert" className="text-ro">
          {problemMessage(prep.error)}
        </p>
      ) : (
        <ol className="flex flex-col gap-5">
          {problem ? (
            <li role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
              {problem}
            </li>
          ) : null}
          <li className="flex flex-col gap-2">
            <h3 className="font-semibold">1 · Room nights</h3>
            {data.nights.length ? (
              <p className="num text-sm text-text-2">
                {data.nights.length} {data.nights.length === 1 ? 'night' : 'nights'} to post:{' '}
                {dayList(data.nights.map((n) => n.date))}{' '}
                {formatRateDate(data.nights[data.nights.length - 1]?.date ?? '', false).replace(
                  /^\d+ /,
                  '',
                )}{' '}
                · <strong className="text-text">{naira(data.nightsTotal)}</strong> · to Folio{' '}
                {data.stay.roomNightsFolio}
                {data.stay.roomNightsFolio === 'B' && data.stay.billTo
                  ? ` · ${data.stay.billTo.name}`
                  : ''}
              </p>
            ) : (
              <p className="text-sm text-text-2">Every night is already posted.</p>
            )}
            {data.early ? (
              <p className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
                Leaving early: {dayList(data.early.released)}{' '}
                {formatRateDate(
                  data.early.released[data.early.released.length - 1] ?? '',
                  false,
                ).replace(/^\d+ /, '')}{' '}
                will be released.
                {data.early.penalty
                  ? ` ${data.early.penalty.label} ${naira(data.early.penalty.amount)} posts to Folio A.`
                  : ''}
              </p>
            ) : null}
          </li>
          <li className="flex flex-col gap-2">
            <h3 className="font-semibold">2 · Settle</h3>
            <ul className="flex flex-col divide-y divide-border rounded-sm ring-1 ring-border">
              {data.folios.map((folio) => {
                const balance = dec(folio.balance)
                return (
                  <li key={folio.letter} className="flex flex-col gap-2 px-3 py-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">{folio.label}</span>
                      <span
                        className={`num font-semibold ${balance.isZero() ? 'text-em' : balance.isNegative() ? '' : 'text-ro'}`}
                      >
                        {balance.isZero()
                          ? 'Settled'
                          : balance.isNegative()
                            ? `Credit ${naira(toAmount(balance.abs()))}`
                            : naira(folio.balance)}
                      </span>
                    </div>
                    {folio.unconfirmed.map((u) => (
                      <div
                        key={u.paymentId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-sm bg-am-bg px-2.5 py-1.5 text-sm text-am"
                      >
                        <span className="num">
                          {naira(u.amount)} transfer{u.reference ? ` · ref ${u.reference}` : ''} ·
                          Not confirmed in the bank yet
                        </span>
                        <Button
                          size="sm"
                          className="max-lg:h-11"
                          disabled={!online}
                          onClick={() => setInner({ kind: 'confirm', payment: u })}
                        >
                          {me.can('payment.confirm_transfer') && u.byMemberId !== me.data?.member.id
                            ? 'Confirm received'
                            : 'Ask to confirm'}
                        </Button>
                      </div>
                    ))}
                    {folio.cityLedger && balance.greaterThan(0) ? (
                      <SettleCompanyRow
                        option={folio.cityLedger}
                        settling={settling}
                        onSettling={(on) => {
                          setSettling(on)
                          setProblem(undefined)
                        }}
                        lpo={lpo}
                        onLpo={setLpo}
                        reason={reason}
                        onReason={(next) => {
                          setReason(next)
                          setReasonError(undefined)
                        }}
                        reasonError={reasonError}
                        asked={approval.asked}
                      />
                    ) : null}
                    <div className="flex flex-wrap gap-2">
                      {balance.greaterThan(0) &&
                      me.can('payment.take') &&
                      !(folio.cityLedger?.available && settling) ? (
                        <Button
                          size="sm"
                          variant="primary"
                          className="max-lg:h-11"
                          onClick={() =>
                            setInner({ kind: 'take', letter: folio.letter, balance: folio.balance })
                          }
                        >
                          Take payment
                        </Button>
                      ) : null}
                      {balance.isNegative() && folio.id && me.can('payment.take') ? (
                        <Button
                          size="sm"
                          className="max-lg:h-11"
                          disabled={!online}
                          onClick={() =>
                            setInner({
                              kind: 'refund',
                              folioId: folio.id ?? '',
                              credit: toAmount(balance.abs()),
                            })
                          }
                        >
                          Refund the credit
                        </Button>
                      ) : null}
                    </div>
                  </li>
                )
              })}
            </ul>
          </li>
          <li className="flex flex-col gap-2">
            <h3 className="font-semibold">3 · Check out</h3>
            {data.blockers.length || unpaid ? (
              <ul className="flex flex-col gap-1">
                {[...data.blockers, ...(unpaid ? [unpaid] : [])].map((b) => (
                  <li key={b} className="flex items-start gap-2 text-sm text-am">
                    <AlertTriangle className="mt-0.5 size-4 flex-none" aria-hidden="true" />
                    {b}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="flex items-center gap-2 text-sm text-em">
                <CircleCheck className="size-4" aria-hidden="true" />
                {settlingNow && company
                  ? `${naira(company.balance)} goes to ${option?.check?.accountName ?? 'the company'}'s city ledger. The room turns dirty for housekeeping.`
                  : 'Every folio is at ₦0.00. The room turns dirty for housekeeping.'}
              </p>
            )}
            {data.unconfirmed.length ? (
              <StatusBadge tone="amber">Waiting for a transfer confirmation</StatusBadge>
            ) : null}
          </li>
        </ol>
      )}
      {prompt && data && company?.id ? (
        <ApprovalPrompt
          action={{
            kind: 'credit_limit',
            settlement: {
              idempotencyKey: approval.key,
              folioId: company.id,
              checkOut: true,
              reason: reason.trim(),
            },
          }}
          timeZone={data.hotel.timeZone}
          approveLabel="Approve and check out"
          onClose={() => setPrompt(false)}
          onApproved={(view) => {
            setPrompt(false)
            approval.hold(view)
            void submit(view.id)
          }}
          onSent={(view) => {
            setPrompt(false)
            approval.hold(view)
            toast.success(`Sent to ${view.approver?.name ?? 'the manager'}`)
          }}
        />
      ) : null}
      {inner?.kind === 'take' && data ? (
        <TakePaymentDialog
          stayId={stayId}
          letter={inner.letter}
          propertyId={data.hotel.id}
          businessDate={data.hotel.businessDate}
          balance={inner.balance}
          suggested={inner.balance}
          title={`Take payment · Folio ${inner.letter}`}
          context={`${data.stay.guestName}${data.stay.roomNumber ? ` · ${data.stay.roomNumber}` : ''}`}
          onClose={() => setInner(null)}
          onTaken={() => void prep.refetch()}
        />
      ) : null}
      {inner?.kind === 'refund' && data ? (
        <RefundDialog
          folioId={inner.folioId}
          number={data.stay.number}
          credit={inner.credit}
          payments={[]}
          timeZone={data.hotel.timeZone}
          onClose={() => {
            setInner(null)
            void prep.refetch()
          }}
        />
      ) : null}
      {inner?.kind === 'confirm' && data ? (
        <ConfirmTransferDialog
          payment={inner.payment}
          guestName={data.stay.guestName}
          mode={
            me.can('payment.confirm_transfer') && inner.payment.byMemberId !== me.data?.member.id
              ? 'confirm'
              : 'ask'
          }
          timeZone={data.hotel.timeZone}
          onClose={() => {
            setInner(null)
            void prep.refetch()
          }}
        />
      ) : null}
    </Sheet>
  )
}
