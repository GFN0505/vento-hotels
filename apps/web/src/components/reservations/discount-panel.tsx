// One discount panel for New reservation and the walk-in (tester's P2-4): Discount, Rate per night
// and Amount off stay, linked, with the member's limit, the over-limit notice, the reasons and a
// note. The parent keeps the discount; this only shows and edits it.
import {
  DISCOUNT_REASON_LABELS,
  DISCOUNT_REASONS,
  type DiscountKind,
  type DiscountReason,
  type StayQuote,
} from '@vento/shared'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { cn } from '@/lib/cn'
import { type DiscountLimits, limitWords } from './discount-limits'
import { discountWords, naira } from './format'
import type { DiscountDraft } from './new/booking-draft'
import {
  type LinkedFields,
  linkedFields,
  overLimitNotice,
  type Problems,
} from './new/booking-model'

export const EMPTY_DISCOUNT: DiscountDraft = {
  kind: 'percent',
  value: '',
  reason: undefined,
  reasonText: '',
  note: '',
}

type Props = {
  discount: DiscountDraft
  onChange: (next: DiscountDraft) => void
  onRemove: () => void
  quote: Pick<StayQuote, 'nights' | 'terms' | 'discount'>
  limits: DiscountLimits
  problems: Problems
  // Focus Discount when the panel was just opened by its button (L-5).
  autoFocus?: boolean
}

export function DiscountPanel({
  discount,
  onChange,
  onRemove,
  quote,
  limits,
  problems,
  autoFocus,
}: Props) {
  const planPrices = quote.nights.map((night) => night.planPrice)
  // The total waits for a reason, so the reason says so as soon as a value is typed (P2-4).
  // The three fields as typed; the ones not being typed in follow.
  const [typed, setTyped] = useState<LinkedFields>(() =>
    discount.value
      ? linkedFields(discount.kind, discount.value, planPrices)
      : { percent: '', rate: '', amount: '' },
  )
  const set = (patch: Partial<DiscountDraft>) => onChange({ ...discount, ...patch })
  const type = (kind: DiscountKind, value: string) => {
    setTyped(linkedFields(kind, value, planPrices))
    set({ kind, value })
  }
  const valueProblem = discount.value.trim() ? problems.value : undefined
  const invalid = (kind: DiscountKind) =>
    valueProblem && discount.kind === kind ? true : undefined
  const notice = valueProblem ? undefined : overLimitNotice(discount, quote, limits)
  const reasonProblem =
    problems.reason && discount.value.trim()
      ? `${problems.reason}. The price changes once it has one.`
      : undefined
  const first = quote.nights[0]
  const changed = first && first.soldPrice !== first.planPrice
  return (
    <section
      aria-label="Discount or change rate"
      className="flex flex-col gap-3 rounded-sm border border-border bg-surface p-3"
    >
      <h4 className="font-semibold">Discount or change rate</h4>
      <div className="grid grid-cols-2 gap-2">
        <Field
          label="Discount"
          id="discount-percent"
          inputMode="decimal"
          suffix="%"
          autoFocus={autoFocus}
          value={typed.percent}
          aria-invalid={invalid('percent')}
          aria-describedby={valueProblem ? 'discount-problem' : undefined}
          onChange={(event) => type('percent', event.target.value)}
          className="max-lg:h-11"
        />
        <Field
          label="Rate per night"
          inputMode="decimal"
          prefix="₦"
          value={typed.rate}
          aria-invalid={invalid('rate')}
          aria-describedby={valueProblem ? 'discount-problem' : undefined}
          onChange={(event) => type('rate', event.target.value)}
          className="max-lg:h-11"
        />
        <div className="col-span-2">
          <Field
            label="Amount off stay"
            id="discount-amount"
            inputMode="decimal"
            prefix="₦"
            value={typed.amount}
            aria-invalid={invalid('amount')}
            aria-describedby={valueProblem ? 'discount-problem' : undefined}
            onChange={(event) => type('amount', event.target.value)}
            className="max-lg:h-11"
          />
        </div>
      </div>
      {valueProblem ? (
        <p id="discount-problem" role="alert" className="text-sm text-ro">
          {valueProblem}
        </p>
      ) : notice ? (
        <p role="status" className="rounded-sm bg-am-bg px-2.5 py-1.5 text-sm text-am">
          {notice}
        </p>
      ) : null}
      <p className="text-sm text-text-3">{limitWords(limits)}</p>
      <fieldset className="flex flex-col gap-1.5" data-problem={reasonProblem ? true : undefined}>
        <legend className="mb-1.5 text-sm font-medium text-text-2">Reason</legend>
        <div className="flex flex-wrap gap-1.5">
          {DISCOUNT_REASONS.map((reason: DiscountReason) => (
            <label
              key={reason}
              className={cn(
                'relative inline-flex h-11 cursor-pointer items-center rounded-full border border-border-strong px-3 text-sm lg:h-8',
                'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring',
                discount.reason === reason && 'border-pri-line bg-pri-soft text-pri-ink',
              )}
            >
              <input
                type="radio"
                name="discount-reason"
                className="absolute inset-0 cursor-pointer opacity-0"
                checked={discount.reason === reason}
                onChange={() => set({ reason })}
              />
              {DISCOUNT_REASON_LABELS[reason]}
            </label>
          ))}
        </div>
        {reasonProblem ? <p className="text-sm text-ro">{reasonProblem}</p> : null}
      </fieldset>
      {discount.reason === 'other' ? (
        <Field
          label="Why"
          value={discount.reasonText}
          maxLength={200}
          error={problems.reasonText}
          onChange={(event) => set({ reasonText: event.target.value })}
          className="max-lg:h-11"
        />
      ) : null}
      <Field
        label="Note (optional)"
        value={discount.note}
        maxLength={500}
        onChange={(event) => set({ note: event.target.value })}
        className="max-lg:h-11"
      />
      <p className="text-sm text-text-3">
        Recorded with your name. This shows in the owner's daily report.
      </p>
      {changed && first ? (
        <p className="num text-sm font-medium">
          {quote.discount?.amountOff
            ? discountWords(quote.discount.percent, quote.discount.amountOff, quote.terms.planName)
            : `${naira(first.planPrice)} → ${naira(first.soldPrice)} a night · ${discountWords(quote.discount?.percent ?? '', null, quote.terms.planName)}`}
        </p>
      ) : null}
      <Button
        variant="ghost"
        className="self-start max-lg:h-11"
        onClick={() => {
          setTyped({ percent: '', rate: '', amount: '' })
          onRemove()
        }}
      >
        Remove discount
      </Button>
    </section>
  )
}
