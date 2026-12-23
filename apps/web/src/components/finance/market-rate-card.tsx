// A market rate for one day (brick 3 Decision 3, brick 10): finance enters it with a reason; the
// desk may then use it on a foreign cash payment, with its own reason, and it's in the owner's
// report. The CBN rate stays the default. A rate further than the group's tolerance from the CBN
// rate warns as soon as it's typed, and saves only once finance says it's right (D51).
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  type FxCurrency,
  type FxSummary,
  fxRateValueSchema,
  marketRateFarMessage,
  marketRateGap,
} from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'

type Problems = { rate?: string; reason?: string; form?: string }

// The CBN rate it is compared with: the latest one entered on or before today.
function farWarning(summary: FxSummary, currency: FxCurrency, typed: string): string | undefined {
  const parsed = fxRateValueSchema.safeParse(typed)
  const official = summary.currencies.find((c) => c.currency === currency)?.latest
  if (!parsed.success || !official) return undefined
  const tolerance = summary.marketTolerancePercent
  if (!marketRateGap(official.rate, parsed.data, tolerance)?.far) return undefined
  return marketRateFarMessage(
    currency,
    parsed.data,
    { rate: official.rate, date: official.rateDate },
    tolerance,
  )
}

export function MarketRateCard({ summary }: { summary: FxSummary }) {
  const today = summary.today
  const online = useOnline()
  const client = useQueryClient()
  const [currency, setCurrency] = useState<FxCurrency>('USD')
  const [rate, setRate] = useState('')
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<Problems>({})
  // The server's own check, when the page's CBN rate was older than the one it compares with.
  const [serverFar, setServerFar] = useState<string>()
  const [confirmed, setConfirmed] = useState(false)
  const save = useMutation(orpc.fxRates.enterMarket.mutationOptions())
  const far = farWarning(summary, currency, rate) ?? serverFar
  const submit = async () => {
    const parsed = fxRateValueSchema.safeParse(rate)
    // Every problem at once (D36/D38 pattern), after the person acts.
    const found: Problems = {}
    if (!parsed.success) found.rate = parsed.error.issues[0]?.message ?? 'Enter the naira rate.'
    if (reason.trim().length < 3) found.reason = 'Add a reason.'
    setProblem(found)
    if (!parsed.success || found.reason) return
    if (far && !confirmed) {
      setConfirmed(true)
      return
    }
    try {
      await save.mutateAsync({
        currency,
        rateDate: today,
        rate: parsed.data,
        reason: reason.trim(),
        confirmedFar: Boolean(far),
      })
      toast.success(`Market rate saved for ${today}`)
      setRate('')
      setReason('')
      setConfirmed(false)
      setServerFar(undefined)
      void client.invalidateQueries({ queryKey: orpc.fxRates.key() })
      void client.invalidateQueries({ queryKey: orpc.payments.key() })
    } catch (error) {
      if (errorCode(error) === 'FX_MARKET_FAR') {
        setServerFar(problemMessage(error))
        setConfirmed(true)
        return
      }
      setProblem({ form: problemMessage(error) })
    }
  }
  const change = (next: { currency?: FxCurrency; rate?: string }) => {
    if (next.currency) setCurrency(next.currency)
    if (next.rate !== undefined) setRate(next.rate)
    // A changed figure is checked again.
    setConfirmed(false)
    setServerFar(undefined)
  }
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-col gap-0.5">
        <h2 className="font-semibold">Market rate for today</h2>
        <p className="text-sm text-text-2">
          Optional. The desk can use it on foreign cash with a reason; every use is in the owner's
          report.
        </p>
      </div>
      {problem.form ? (
        <p role="alert" className="text-sm text-ro">
          {problem.form}
        </p>
      ) : null}
      <Segmented
        label="Currency"
        value={currency}
        options={[
          { value: 'USD', label: 'US$' },
          { value: 'GBP', label: '£' },
          { value: 'EUR', label: '€' },
        ]}
        onChange={(next) => change({ currency: next })}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Rate"
          prefix="₦"
          inputMode="decimal"
          hint="e.g. 1655"
          value={rate}
          error={problem.rate}
          onChange={(event) => change({ rate: event.target.value })}
        />
        <Field
          label="Reason"
          hint="e.g. Bank quoted the parallel rate"
          value={reason}
          error={problem.reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      {far ? (
        <p className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am" aria-live="polite">
          {far}
          {confirmed ? ' If it is right, save it: the gap is recorded with your reason.' : null}
        </p>
      ) : null}
      <Button
        className="self-start max-lg:h-11"
        loading={save.isPending}
        disabled={!online}
        onClick={() => void submit()}
      >
        {far && confirmed ? 'Save anyway' : 'Save market rate'}
      </Button>
    </Card>
  )
}
