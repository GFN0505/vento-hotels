// The Matching card on Settings › Payments (spec: "Matching card"): how close a bank or terminal line
// must be to a desk payment at this hotel. Readable with the rest of the page; changed by finance
// or the owner on their own sign-in. Wider tolerances match more automatically, so a change on a
// live hotel is in the owner's report.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { RowsSkeleton } from '@/components/settings/load-states'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field } from '@/components/ui/field'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'

export function MatchingCard({ propertyId, canWrite }: { propertyId: string; canWrite: boolean }) {
  const client = useQueryClient()
  const query = useQuery(orpc.matchingSettings.get.queryOptions({ input: { propertyId } }))
  const save = useMutation(orpc.matchingSettings.update.mutationOptions())
  const [values, setValues] = useState({ window: '', fee: '', flag: '' })
  const [problem, setProblem] = useState<string>()
  const data = query.data
  useEffect(() => {
    if (data) {
      setValues({
        window: String(data.dateWindowDays),
        fee: data.posFeeMaxPercent,
        flag: String(data.flagAfterDays),
      })
    }
  }, [data])
  const editable = Boolean(data?.canEdit) && canWrite
  const submit = async () => {
    setProblem(undefined)
    try {
      const saved = await save.mutateAsync({
        propertyId,
        dateWindowDays: Number(values.window),
        posFeeMaxPercent: values.fee.trim(),
        flagAfterDays: Number(values.flag),
      })
      client.setQueryData(orpc.matchingSettings.get.queryKey({ input: { propertyId } }), saved)
      void client.invalidateQueries({ queryKey: orpc.matching.key() })
      toast.success('Matching saved')
    } catch (error) {
      setProblem(problemMessage(error))
    }
  }
  return (
    <Card className="overflow-hidden">
      <div className="border-b border-border px-4 py-3 sm:px-5">
        <h2 className="font-semibold">Matching</h2>
        <p className="text-sm text-text-2">
          How close a bank or terminal line must be to a desk payment.
        </p>
      </div>
      {query.isPending ? (
        <RowsSkeleton rows={1} label="Loading matching" />
      ) : !data ? (
        <p className="p-5 text-text-2">Couldn't load matching. Nothing changed.</p>
      ) : (
        <div className="flex flex-col gap-4 p-4 sm:p-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field
              label="Date window (± days)"
              inputMode="numeric"
              value={values.window}
              readOnly={!editable}
              hint="0 to 7 days either side of the payment"
              onChange={(event) => setValues((v) => ({ ...v, window: event.target.value }))}
            />
            <Field
              label="POS fee up to (%)"
              inputMode="decimal"
              value={values.fee}
              readOnly={!editable}
              hint="0.00% to 5.00%"
              onChange={(event) => setValues((v) => ({ ...v, fee: event.target.value }))}
            />
            <Field
              label="Flag unmatched after (days)"
              inputMode="numeric"
              value={values.flag}
              readOnly={!editable}
              hint="1 to 30 days"
              onChange={(event) => setValues((v) => ({ ...v, flag: event.target.value }))}
            />
          </div>
          {problem ? (
            <p role="alert" className="text-sm text-ro">
              {problem}
            </p>
          ) : null}
          {editable ? (
            <div>
              <Button
                className="max-lg:h-11"
                loading={save.isPending}
                onClick={() => void submit()}
              >
                Save matching
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </Card>
  )
}
