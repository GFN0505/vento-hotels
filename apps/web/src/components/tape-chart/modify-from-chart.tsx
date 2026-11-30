// Modify (brick 6's dialog) opened from the chart (E, or the bar card): loads the reservation it
// needs first. From the extend popover it starts at the dragged departure (a stay not covered
// asks for a payment or Pay later there, brick 13b).
import { useQuery } from '@tanstack/react-query'
import { ModifyDialog } from '@/components/reservations/modify-dialog'
import { orpc } from '@/lib/api'

export function ModifyFromChart({
  reservationId,
  departure,
  onClose,
}: {
  reservationId: string
  departure?: string | undefined
  onClose: () => void
}) {
  const detail = useQuery(orpc.reservations.get.queryOptions({ input: { id: reservationId } }))
  if (!detail.data) return null
  return <ModifyDialog detail={detail.data} departure={departure} onClose={onClose} />
}
