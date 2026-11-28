// A market rate for one day (brick 3 Decision 3, brick 10): finance enters it with a reason; the
// desk may then use it on a foreign cash payment, with its own reason, and it's in the owner's
// report. The CBN rate stays the default.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type FxCurrency, fxRateValueSchema } from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'

export function MarketRateCard({ today }: { today: string }) {
  const online = useOnline()
  const client = useQueryClient()
  const [currency, setCurrency] = useState<FxCurrency>('USD')
  const [rate, setRate] = useState('')
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<{ field: 'rate' | 'reason' | 'form'; message: string }>()
  const save = useMutation(orpc.fxRates.enterMarket.mutationOptions())
  const submit = async () => {
    const parsed = fxRateValueSchema.safeParse(rate)
    if (!parsed.success)
      return setProblem({
        field: 'rate',
        message: parsed.error.issues[0]?.message ?? 'Enter the naira rate.',
      })
    if (reason.trim().length < 3) return setProblem({ field: 'reason', message: 'Add a reason.' })
    setProblem(undefined)
    try {
      await save.mutateAsync({
        currency,
        rateDate: today,
        rate: parsed.data,
        reason: reason.trim(),
      })
      toast.success(`Market rate saved for ${today}`)
      setRate('')
      setReason('')
      void client.invalidateQueries({ queryKey: orpc.fxRates.key() })
      void client.invalidateQueries({ queryKey: orpc.payments.key() })
    } catch (error) {
      setProblem({ field: 'form', message: problemMessage(error) })
    }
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
      {problem?.field === 'form' ? (
        <p role="alert" className="text-sm text-ro">
          {problem.message}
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
        onChange={setCurrency}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Rate"
          prefix="₦"
          inputMode="decimal"
          hint="e.g. 1655"
          value={rate}
          error={problem?.field === 'rate' ? problem.message : undefined}
          onChange={(event) => setRate(event.target.value)}
        />
        <Field
          label="Reason"
          hint="e.g. Bank quoted the parallel rate"
          value={reason}
          error={problem?.field === 'reason' ? problem.message : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <Button
        className="self-start max-lg:h-11"
        loading={save.isPending}
        disabled={!online}
        onClick={() => void submit()}
      >
        Save market rate
      </Button>
    </Card>
  )
}
