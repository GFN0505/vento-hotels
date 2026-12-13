// What housekeeping and maintenance add to Home's "Needs attention" (spec:
// docs/specs/stage-2-housekeeping-homes.md), from the same reads the role's figures make (TanStack
// Query shares them, so nothing is fetched twice): not-ready arrival rooms, unassigned dirty rooms and
// open discrepancies for the supervisor; urgent work orders on rooms in use for maintenance; open
// discrepancies and urgent work orders for the GM.
import { useQuery } from '@tanstack/react-query'
import { BedDouble, LogIn, ScanEye, ShieldAlert, SprayCan, TriangleAlert } from 'lucide-react'
import { orpc } from '@/lib/api'
import type { AttentionItem } from './attention'
import {
  blacklistedAttention,
  discrepancyAttention,
  type FloorAttention,
  maintenanceAttention,
  overbookedAttention,
  supervisorAttention,
  urgentAttention,
} from './floor-model'
import { boardQuery, useOpenDiscrepancies, workOrdersQuery } from './floor-queries'
import type { RoleFocus } from './role-focus'

const ICONS = {
  'not-ready': LogIn,
  unassigned: SprayCan,
  discrepancies: ScanEye,
  urgent: TriangleAlert,
  'urgent-in-use': TriangleAlert,
  overbooked: BedDouble,
} as const

const toItem = (item: FloorAttention): AttentionItem => ({
  key: item.key,
  icon: item.key.startsWith('blacklisted-')
    ? ShieldAlert
    : (ICONS[item.key as keyof typeof ICONS] ?? TriangleAlert),
  tone: item.tone,
  title: item.title,
  detail: item.detail,
  action: item.action,
})

export function useFloorAttention(
  live: RoleFocus['live'] | null,
  propertyId: string | undefined,
  readsDiscrepancies: boolean,
): AttentionItem[] {
  const input = { input: { propertyId: propertyId ?? '' } }
  const hotel = useQuery({
    ...orpc.home.hotel.queryOptions(input),
    enabled: live === 'hotel' && !!propertyId,
  })
  const hotelId = propertyId ?? ''
  const board = useQuery(boardQuery(hotelId, live === 'housekeeping' && !!propertyId))
  const discrepancies = useOpenDiscrepancies(
    hotelId,
    live === 'housekeeping' && readsDiscrepancies && !!propertyId,
  )
  const workOrders = useQuery(workOrdersQuery(hotelId, live === 'maintenance' && !!propertyId))
  const desk = useQuery({
    ...orpc.home.desk.queryOptions(input),
    enabled: live === 'desk' && !!propertyId,
  })
  let items: FloorAttention[] = []
  if (live === 'hotel' && hotel.data) {
    const { discrepanciesOpen, urgentWorkOrders, overbooked, blacklistedBookings } = hotel.data
    items = [
      ...blacklistedAttention(blacklistedBookings ?? [], hotelId),
      ...overbookedAttention(overbooked ?? [], hotelId),
      ...discrepancyAttention(discrepanciesOpen ?? 0),
      ...urgentAttention(urgentWorkOrders ?? 0),
    ]
  } else if (live === 'desk' && desk.data) {
    items = [
      ...blacklistedAttention(desk.data.blacklistedBookings ?? [], hotelId),
      ...overbookedAttention(desk.data.overbooked ?? [], hotelId),
    ]
  } else if (live === 'housekeeping' && board.data) {
    items = supervisorAttention(board.data, discrepancies)
  } else if (live === 'maintenance' && workOrders.data) {
    items = maintenanceAttention(workOrders.data)
  }
  return items.map(toItem)
}
