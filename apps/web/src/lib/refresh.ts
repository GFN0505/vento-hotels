// One way to refresh what a write changed (fix brief D4, D46): name the areas, and every query
// under them loads again, wherever it shows (a header, a card, a list on another tab). Stale screens
// after a payment, an extension or a room move came from each dialog naming its own short list.
import { type QueryKey, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { orpc } from '@/lib/api'

// What a money write (payment, deposit, refund, void, transfer confirmed) can change on screen:
// folios, the reservation's header and activity, the front desk lists, the check-out sheet,
// Deposits held and the audit trails.
export const moneyKeys = (): QueryKey[] => [
  orpc.folios.key(),
  orpc.reservations.key(),
  orpc.frontDesk.key(),
  orpc.checkOut.key(),
  orpc.deposits.key(),
  orpc.audit.key(),
]

// What a stay change (extend, shorten, room move, check-in, check-out) can change on screen: the
// money's, the tape chart, housekeeping, approvals asked on the way, Home's figures and night
// audit's departures and arrivals.
export const stayKeys = (): QueryKey[] => [
  ...moneyKeys(),
  orpc.tapeChart.key(),
  orpc.housekeeping.key(),
  orpc.approvals.key(),
  orpc.home.key(),
  orpc.nightAudit.key(),
]

export function useInvalidate() {
  const client = useQueryClient()
  return useCallback(
    (keys: readonly QueryKey[]) =>
      Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey }))).then(() => {}),
    [client],
  )
}

// After a money write: refresh everything it can change.
export function useMoneyRefresh() {
  const invalidate = useInvalidate()
  return useCallback(() => invalidate(moneyKeys()), [invalidate])
}
