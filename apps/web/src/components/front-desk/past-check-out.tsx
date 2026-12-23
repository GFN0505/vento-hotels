// Brick 13c (spec: stage-1-late-check-out.md): what Departures opens for a guest past check-out.
// Extend is brick 6's Modify at one more night (as night audit's Extend, but the desk's own modify,
// so brick 13b's cover rule asks for a payment or Pay later); Charge late check-out is the folio's
// Post charge dialog with Late check-out chosen. Both read what they need first, with a skeleton.
import { useQuery } from '@tanstack/react-query'
import { addDays, formatRateDate } from '@vento/shared'
import type { ReactNode } from 'react'
import { PostChargeDialog } from '@/components/folio/post-charge-dialog'
import { ModifyDialog } from '@/components/reservations/modify-dialog'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { lateCheckOutHint } from './late-check-out'

type Props = {
  reservationId: string
  stayId: string
  businessDate: string
  onClose: () => void
}

export function ExtendStay(props: Props) {
  const detail = useQuery(
    orpc.reservations.get.queryOptions({ input: { id: props.reservationId } }),
  )
  if (!detail.data) {
    return (
      <Loading
        title="Extend"
        what="the reservation"
        error={detail.isError ? problemMessage(detail.error) : null}
        onRetry={() => void detail.refetch()}
        onClose={props.onClose}
      />
    )
  }
  // A departure is due on or before the business date: one more night is the business date's.
  return (
    <ModifyDialog
      detail={detail.data}
      departure={addDays(props.businessDate, 1)}
      onClose={props.onClose}
    />
  )
}

export function LateCheckOutCharge(props: Props) {
  const query = useQuery(orpc.folios.get.queryOptions({ input: { stayId: props.stayId } }))
  // The hotel's rule on the last night (steps-to-cut 5); read once, as the dialog opens, so the
  // price doesn't change under the agent's hands. Without it the desk types the price as before.
  const rule = useQuery({
    ...orpc.frontDesk.lateCheckOut.queryOptions({ input: { stayId: props.stayId } }),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
  const data = query.data
  if (!data || rule.isLoading) {
    return (
      <Loading
        title="Charge late check-out"
        what="the folio"
        error={query.isError ? problemMessage(query.error) : null}
        onRetry={() => void query.refetch()}
        onClose={props.onClose}
      />
    )
  }
  const { stay } = data
  // Folio B pays everything: desk charges go to it, as on the folio page.
  const letter = stay.routing === 'everything' && data.folios.length > 1 ? 'B' : 'A'
  return (
    <PostChargeDialog
      stayId={props.stayId}
      letter={letter}
      choices={data.folios.length > 1 ? data.folios : undefined}
      propertyId={data.hotel.id}
      title="Charge late check-out"
      context={`${stay.guestName}${stay.roomNumber ? ` · ${stay.roomNumber}` : ''} · business date ${formatRateDate(data.hotel.businessDate)}`}
      roomNumber={stay.roomNumber}
      code="late_check_out"
      price={rule.data?.price ?? undefined}
      priceHint={rule.data ? lateCheckOutHint(rule.data) : undefined}
      onClose={props.onClose}
    />
  )
}

function Loading(props: {
  title: string
  what: string
  error: string | null
  onRetry: () => void
  onClose: () => void
}): ReactNode {
  return (
    <Sheet open onClose={props.onClose} title={props.title}>
      {props.error ? (
        <div role="alert" className="flex flex-col items-start gap-3">
          <p className="text-sm text-text-2">{props.error}</p>
          <Button onClick={props.onRetry}>Try again</Button>
        </div>
      ) : (
        <div
          role="status"
          aria-busy="true"
          aria-label={`Loading ${props.what}`}
          className="flex flex-col gap-3"
        >
          <span className="h-4 w-48 animate-pulse rounded-sm bg-surface-2" />
          <span className="h-3 w-64 animate-pulse rounded-sm bg-surface-2" />
          <span className="h-24 w-full animate-pulse rounded-sm bg-surface-2" />
        </div>
      )}
    </Sheet>
  )
}
