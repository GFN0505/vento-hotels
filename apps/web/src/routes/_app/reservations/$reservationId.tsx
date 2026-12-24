// One reservation (design #5 ReservationDetail). `take=deposit` reopens Take deposit, coming back
// from opening a cashier shift (fix brief steps-to-cut 2).
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { ReservationDetailPage } from '@/components/reservations/reservation-detail-page'
import { knownIds } from '@/lib/known-id'

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): { take?: 'deposit' | undefined } {
  return search.take === 'deposit' ? { take: 'deposit' } : {}
}

export const Route = createFileRoute('/_app/reservations/$reservationId')({
  beforeLoad: ({ params }) => knownIds(params.reservationId),
  staticData: { title: 'Reservation' },
  validateSearch: readSearch,
  component: ReservationRoute,
})

function ReservationRoute() {
  const { reservationId } = Route.useParams()
  const { take } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const opened = useCallback(
    () => void navigate({ search: {}, replace: true, resetScroll: false }),
    [navigate],
  )
  return (
    <ReservationDetailPage
      id={reservationId}
      takeDeposit={take === 'deposit'}
      onDepositOpened={opened}
    />
  )
}
