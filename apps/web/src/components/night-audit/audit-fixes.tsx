// The fixes, opened over the wizard and unchanged from their own bricks: check-out (brick 10),
// Extend and Change dates (brick 6's Modify; Extend starts one night later), check-in (brick 8),
// Mark no-show with its waiver and Cancel (brick 6). When one closes, the checks are read again.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { addDays } from '@vento/shared'
import { CheckInSheet } from '@/components/front-desk/check-in-sheet'
import { CheckOutSheet } from '@/components/front-desk/check-out-sheet'
import { EndDialog } from '@/components/reservations/end-dialog'
import { ModifyDialog } from '@/components/reservations/modify-dialog'
import { orpc } from '@/lib/api'

export type Fix =
  | { kind: 'check_out'; stayId: string }
  | { kind: 'extend'; reservationId: string; departure: string }
  | { kind: 'modify'; reservationId: string }
  | { kind: 'check_in'; stayId: string }
  | { kind: 'no_show' | 'cancel'; reservationId: string }

type Props = {
  fix: Fix | null
  propertyId: string
  businessDate: string
  onClose: () => void
}

export function AuditFixes({ fix, propertyId, businessDate, onClose }: Props) {
  const client = useQueryClient()
  if (!fix) return null
  const close = () => {
    void client.invalidateQueries({ queryKey: orpc.nightAudit.key() })
    onClose()
  }
  if (fix.kind === 'check_out') return <CheckOutSheet stayId={fix.stayId} onClose={close} />
  if (fix.kind === 'check_in') {
    return (
      <CheckInSheet target={{ stayId: fix.stayId, propertyId, businessDate }} onClose={close} />
    )
  }
  // An overdue departure extends to the night after the business date.
  const extendTo =
    fix.kind === 'extend'
      ? addDays(fix.departure > businessDate ? fix.departure : businessDate, 1)
      : undefined
  return <WithReservation fix={fix} extendTo={extendTo} onClose={close} />
}

// Modify and the end dialogs read the whole reservation first.
function WithReservation({
  fix,
  extendTo,
  onClose,
}: {
  fix: Exclude<Fix, { kind: 'check_out' | 'check_in' }>
  extendTo: string | undefined
  onClose: () => void
}) {
  const detail = useQuery(orpc.reservations.get.queryOptions({ input: { id: fix.reservationId } }))
  if (!detail.data) return null
  if (fix.kind === 'extend') {
    return <ModifyDialog detail={detail.data} departure={extendTo} onClose={onClose} />
  }
  if (fix.kind === 'modify') return <ModifyDialog detail={detail.data} onClose={onClose} />
  return <EndDialog detail={detail.data} mode={fix.kind} onClose={onClose} />
}
