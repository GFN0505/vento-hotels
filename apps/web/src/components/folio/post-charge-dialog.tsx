// Post charge (design #31 DlgPostCharge, spec "Post charge"): one Charge picker from the fixed list
// (the department and tax category come with it), qty, the price incl. taxes as the hotel quotes it,
// and the server's preview of what it includes. Posted with Undo for 8 seconds (the reversal
// "Undone"); after that it's a void.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CHARGE_UNDO_SECONDS,
  DESK_CHARGE_CODES,
  DESK_CHARGES,
  type DeskChargeCode,
  dec,
  type FolioLetter,
  newId,
  toAmount,
} from '@vento/shared'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { SelectField } from '@/components/ui/select-field'
import { api, orpc } from '@/lib/api'
import { errorCode, errorData, problemMessage } from '@/lib/errors'
import { clean, naira, priceProblem } from './format'

type Props = {
  stayId: string
  // The folio it posts to unless the agent picks the other one.
  letter: FolioLetter
  // Both folios, to choose from ("Post to Folio A · Guest / Folio B · Acme Energy Ltd").
  choices?: readonly { letter: FolioLetter; label: string }[] | undefined
  propertyId: string
  title: string
  context: string
  roomNumber: string | null
  // The charge chosen when it opens (Departures' Charge late check-out, brick 13c).
  code?: DeskChargeCode | undefined
  // A price to start from and where it comes from (the hotel's late check-out rule, steps-to-cut
  // 5); the agent can change it.
  price?: string | undefined
  priceHint?: string | undefined
  onClose: () => void
}

const valid = (value: string) =>
  /^\d{1,10}(\.\d{1,2})?$/.test(clean(value)) && dec(clean(value)).greaterThan(0)

export function PostChargeDialog(props: Props) {
  const client = useQueryClient()
  const [letter, setLetter] = useState<FolioLetter>(props.letter)
  const [code, setCode] = useState<DeskChargeCode>(props.code ?? 'laundry')
  const [qty, setQty] = useState('1')
  const [price, setPrice] = useState(props.price ?? '')
  const [description, setDescription] = useState('')
  const [reference, setReference] = useState('')
  const [reason, setReason] = useState('')
  // The hotel's late check-out price: from the rule as the dialog opened, or the server's if it
  // changed since (steps-to-cut 5 review).
  const [rulePrice, setRulePrice] = useState(props.price)
  const [problem, setProblem] = useState<{ field?: string; message: string }>()
  const key = useRef(newId())
  const id = useRef(newId())
  const [debounced, setDebounced] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(valid(price) ? clean(price) : ''), 250)
    return () => clearTimeout(timer)
  }, [price])
  const count = Math.max(1, Math.min(99, Number.parseInt(qty, 10) || 1))
  const quote = useQuery({
    ...orpc.postings.quote.queryOptions({
      input: {
        propertyId: props.propertyId,
        chargeCode: code,
        qty: count,
        unitGross: debounced || '1',
      },
    }),
    enabled: Boolean(debounced),
  })
  const post = useMutation(orpc.postings.charge.mutationOptions())
  const gross = debounced ? toAmount(dec(debounced).times(count)) : null
  // Less than the rule is a discount: it needs a reason and goes on the owner's report.
  const belowRule = Boolean(
    code === 'late_check_out' && rulePrice && gross && dec(gross).lessThan(rulePrice),
  )

  const submit = async () => {
    const wrong = priceProblem(price)
    if (wrong) return setProblem({ field: 'price', message: wrong })
    if (code === 'other' && !description.trim()) {
      return setProblem({ field: 'description', message: 'Say what the charge is for.' })
    }
    if (belowRule && reason.trim().length < 3) {
      return setProblem({ field: 'reason', message: 'Say why it is less than the hotel’s price.' })
    }
    setProblem(undefined)
    try {
      const posted = await post.mutateAsync({
        idempotencyKey: key.current,
        id: id.current,
        stayId: props.stayId,
        letter,
        chargeCode: code,
        qty: count,
        unitGross: toAmount(clean(price)),
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(reference.trim() ? { reference: reference.trim() } : {}),
        ...(belowRule ? { reason: reason.trim() } : {}),
      })
      void client.invalidateQueries({ queryKey: orpc.folios.key() })
      void client.invalidateQueries({ queryKey: orpc.frontDesk.key() })
      toast.success(
        `${naira(posted.gross)} posted to ${props.roomNumber ? `Room ${props.roomNumber}` : `Folio ${letter}`}${props.choices ? ` · Folio ${letter}` : ''}`,
        {
          duration: CHARGE_UNDO_SECONDS * 1000,
          action: {
            label: 'Undo',
            onClick: () => {
              void api.postings
                .undo({ idempotencyKey: newId(), postingId: posted.id })
                .then(() => {
                  toast('Charge undone')
                  void client.invalidateQueries({ queryKey: orpc.folios.key() })
                })
                .catch((error: unknown) => toast.error(problemMessage(error)))
            },
          },
        },
      )
      props.onClose()
    } catch (error) {
      if (errorCode(error) === 'LATE_CHECK_OUT_BELOW_RULE') {
        const price = errorData(error).rulePrice
        if (typeof price === 'string') setRulePrice(price)
        return setProblem({ field: 'reason', message: problemMessage(error) })
      }
      setProblem({ message: problemMessage(error) })
    }
  }

  const q = quote.data
  return (
    <Dialog
      open
      onClose={props.onClose}
      title={props.choices ? `Post charge · Folio ${letter}` : props.title}
      description={props.context}
      className="max-w-[560px]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-text-3">
            Saved to the audit trail with your name and device.
          </span>
          <span className="flex gap-2">
            <Button className="max-lg:h-11" onClick={props.onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              className="max-lg:h-11"
              loading={post.isPending}
              onClick={() => void submit()}
            >
              {gross ? `Post ${naira(gross)}` : 'Post charge'}
            </Button>
          </span>
        </div>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        {problem && !problem.field ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
            {problem.message}
          </p>
        ) : null}
        {props.choices ? (
          <Segmented
            label="Post to"
            value={letter}
            options={props.choices.map((c) => ({ value: c.letter, label: c.label }))}
            onChange={setLetter}
          />
        ) : null}
        <SelectField
          label="Charge"
          value={code}
          options={DESK_CHARGE_CODES.map((c) => ({ value: c, label: DESK_CHARGES[c].label }))}
          onChange={(event) => setCode(event.target.value as DeskChargeCode)}
        />
        <div className="grid gap-3 sm:grid-cols-[100px_minmax(0,1fr)]">
          <Field
            label="Qty"
            inputMode="numeric"
            value={qty}
            onChange={(event) => setQty(event.target.value)}
          />
          <Field
            label="Price incl. taxes"
            prefix="₦"
            inputMode="decimal"
            autoComplete="off"
            autoFocus
            value={price}
            error={problem?.field === 'price' ? problem.message : undefined}
            validate={(value) => (value.trim() ? priceProblem(value) : undefined)}
            onChange={(event) => setPrice(event.target.value)}
          />
        </div>
        {props.priceHint ? <p className="-mt-2 text-sm text-text-2">{props.priceHint}</p> : null}
        {belowRule || problem?.field === 'reason' ? (
          <Field
            label="Why less than the late check-out price"
            hint={`The hotel's price is ${naira(rulePrice ?? '0')}. A lower one is on the owner's report.`}
            maxLength={200}
            value={reason}
            error={problem?.field === 'reason' ? problem.message : undefined}
            onChange={(event) => setReason(event.target.value)}
          />
        ) : null}
        <Field
          label={code === 'other' ? 'Description' : 'Description (optional)'}
          maxLength={80}
          value={description}
          error={problem?.field === 'description' ? problem.message : undefined}
          onChange={(event) => setDescription(event.target.value)}
        />
        <Field
          label="Reference (optional)"
          hint="e.g. a laundry docket, LDR-1882"
          maxLength={30}
          autoComplete="off"
          value={reference}
          onChange={(event) => setReference(event.target.value)}
        />
        <div
          role="status"
          aria-live="polite"
          className="num rounded-sm bg-surface-2 px-3 py-2.5 text-sm text-text-2 ring-1 ring-border"
        >
          {q && gross ? (
            <>
              {DESK_CHARGES[code].label} {naira(q.net)}
              {q.lines.map(
                (line) =>
                  ` · ${line.name} ${dec(line.ratePercent).toString()}% ${naira(line.amount)}`,
              )}
              {dec(q.rounding).isZero() ? '' : ` · Rounding ${naira(q.rounding)}`} · Posts to Folio{' '}
              {letter} <strong className="text-text">{naira(q.gross)}</strong>
            </>
          ) : quote.isError ? (
            problemMessage(quote.error)
          ) : debounced && quote.isFetching ? (
            `Working out what ${naira(toAmount(dec(debounced).times(count)))} includes…`
          ) : price.trim() && !valid(price) ? (
            `Posts to Folio ${letter}. Enter a price above ₦0.00 to see what it includes.`
          ) : (
            `Posts to Folio ${letter}. Type the price to see what it includes.`
          )}
        </div>
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
