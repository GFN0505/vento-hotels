// Which rate plans the booking site sells (spec flow 1): each on or off at once, never a
// corporate-only plan. Plans are added and priced in Rate plans.

import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { BookingSiteSettings } from '@vento/shared'
import { toast } from 'sonner'
import { PageNote } from '@/components/shell/page-link'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'

type Props = { settings: BookingSiteSettings; canWrite: boolean }

export function SitePlans({ settings, canWrite }: Props) {
  const queryClient = useQueryClient()
  const setPlan = useMutation(
    orpc.bookingSite.setPlan.mutationOptions({
      onSuccess: (saved, input) => {
        queryClient.setQueryData(
          orpc.bookingSite.get.queryKey({ input: { propertyId: saved.propertyId } }),
          saved,
        )
        const plan = saved.plans.find((p) => p.ratePlanId === input.ratePlanId)
        if (plan) toast.success(`${plan.name} ${input.on ? 'is on' : 'is off'} the site`)
      },
      onError: (error) => toast.error(problemMessage(error)),
    }),
  )
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div>
        <h2 className="text-md font-semibold">Rate plans on the site</h2>
        <p className="text-sm text-text-2">
          Guests see these prices, all-in. Corporate-only plans never go on the site.
        </p>
      </div>
      {settings.plans.length === 0 ? (
        <p className="text-text-2">
          No rate plans yet.{' '}
          <PageNote page="plans" text="Add one in Rates & channels › Rate plans." newTab />
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {settings.plans.map((plan) => (
            <li key={plan.ratePlanId}>
              <label
                htmlFor={`site-plan-${plan.ratePlanId}`}
                className="flex min-h-11 cursor-pointer items-center gap-3 py-2"
              >
                <Checkbox
                  id={`site-plan-${plan.ratePlanId}`}
                  checked={plan.onSite && !plan.corporateOnly}
                  disabled={!canWrite || plan.corporateOnly || setPlan.isPending}
                  onChange={(event) =>
                    setPlan.mutate({
                      propertyId: settings.propertyId,
                      ratePlanId: plan.ratePlanId,
                      on: event.currentTarget.checked,
                    })
                  }
                />
                <span className="grow">
                  {plan.name} <span className="num text-sm text-text-3">{plan.code}</span>
                </span>
                {plan.corporateOnly ? (
                  <span className="text-sm text-text-3">Corporate only</span>
                ) : null}
              </label>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
