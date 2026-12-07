// The reads behind the housekeeping and maintenance Homes (spec: stage-2-housekeeping-homes.md):
// the same queries as their screens, refreshed as often as those screens refresh them, so a Home left
// open keeps up (the figures, the attention list and the screens share one cached copy). Leakage and
// Assets & power don't poll, so neither do their parts here.
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { orpc } from '@/lib/api'
import { discrepanciesOf, type OpenDiscrepancies } from './floor-model'

// As REFRESH_MS in housekeeping/board-page.tsx, housekeeping/my-rooms-page.tsx and
// maintenance/board-page.tsx (not imported: those pages are their own chunks).
export const BOARD_REFRESH_MS = 5_000
export const MY_ROOMS_REFRESH_MS = 30_000
export const WORK_ORDERS_REFRESH_MS = 5_000

const input = (propertyId: string) => ({ input: { propertyId } })

export const boardQuery = (propertyId: string, enabled = true) => ({
  ...orpc.housekeeping.board.queryOptions(input(propertyId)),
  refetchInterval: BOARD_REFRESH_MS,
  enabled,
})

export const myRoomsQuery = (propertyId: string) => ({
  ...orpc.housekeeping.myRooms.queryOptions(input(propertyId)),
  refetchInterval: MY_ROOMS_REFRESH_MS,
})

export const workOrdersQuery = (propertyId: string, enabled = true) => ({
  ...orpc.workOrders.board.queryOptions(input(propertyId)),
  refetchInterval: WORK_ORDERS_REFRESH_MS,
  enabled,
})

// Null while it can't be read (no permission, not loaded, or offline: it isn't kept on the device).
export function useOpenDiscrepancies(
  propertyId: string,
  enabled: boolean,
): OpenDiscrepancies | null {
  const query = useQuery({
    ...orpc.roomChecks.discrepancies.queryOptions(input(propertyId)),
    enabled,
  })
  return enabled && query.data ? discrepanciesOf(query.data.items) : null
}

// The time now, moving every 30 seconds: how long a work order has been open keeps counting.
export function useClock(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}
