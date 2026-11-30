// Negotiated rates (design #10; spec "Negotiated rates"): Hotel · Plan · Room type · Price (the
// plan's standard weekday price, incl. or excl. taxes) · Best available · Meal plan, one row per
// plan × room type. Add a rate links a corporate-only plan; Remove unlinks it at once with Undo
// (booked stays keep their plan and price).
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { AccountDetail, NegotiatedRate } from '@vento/shared'
import { Plus, Tag } from 'lucide-react'
import { toast } from 'sonner'
import { MEAL_PLAN_LABELS } from '@/components/rates/format'
import { TD, TH } from '@/components/settings/table-styles'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { naira } from './format'

type Props = {
  account: AccountDetail
  online: boolean
  onAdd: () => void
}

export function NegotiatedRates({ account, online, onAdd }: Props) {
  const client = useQueryClient()
  const refresh = () => client.invalidateQueries({ queryKey: orpc.corporate.key() })
  const unlink = useMutation({
    mutationFn: (rate: NegotiatedRate) =>
      api.corporate.unlinkPlan({ accountId: account.id, ratePlanId: rate.ratePlanId }),
    onSuccess: (_, rate) => {
      void refresh()
      toast.success('Rate removed', {
        action: {
          label: 'Undo',
          onClick: () =>
            void api.corporate
              .linkPlan({ accountId: account.id, ratePlanId: rate.ratePlanId })
              .then(() => {
                toast('Rate added')
                void refresh()
              })
              .catch((error: unknown) => toast.error(problemMessage(error))),
        },
      })
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  const rates = account.rates
  const allIncl = rates.every((r) => r.pricesIncludeTaxes)
  const allExcl = rates.every((r) => !r.pricesIncludeTaxes)
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
          <h2 className="text-[15px] font-semibold">Negotiated rates</h2>
          {rates.length && (allIncl || allExcl) ? (
            <span className="text-sm text-text-3">
              {allIncl ? 'incl. taxes and service charge' : 'excl. taxes and service charge'}
            </span>
          ) : null}
        </div>
        {account.can.addRate ? (
          <Button
            size="sm"
            className="max-lg:h-11"
            disabled={!online || account.archived}
            title={online ? undefined : 'Changes need a connection.'}
            onClick={onAdd}
          >
            <Plus className="size-4" aria-hidden="true" />
            Add a rate
          </Button>
        ) : null}
      </div>
      {rates.length === 0 ? (
        <div className="flex items-center gap-3 px-5 py-6 text-text-2">
          <span className="grid size-9 flex-none place-items-center rounded-lg bg-pri-soft text-pri-ink">
            <Tag className="size-4" aria-hidden="true" />
          </span>
          No rates yet. Link a hotel's corporate-only plan to offer it to {account.name}.
        </div>
      ) : (
        <ScrollRegion label="Negotiated rates" className="md:overflow-x-auto">
          <table className="w-full border-separate border-spacing-0 text-left max-md:block">
            <thead className="max-md:sr-only">
              <tr>
                <th scope="col" className={cn(TH, 'pl-5')}>
                  Hotel
                </th>
                <th scope="col" className={TH}>
                  Plan
                </th>
                <th scope="col" className={TH}>
                  Room type
                </th>
                <th scope="col" className={cn(TH, 'text-right')}>
                  Price
                </th>
                <th scope="col" className={cn(TH, 'text-right')}>
                  Best available
                </th>
                <th scope="col" className={cn(TH, account.can.addRate ? undefined : 'pr-5')}>
                  Meal plan
                </th>
                {account.can.addRate ? (
                  <th scope="col" className={cn(TH, 'pr-5')}>
                    <span className="sr-only">Actions</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody className="max-md:block max-md:divide-y max-md:divide-border">
              {rates.map((rate, index) => {
                const firstOfPlan = rates[index - 1]?.linkId !== rate.linkId
                return (
                  <tr
                    key={`${rate.linkId}:${rate.roomTypeId}`}
                    className="max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:gap-y-1 max-md:px-4 max-md:py-3 md:[&>td]:border-b md:[&>td]:border-border md:last:[&>td]:border-0"
                  >
                    <td className={cn(TD, 'pl-5 text-text-2 max-md:basis-full max-md:text-sm')}>
                      {rate.hotelName}
                    </td>
                    <td className={cn(TD, 'font-medium')}>
                      <span className="flex flex-wrap items-center gap-1.5">
                        {rate.planName}
                        {rate.planArchived ? (
                          <StatusBadge tone="slate">Archived</StatusBadge>
                        ) : null}
                      </span>
                    </td>
                    <td className={cn(TD, 'text-text-2')}>{rate.roomTypeName}</td>
                    <td
                      className={cn(
                        TD,
                        'num text-right font-medium whitespace-nowrap max-md:ml-auto',
                      )}
                    >
                      {naira(rate.price)}
                      {allIncl || allExcl ? null : (
                        <span className="block text-sm font-normal text-text-3">
                          {rate.pricesIncludeTaxes ? 'incl. taxes' : 'excl. taxes'}
                        </span>
                      )}
                    </td>
                    <td className={cn(TD, 'num text-right whitespace-nowrap text-text-2')}>
                      {rate.bestAvailable ? (
                        <>
                          <span className="text-sm md:hidden">Best available </span>
                          {naira(rate.bestAvailable)}
                        </>
                      ) : (
                        <span className="text-text-3">—</span>
                      )}
                    </td>
                    <td
                      className={cn(
                        TD,
                        'text-text-2 max-md:text-sm',
                        !account.can.addRate && 'pr-5',
                      )}
                    >
                      {MEAL_PLAN_LABELS[rate.mealPlan]}
                    </td>
                    {account.can.addRate ? (
                      <td className={cn(TD, 'pr-5 text-right max-md:ml-auto')}>
                        {firstOfPlan && rate.canRemove ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="max-lg:h-11"
                            disabled={!online || unlink.isPending}
                            aria-label={`Remove ${rate.planName} at ${rate.hotelName}`}
                            onClick={() => unlink.mutate(rate)}
                          >
                            Remove
                          </Button>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </ScrollRegion>
      )}
    </Card>
  )
}
