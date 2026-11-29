// Add a rate (spec: "Negotiated rates"): a hotel in the member's access and one of its active
// corporate-only plans not linked yet. Booked stays keep their plan; new bookings for the account
// offer it first.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { AccountDetail } from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { useProperty } from '@/components/shell/property-context'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { SelectField } from '@/components/ui/select-field'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'

export function AddRateDialog({
  account,
  onClose,
}: {
  account: AccountDetail
  onClose: () => void
}) {
  const { scope, properties } = useProperty()
  const me = useMe()
  const online = useOnline()
  const client = useQueryClient()
  const hotels = properties.filter((p) => p.status !== 'archived')
  const [hotelId, setHotelId] = useState(
    scope?.kind === 'hotel' ? scope.hotel.id : (hotels[0]?.id ?? ''),
  )
  const [planId, setPlanId] = useState('')
  const [problem, setProblem] = useState<string>()
  const plans = useQuery({
    ...orpc.corporate.linkablePlans.queryOptions({
      input: { accountId: account.id, propertyId: hotelId },
    }),
    enabled: Boolean(hotelId) && online,
  })
  const items = plans.data?.items ?? []
  const chosen = items.some((p) => p.id === planId) ? planId : (items[0]?.id ?? '')
  const hotelName = hotels.find((h) => h.id === hotelId)?.name ?? 'This hotel'
  const link = useMutation({
    mutationFn: () => api.corporate.linkPlan({ accountId: account.id, ratePlanId: chosen }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: orpc.corporate.key() })
      void client.invalidateQueries({ queryKey: orpc.ratePlans.key() })
      toast.success('Rate added')
      onClose()
    },
    onError: (error) => setProblem(problemMessage(error)),
  })
  return (
    <Dialog
      open
      onClose={() => (link.isPending ? undefined : onClose())}
      title="Add a rate"
      description={`For ${account.name}'s bookings. Its plans are offered first when the account is picked.`}
      className="max-w-[480px]"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button className="max-lg:h-11" onClick={onClose} disabled={link.isPending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            className="max-lg:h-11"
            disabled={!online || !chosen}
            loading={link.isPending}
            onClick={() => link.mutate()}
          >
            Add rate
          </Button>
        </div>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          if (chosen) link.mutate()
        }}
      >
        {problem ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
            {problem}
          </p>
        ) : null}
        {hotels.length > 1 ? (
          <SelectField
            label="Hotel"
            value={hotelId}
            options={hotels.map((h) => ({ value: h.id, label: h.name }))}
            onChange={(event) => {
              setHotelId(event.target.value)
              setPlanId('')
              setProblem(undefined)
            }}
          />
        ) : null}
        {plans.isPending && online ? (
          <span
            role="status"
            aria-label="Loading plans"
            className="h-16 animate-pulse rounded-sm bg-surface-2"
          />
        ) : items.length === 0 ? (
          <p role="status" className="rounded-sm bg-surface-2 px-3 py-2.5 text-text-2">
            {plans.isError
              ? problemMessage(plans.error)
              : `${hotelName} has no corporate-only plans left to link.`}{' '}
            {me.can('rates.edit') && !plans.isError ? (
              <Link
                to="/rates/plans"
                search={{ hotel: hotelId }}
                className="font-medium text-pri-ink hover:underline"
              >
                Open rate plans
              </Link>
            ) : null}
          </p>
        ) : (
          <SelectField
            label="Plan"
            value={chosen}
            hint="Only corporate-only plans can be linked."
            options={items.map((p) => ({ value: p.id, label: p.name }))}
            onChange={(event) => setPlanId(event.target.value)}
          />
        )}
      </form>
    </Dialog>
  )
}
