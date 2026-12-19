// Settings › Payroll › Service charge (spec: stage-5-service-charge.md): each hotel's retained %, kept
// back from its monthly pool before the rest is shared among the eligible staff (0% unless set).
// A change needs a reason and is audited.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { dec } from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field } from '@/components/ui/field'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'

type Hotel = { propertyId: string; hotelName: string; retainedPercent: string }

export function ServiceChargeCard({ online, off }: { online: boolean; off: string | undefined }) {
  const query = useQuery(orpc.payrollRuns.serviceCharge.queryOptions())
  const [editing, setEditing] = useState<Hotel>()
  if (!query.data) return null
  return (
    <Card className="overflow-hidden">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
        <h2 className="font-semibold">Service charge kept back</h2>
      </div>
      <ul className="divide-y divide-border">
        {query.data.hotels.map((h) => (
          <li
            key={h.propertyId}
            className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2"
          >
            <span className="grow font-medium">{h.hotelName}</span>
            <span className="num text-sm text-text-2">
              {dec(h.retainedPercent).isZero()
                ? 'All shared'
                : `${dec(h.retainedPercent).toString()}% kept back`}
            </span>
            {query.data.can.setup ? (
              <Button
                className="max-lg:h-11"
                disabled={!online}
                title={off}
                onClick={() => setEditing(h)}
              >
                Edit
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {editing ? <RetainedDialog hotel={editing} onClose={() => setEditing(undefined)} /> : null}
    </Card>
  )
}

function RetainedDialog({ hotel, onClose }: { hotel: Hotel; onClose: () => void }) {
  const client = useQueryClient()
  const [percent, setPercent] = useState(dec(hotel.retainedPercent).toString())
  const save = useMutation({
    mutationFn: (reason: string) =>
      api.payrollRuns.setRetained({
        propertyId: hotel.propertyId,
        retainedPercent: percent,
        reason,
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: orpc.payrollRuns.key() })
      toast.success('Saved. Draft runs show it when recalculated.')
      onClose()
    },
  })
  return (
    <ReasonDialog
      open
      title={`Service charge kept back · ${hotel.hotelName}`}
      description="Kept from each month's pool before the rest is shared, for breakages say."
      label="Reason"
      confirmLabel="Save"
      pending={save.isPending}
      error={save.error ? problemMessage(save.error) : undefined}
      onClose={onClose}
      onConfirm={(reason) => save.mutate(reason)}
    >
      <Field
        label="Kept back (%)"
        inputMode="decimal"
        hint="0 shares it all."
        value={percent}
        onChange={(event) => setPercent(event.target.value)}
        className="num max-lg:h-11"
      />
    </ReasonDialog>
  )
}
