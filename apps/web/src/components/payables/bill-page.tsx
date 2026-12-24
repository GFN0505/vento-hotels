// One bill (spec: stage-5-suppliers-bills, "User flow" 2–4): who it's from, its lines and totals,
// where it stands (draft, waiting for someone, approved, part paid, paid or void) and its payments.
// The actions are the ones the person may take now: Edit and Discard a draft, Approve within their
// limit or Submit for approval above it, Record payment, Reverse a payment and Void bill, each
// reason-required where the spec says so.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  BILL_STATUS_LABELS,
  type BillDetail,
  type BillPayment,
  billDueWords,
  calendarDateIn,
  formatRate,
  LEDGER_DEPARTMENT_LABELS,
  newId,
  WHT_CATEGORY_LABELS,
  WHT_TO_VERIFY,
} from '@vento/shared'
import { ArrowLeft, Ban, CheckCircle2, Clock, Pencil, Send, Trash2, Wallet } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { PageHeader } from '@/components/ui/page-header'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { SelectField } from '@/components/ui/select-field'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { billBadge, longDate, naira, overLimitLine, shortDate } from './format'
import { ReceiptCard } from './receipt-card'
import type { BillSearch, OnSearch } from './search'

const BillSheet = lazy(() => import('./bill-sheet').then((m) => ({ default: m.BillSheet })))
const ReceiptBillSheet = lazy(() =>
  import('./receipt-bill-sheet').then((m) => ({ default: m.ReceiptBillSheet })),
)
const PaymentSheet = lazy(() =>
  import('./payment-sheet').then((m) => ({ default: m.PaymentSheet })),
)

type Props = { billId: string; search: BillSearch; onSearch: OnSearch<BillSearch> }

export function BillPage({ billId, search, onSearch }: Props) {
  const me = useMe()
  const canRead = me.can('bill.enter') || me.can('bill.approve') || me.can('bill.pay')
  const bill = useQuery({
    ...orpc.bills.get.queryOptions({ input: { billId } }),
    enabled: canRead,
    retry: (count, error) => errorCode(error) !== 'BILL_NOT_FOUND' && count < 2,
  })
  useScopedTitle(bill.data ? `Bill ${bill.data.supplierInvoiceNumber}` : 'Bill')

  if (me.isPending) return <RowsSkeleton rows={6} label="Loading the bill" />
  if (!canRead) {
    return <NoAccess what="bills" ask="Only finance, GMs and the storekeeper can see bills." />
  }
  if (bill.isPending) return <RowsSkeleton rows={6} label="Loading the bill" />
  if (!bill.data) {
    return (
      <div className="flex flex-col gap-3">
        <BackLink />
        {errorCode(bill.error) === 'BILL_NOT_FOUND' ? (
          <p className="font-medium">This bill doesn't exist or isn't at a hotel you work at.</p>
        ) : (
          <>
            <p className="font-medium">Couldn't load the bill.</p>
            <LoadError
              subject="this bill"
              onRetry={() => bill.refetch()}
              retrying={bill.isFetching}
            />
          </>
        )}
      </div>
    )
  }
  return <BillView bill={bill.data} search={search} onSearch={onSearch} />
}

function BackLink() {
  return (
    <Link
      to="/finance/bills"
      className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-medium text-text-2 hover:text-text lg:min-h-0"
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      Bills
    </Link>
  )
}

function BillView({
  bill,
  search,
  onSearch,
}: {
  bill: BillDetail
  search: BillSearch
  onSearch: OnSearch<BillSearch>
}) {
  const online = useOnline()
  const client = useQueryClient()
  const navigate = useNavigate()
  const [asking, setAsking] = useState<'void' | 'discard' | 'submit' | undefined>()
  const [reversing, setReversing] = useState<BillPayment>()
  const badge = billBadge(bill)
  const refresh = () => {
    void client.invalidateQueries({ queryKey: orpc.bills.key() })
    void client.invalidateQueries({ queryKey: orpc.suppliers.key() })
  }

  const approve = useMutation({
    mutationFn: () => api.bills.approve({ billId: bill.id, version: bill.version }),
    onSuccess: () => {
      refresh()
      toast.success('Bill approved and posted')
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  const voidBill = useMutation({
    mutationFn: (reason: string) => api.bills.void({ billId: bill.id, reason }),
    onSuccess: () => {
      refresh()
      setAsking(undefined)
      toast.success('Bill void')
    },
  })
  const discard = useMutation({
    mutationFn: () => api.bills.discard({ billId: bill.id }),
    onSuccess: () => {
      refresh()
      toast.success('Draft discarded')
      void navigate({ to: '/finance/bills' })
    },
  })
  const reverse = useMutation({
    mutationFn: ({ paymentId, reason }: { paymentId: string; reason: string }) =>
      api.bills.reversePayment({ paymentId, reason, idempotencyKey: newId() }),
    onSuccess: () => {
      refresh()
      setReversing(undefined)
      toast.success('Payment reversed')
    },
  })

  const disabled = !online
  const title = online ? undefined : 'Changes need a connection.'
  const actions = (
    <>
      {bill.can.edit ? (
        <Button
          size="lg"
          className="max-lg:h-11"
          disabled={disabled}
          title={title}
          onClick={() => onSearch({ sheet: 'edit' }, { push: true })}
        >
          <Pencil className="size-4" aria-hidden="true" />
          Edit
        </Button>
      ) : null}
      {bill.can.edit ? (
        <Button
          variant="danger"
          size="lg"
          className="max-lg:h-11"
          disabled={disabled}
          title={title}
          onClick={() => setAsking('discard')}
        >
          <Trash2 className="size-4" aria-hidden="true" />
          Discard
        </Button>
      ) : null}
      {bill.can.void && bill.status !== 'draft' ? (
        <Button
          variant="danger"
          size="lg"
          className="max-lg:h-11"
          disabled={disabled}
          title={title}
          onClick={() => setAsking('void')}
        >
          <Ban className="size-4" aria-hidden="true" />
          Void bill
        </Button>
      ) : null}
      {bill.can.submit ? (
        <Button
          variant="primary"
          size="lg"
          className="max-lg:h-11"
          disabled={disabled}
          title={title}
          onClick={() => setAsking('submit')}
        >
          <Send className="size-4" aria-hidden="true" />
          Submit for approval
        </Button>
      ) : null}
      {bill.can.approve ? (
        <Button
          variant="primary"
          size="lg"
          className="max-lg:h-11"
          disabled={disabled}
          title={title}
          loading={approve.isPending}
          onClick={() => approve.mutate()}
        >
          <CheckCircle2 className="size-4" aria-hidden="true" />
          Approve
        </Button>
      ) : null}
      {bill.can.pay ? (
        <Button
          variant="primary"
          size="lg"
          className="max-lg:h-11"
          disabled={disabled}
          title={title}
          onClick={() => onSearch({ sheet: 'pay' }, { push: true })}
        >
          <Wallet className="size-4" aria-hidden="true" />
          Record payment
        </Button>
      ) : null}
    </>
  )

  return (
    <div className="flex flex-col gap-5">
      <BackLink />
      <PageHeader
        title={`${bill.supplierName} · ${bill.supplierInvoiceNumber}`}
        badge={<StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>}
        description={
          <span className="num">
            {[
              bill.hotelName,
              bill.companyName,
              `Bill date ${shortDate(bill.billDate)}`,
              bill.status === 'approved' || bill.status === 'part_paid'
                ? billDueWords(bill.dueDate, calendarDateIn('Africa/Lagos'))
                : `Due ${shortDate(bill.dueDate)}`,
            ].join(' · ')}
          </span>
        }
        actions={actions}
      />
      <Notices bill={bill} />
      {bill.receipt ? <ReceiptCard bill={bill} /> : null}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="overflow-hidden">
          <h2 className="border-b border-border px-5 py-3 font-semibold">Lines</h2>
          <ul className="divide-y divide-border">
            {bill.lines.map((line) => (
              <li
                key={line.lineNo}
                className="flex flex-wrap items-start gap-x-4 gap-y-1 px-5 py-3"
              >
                <span className="min-w-0 grow">
                  <span className="block font-medium">{line.description}</span>
                  <span className="block text-sm text-text-2">
                    {[
                      line.accountLabel,
                      line.department ? LEDGER_DEPARTMENT_LABELS[line.department] : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <span className="num font-medium whitespace-nowrap">{naira(line.amount)}</span>
              </li>
            ))}
          </ul>
          <dl className="num flex flex-col gap-1 border-t border-border bg-surface-2 px-5 py-3">
            <div className="flex justify-between gap-3 text-text-2">
              <dt>Lines</dt>
              <dd>{naira(bill.subtotal)}</dd>
            </div>
            <div className="flex justify-between gap-3 text-text-2">
              <dt>Input VAT</dt>
              <dd>{naira(bill.inputVat)}</dd>
            </div>
            <div className="flex justify-between gap-3 font-semibold">
              <dt>Total</dt>
              <dd>{naira(bill.total)}</dd>
            </div>
          </dl>
        </Card>
        <Card className="flex flex-col gap-3 p-5">
          <h2 className="font-semibold">Where it stands</h2>
          <dl className="flex flex-col gap-2 text-sm">
            <Fact label="Status" value={BILL_STATUS_LABELS[bill.status]} />
            <Fact label="Still to pay" value={naira(bill.open)} strong />
            <Fact label="Entered by" value={bill.enteredByName} />
            {bill.approvedByName ? <Fact label="Approved by" value={bill.approvedByName} /> : null}
            {bill.journalNumber ? <Fact label="Journal" value={bill.journalNumber} /> : null}
            <Fact
              label="WHT"
              value={
                bill.wht
                  ? `${formatRate(bill.wht.rate)} · ${WHT_CATEGORY_LABELS[bill.supplier.whtCategory].toLowerCase()}${bill.wht.withoutTin ? ' (no TIN)' : ''}`
                  : 'No WHT'
              }
            />
          </dl>
          {bill.wht?.toVerify ? (
            <p className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">{WHT_TO_VERIFY}</p>
          ) : null}
        </Card>
      </div>
      <Payments bill={bill} onReverse={setReversing} />
      {search.sheet === 'edit' && bill.can.edit ? (
        <Suspense fallback={null}>
          {bill.receipt ? (
            <ReceiptBillSheet bill={bill} onClose={() => onSearch({ sheet: undefined })} />
          ) : (
            <BillSheet bill={bill} onClose={() => onSearch({ sheet: undefined })} />
          )}
        </Suspense>
      ) : null}
      {search.sheet === 'pay' && bill.can.pay ? (
        <Suspense fallback={null}>
          <PaymentSheet bill={bill} onClose={() => onSearch({ sheet: undefined })} />
        </Suspense>
      ) : null}
      <ReasonDialog
        open={asking === 'void'}
        title={`Void ${bill.supplierInvoiceNumber}?`}
        description={
          bill.status === 'approved'
            ? "Its journal is reversed. It can't be paid or changed after this."
            : "It can't be approved or paid after this."
        }
        label="Reason"
        confirmLabel="Void bill"
        destructive
        maxLength={200}
        pending={voidBill.isPending}
        error={voidBill.error ? problemMessage(voidBill.error) : undefined}
        onConfirm={(reason) => voidBill.mutate(reason)}
        onClose={() => setAsking(undefined)}
      />
      <ReasonDialog
        open={Boolean(reversing)}
        title={reversing ? `Reverse the ${naira(reversing.gross)} payment?` : 'Reverse payment?'}
        description="Its journal is reversed and the bill is owed again."
        label="Reason"
        confirmLabel="Reverse payment"
        destructive
        maxLength={200}
        pending={reverse.isPending}
        error={reverse.error ? problemMessage(reverse.error) : undefined}
        onConfirm={(reason) => reversing && reverse.mutate({ paymentId: reversing.id, reason })}
        onClose={() => setReversing(undefined)}
      />
      <Dialog
        open={asking === 'discard'}
        onClose={() => setAsking(undefined)}
        title={`Discard the draft ${bill.supplierInvoiceNumber}?`}
        description="It was never approved, so nothing was posted."
        footer={
          <>
            <Button onClick={() => setAsking(undefined)} disabled={discard.isPending}>
              Keep it
            </Button>
            <Button variant="danger" loading={discard.isPending} onClick={() => discard.mutate()}>
              Discard draft
            </Button>
          </>
        }
      >
        {discard.error ? (
          <p role="alert" className="text-ro">
            {problemMessage(discard.error)}
          </p>
        ) : null}
      </Dialog>
      {asking === 'submit' ? (
        <SubmitDialog bill={bill} onClose={() => setAsking(undefined)} />
      ) : null}
    </div>
  )
}

function Fact({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-text-2">{label}</dt>
      <dd className={strong ? 'num text-right font-semibold' : 'num text-right'}>{value}</dd>
    </div>
  )
}

function Notices({ bill }: { bill: BillDetail }) {
  return (
    <>
      {bill.approval ? (
        <p className="flex items-center gap-2 rounded-lg bg-am-bg px-4 py-3 text-am">
          <Clock className="size-4 flex-none" aria-hidden="true" />
          Waiting for {bill.approval.approverName} to approve it in their approvals inbox.
        </p>
      ) : null}
      {bill.status === 'draft' && bill.enteredByMe && bill.can.submit && !bill.can.approve ? (
        <p className="rounded-lg bg-surface-2 px-4 py-3 text-text-2">
          You raised this bill, so someone else approves it.
        </p>
      ) : null}
      {bill.declined && bill.status === 'draft' ? (
        <p className="rounded-lg bg-ro-bg px-4 py-3 text-ro">
          Declined by {bill.declined.byName}: {bill.declined.comment}
        </p>
      ) : null}
      {bill.status === 'void' && bill.voidReason ? (
        <p className="rounded-lg bg-surface-2 px-4 py-3 text-text-2">
          Void{bill.voidedByName ? ` by ${bill.voidedByName}` : ''}: {bill.voidReason}
        </p>
      ) : null}
      {bill.supplier.archived ? (
        <p className="rounded-lg bg-surface-2 px-4 py-3 text-text-2">
          {bill.supplier.name} is archived. What's owed can still be paid.
        </p>
      ) : null}
    </>
  )
}

function Payments({
  bill,
  onReverse,
}: {
  bill: BillDetail
  onReverse: (payment: BillPayment) => void
}) {
  const online = useOnline()
  const canReverse = useMe().can('bill.pay')
  if (bill.payments.length === 0) return null
  return (
    <Card className="overflow-hidden">
      <h2 className="border-b border-border px-5 py-3 font-semibold">Payments</h2>
      <ul className="divide-y divide-border">
        {bill.payments.map((p) => (
          <li key={p.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 px-5 py-3">
            <span className="min-w-0 grow">
              <span className="num block font-medium">
                {naira(p.gross)} · {longDate(p.paidOn)} · {p.fromLabel}
              </span>
              <span className="num block text-sm text-text-2">
                {p.whtRate && p.whtCategory
                  ? `WHT ${naira(p.wht)} (${formatRate(p.whtRate)}, ${WHT_CATEGORY_LABELS[p.whtCategory].toLowerCase()}) · Net paid ${naira(p.net)}`
                  : `No WHT · Net paid ${naira(p.net)}`}
              </span>
              <span className="block text-sm text-text-3">
                {[`Ref ${p.reference}`, `by ${p.byName}`, p.journalNumber]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              {p.whtOverrideReason ? (
                <span className="block text-sm text-text-2">
                  WHT changed: {p.whtOverrideReason}
                </span>
              ) : null}
              {p.whtToVerify ? (
                <span className="block text-sm text-am">{WHT_TO_VERIFY}</span>
              ) : null}
              {p.reversed ? (
                <span className="block text-sm text-ro">
                  Reversed {shortDate(p.reversed.on)} by {p.reversed.byName}: {p.reversed.reason}
                </span>
              ) : null}
            </span>
            {p.reversed ? (
              <StatusBadge tone="slate">Reversed</StatusBadge>
            ) : canReverse ? (
              <Button
                variant="danger"
                size="sm"
                className="max-lg:h-11"
                disabled={!online}
                onClick={() => onReverse(p)}
              >
                Reverse payment
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  )
}

function SubmitDialog({ bill, onClose }: { bill: BillDetail; onClose: () => void }) {
  const owner = useMe().role === 'owner'
  const client = useQueryClient()
  const [approver, setApprover] = useState('')
  const [tried, setTried] = useState(false)
  const approvers = useQuery(
    orpc.bills.approvers.queryOptions({
      input: { propertyId: bill.propertyId, total: bill.total },
    }),
  )
  const submit = useMutation({
    mutationFn: () =>
      api.bills.submit({ billId: bill.id, approverMemberId: approver, idempotencyKey: newId() }),
    onSuccess: (saved) => {
      void client.invalidateQueries({ queryKey: orpc.bills.key() })
      toast.success(`Sent to ${saved.approval?.approverName ?? 'the approver'}`)
      onClose()
    },
  })
  const withoutPin = approvers.data?.withoutPin ?? []
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Submit ${bill.supplierInvoiceNumber} for approval?`}
      description={
        bill.enteredByMe && !owner
          ? 'You raised this bill, so someone else approves it.'
          : overLimitLine(bill.myLimit)
      }
      footer={
        <>
          <Button onClick={onClose} disabled={submit.isPending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={submit.isPending}
            onClick={() => {
              setTried(true)
              if (approver) submit.mutate()
            }}
          >
            Submit for approval
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {submit.error ? (
          <p role="alert" className="text-ro">
            {problemMessage(submit.error)}
          </p>
        ) : null}
        <SelectField
          label="Approver"
          value={approver}
          placeholder={approvers.isPending ? 'Loading…' : 'Pick who approves it'}
          error={tried && !approver ? 'Pick who approves it' : undefined}
          hint={
            withoutPin.length
              ? `${withoutPin.join(', ')} can't approve yet: no approval PIN set.`
              : `${naira(bill.total)} · they approve in their approvals inbox with their PIN.`
          }
          options={(approvers.data?.approvers ?? []).map((a) => ({
            value: a.memberId,
            label: `${a.name} · ${a.role}`,
          }))}
          onChange={(event) => setApprover(event.target.value)}
        />
      </div>
    </Dialog>
  )
}
