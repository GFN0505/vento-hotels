// The company folio on the check-out sheet's Settle step (spec: "Settle to city ledger"): Settle to
// Acme Energy Ltd, chosen by default when offered, with the credit line and an optional LPO number;
// over the limit, the rose line and a reason. When it isn't offered, the row says why and the
// folio is paid like any other.
import { CREDIT_REASONS, type SettleOption } from '@vento/shared'
import { AlertTriangle } from 'lucide-react'
import { useId } from 'react'
import { ReasonPills } from '@/components/folio/reason-pills'
import { Checkbox } from '@/components/ui/checkbox'
import { Field } from '@/components/ui/field'
import { cn } from '@/lib/cn'
import { type Asked, creditLine, overLine } from './settle-model'

type Props = {
  option: SettleOption
  settling: boolean
  onSettling: (on: boolean) => void
  lpo: string
  onLpo: (lpo: string) => void
  reason: string
  onReason: (reason: string) => void
  reasonError: string | undefined
  asked: Asked | undefined
}

export function SettleCompanyRow(props: Props) {
  const { option, settling } = props
  const id = useId()
  const check = option.check
  if (!option.available || !check) {
    return option.blocked ? (
      <p className="flex items-start gap-2 rounded-sm bg-am-bg px-2.5 py-1.5 text-sm text-am">
        <AlertTriangle className="mt-0.5 size-4 flex-none" aria-hidden="true" />
        {option.blocked}
      </p>
    ) : null
  }
  const over = overLine(check)
  return (
    <div
      className={cn(
        'flex flex-col gap-3 rounded-sm px-3 py-2.5 ring-1',
        // Tinted by the ring only: the hints inside keep their contrast on the surface.
        settling && over
          ? 'ring-2 ring-ro-dot/60'
          : settling
            ? 'ring-2 ring-pri-line'
            : 'ring-border',
      )}
    >
      <label htmlFor={id} className="flex cursor-pointer items-start gap-2.5">
        <Checkbox
          id={id}
          className="mt-0.5"
          checked={settling}
          onChange={(event) => props.onSettling(event.target.checked)}
        />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="font-medium">Settle to {check.accountName}</span>
          <span className="num text-sm text-text-2">
            {check.accountNumber} · the whole balance goes to its city ledger with an invoice
          </span>
        </span>
      </label>
      {settling ? (
        <>
          {over ? (
            <p role="alert" className="num text-sm font-medium text-ro">
              {over}
            </p>
          ) : (
            <p className="num text-sm text-text-2">{creditLine(check)}</p>
          )}
          <Field
            label="LPO number (optional)"
            maxLength={30}
            value={props.lpo}
            autoComplete="off"
            hint="Printed on the invoice"
            onChange={(event) => props.onLpo(event.target.value)}
            className="max-lg:h-11"
          />
          {over ? (
            <ReasonPills
              label="Reason"
              reasons={CREDIT_REASONS.filter((reason) => reason !== 'Other')}
              value={props.reason}
              onChange={props.onReason}
              error={props.reasonError}
            />
          ) : null}
          {props.asked ? (
            <p role="status" className="text-sm text-text-2">
              {props.asked.status === 'approved'
                ? `${props.asked.approverName} approved the settlement.`
                : `Waiting for ${props.asked.approverName} to approve.`}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
