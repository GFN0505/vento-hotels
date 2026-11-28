// Everything a money change can alter on screen: folios, the front desk lists, the check-out sheet
// and Deposits held.
import { useQueryClient } from '@tanstack/react-query'
import { orpc } from '@/lib/api'

export const useRefresh = () => {
  const client = useQueryClient()
  return () => {
    for (const key of [
      orpc.folios.key(),
      orpc.frontDesk.key(),
      orpc.checkOut.key(),
      orpc.deposits.key(),
    ]) {
      void client.invalidateQueries({ queryKey: key })
    }
  }
}

export const reasonOk = (reason: string) => reason.trim().length >= 3
