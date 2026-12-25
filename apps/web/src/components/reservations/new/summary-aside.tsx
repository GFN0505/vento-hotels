// The summary beside steps 2–4 (design: NewReservation's aside): nights, the room part, tax lines in
// bill order, total, deposit due, cancellation and, for a foreign guest, the equivalent in their
// currency. On Room & rate it also holds Change rate: Discount, Rate per night and Amount off stay,
// linked, with a reason (spec: "Discounts"; stage-6-stay-amount-off.md).
import type { UseQueryResult } from '@tanstack/react-query'
import type { Property, StayQuote } from '@vento/shared'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import type { DiscountLimits } from '../discount-limits'
import { DiscountPanel, EMPTY_DISCOUNT } from '../discount-panel'
import { cancellationLine, dayLabel, depositBasis, naira, stayLine, taxLabel } from '../format'
import { type Draft, updateDraft } from './booking-draft'
import type { Problems } from './booking-model'

type Props = {
  draft: Draft
  quote: UseQueryResult<StayQuote>
  hotel: Property | undefined
  editable: boolean
  limits: { canDiscount: boolean; discountLimit: string | null }
  problems: Problems
}

const MAX_LINES = 7

export function SummaryAside({ draft, quote, hotel, editable, limits, problems }: Props) {
  const data = quote.data
  const tz = hotel?.timeZone ?? 'Africa/Lagos'
  return (
    <aside
      aria-label="Summary"
      className="flex flex-col gap-4 border-t border-border bg-surface-2 px-5 py-5 lg:border-t-0 lg:border-l"
    >
      {!data ? (
        <div className="flex flex-col gap-1">
          <span className="text-[11px] font-semibold tracking-[0.05em] text-text-3 uppercase">
            Summary
          </span>
          <span className="text-sm text-text-2">
            {quote.isError
              ? 'Couldn’t price this stay. Pick another plan.'
              : 'Pick a plan to see the total.'}
          </span>
        </div>
      ) : (
        <div
          aria-live="polite"
          className={cn('flex flex-col gap-4', quote.isFetching && 'opacity-70')}
        >
          <div className="flex flex-col gap-0.5">
            <span className="text-[11px] font-semibold tracking-[0.05em] text-text-3 uppercase">
              Summary
            </span>
            <span className="font-semibold">
              {data.roomTypeName} · {data.terms.planName}
            </span>
            <span className="num text-sm text-text-2">
              {stayLine(draft.arrival, draft.departure)}
            </span>
          </div>
          <Lines quote={data} />
          <div className="flex flex-col gap-1 rounded-sm bg-surface px-3 py-2.5 ring-1 ring-border">
            <div className="flex justify-between gap-2 font-medium">
              <span>{data.deposit ? 'Deposit due' : 'No deposit'}</span>
              {data.deposit ? <span className="num">{naira(data.deposit.amount)}</span> : null}
            </div>
            {data.deposit ? (
              <span className="text-sm text-text-3">
                {depositBasis(data.terms.deposit, data.deposit.dueAt, tz)}
              </span>
            ) : null}
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold tracking-[0.05em] text-text-3 uppercase">
              Cancellation
            </span>
            <span className="num text-sm text-text-2">
              {cancellationLine(data.cancellation, tz)}
            </span>
          </div>
          {data.fx ? (
            <p className="flex flex-col gap-1 text-sm">
              <span className="w-fit rounded-sm bg-surface px-1.5 text-xs font-medium ring-1 ring-border">
                Foreign national
              </span>
              <span className="num text-text-2">{data.fx.text}</span>
            </p>
          ) : null}
          <span className="text-sm text-text-3">
            {data.terms.pricesIncludeTaxes
              ? 'Prices include taxes and service charge.'
              : 'Prices exclude taxes and service charge; they’re added on top.'}
          </span>
        </div>
      )}
      {editable && data ? (
        <ChangeRate draft={draft} quote={data} limits={limits} problems={problems} />
      ) : null}
    </aside>
  )
}

function Lines({ quote }: { quote: StayQuote }) {
  const roomWords =
    quote.terms.mealPlan === 'room_only'
      ? 'Room'
      : quote.terms.mealPlan === 'bed_breakfast'
        ? 'Room & breakfast'
        : 'Room & meals'
  return (
    <div className="num flex flex-col gap-1.5">
      {quote.nights.length <= MAX_LINES ? (
        quote.nights.map((night) => (
          <div key={night.date} className="flex justify-between gap-2">
            <span className="text-text-2">{dayLabel(night.date)}</span>
            <span>
              {night.soldPrice !== night.planPrice ? (
                <s className="mr-1.5 text-text-3">{naira(night.planPrice)}</s>
              ) : null}
              {naira(night.soldPrice)}
            </span>
          </div>
        ))
      ) : (
        <div className="flex justify-between gap-2">
          <span className="text-text-2">{quote.nights.length} nights</span>
        </div>
      )}
      <div className="my-1 h-px bg-border" />
      {quote.terms.pricesIncludeTaxes ? (
        // All-in (the default, decision 0032): the total leads and the taxes are shown inside it,
        // never on top.
        <>
          <Total amount={quote.totals.total} />
          <span className="mt-1 text-[11px] font-semibold tracking-[0.05em] text-text-3 uppercase">
            Includes
          </span>
          <Breakdown quote={quote} roomWords={roomWords} />
        </>
      ) : (
        <>
          <Breakdown quote={quote} roomWords={roomWords} />
          <Total amount={quote.totals.total} rule />
        </>
      )}
    </div>
  )
}

function Breakdown({ quote, roomWords }: { quote: StayQuote; roomWords: string }) {
  const inside = quote.terms.pricesIncludeTaxes
  const row = cn('flex justify-between gap-2', inside && 'text-sm text-text-2')
  return (
    <>
      <div className={row}>
        <span>{roomWords}</span>
        <span>{naira(quote.totals.net)}</span>
      </div>
      {quote.totals.lines.map((line) => (
        <div key={line.key} className="flex justify-between gap-2 text-sm text-text-2">
          <span>{taxLabel(line)}</span>
          <span>{naira(line.amount)}</span>
        </div>
      ))}
      {quote.totals.rounding !== '0.00' ? (
        <div className="flex justify-between gap-2 text-sm text-text-2">
          <span>Rounding</span>
          <span>{naira(quote.totals.rounding)}</span>
        </div>
      ) : null}
    </>
  )
}

function Total({ amount, rule = false }: { amount: string; rule?: boolean }) {
  return (
    <div
      className={cn(
        'flex items-baseline justify-between gap-2',
        rule && 'mt-1 border-t border-border-strong pt-2',
      )}
    >
      <span className="font-semibold">Total</span>
      <span className="text-lg font-semibold">{naira(amount)}</span>
    </div>
  )
}

function ChangeRate({
  draft,
  quote,
  limits,
  problems,
}: {
  draft: Draft
  quote: StayQuote
  limits: DiscountLimits
  problems: Problems
}) {
  const [open, setOpen] = useState(Boolean(draft.discount))
  const [justOpened, setJustOpened] = useState(false)
  if (!limits.canDiscount && !draft.discount) return null
  if (!open) {
    return (
      <Button
        className="self-start max-lg:h-11"
        onClick={() => {
          setOpen(true)
          setJustOpened(true)
        }}
      >
        Discount or change rate
      </Button>
    )
  }
  return (
    <DiscountPanel
      discount={draft.discount ?? EMPTY_DISCOUNT}
      onChange={(discount) => updateDraft({ discount })}
      onRemove={() => {
        updateDraft({ discount: undefined })
        setOpen(false)
      }}
      quote={quote}
      limits={limits}
      problems={problems}
      autoFocus={justOpened}
    />
  )
}
