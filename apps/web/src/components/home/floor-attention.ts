// What housekeeping and maintenance add to Home's "Needs attention" (spec:
// docs/specs/stage-2-housekeeping-homes.md), from the same reads the role's figures make (TanStack
// Query shares them, so nothing is fetched twice): not-ready arrival rooms, unassigned dirty rooms and
// open discrepancies for the supervisor; urgent work orders on rooms in use for maintenance; open
// discrepancies and urgent work orders for the GM.
import { useQuery } from '@tanstack/react-query'
import { LogIn, ScanEye, SprayCan, TriangleAlert } from 'lucide-react'
import { orpc } from '@/lib/api'
import type { AttentionItem } from './attention'
import {
  discrepancyAttention,
  type FloorAttention,
  maintenanceAttention,
  supervisorAttention,
  urgentAttention,
} from './floor-model'
import type { RoleFocus } from './role-focus'

const ICONS = {
  'not-ready': LogIn,
  unassigned: SprayCan,
  discrepancies: ScanEye,
  urgent: TriangleAlert,
  'urgent-in-use': TriangleAlert,
} as const

const toItem = (item: FloorAttention): AttentionItem => ({
  key: item.key,
  icon: ICONS[item.key as keyof typeof ICONS] ?? TriangleAlert,
  tone: item.tone,
  title: item.title,
  detail: item.detail,
  action: {
    label: item.action.label,
    to: item.action.to as NonNullable<AttentionItem['action']>['to'],
    search: item.action.search,
  },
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
  const board = useQuery({
    ...orpc.housekeeping.board.queryOptions(input),
    enabled: live === 'housekeeping' && !!propertyId,
  })
  const discrepancies = useQuery({
    ...orpc.roomChecks.discrepancies.queryOptions(input),
    enabled: live === 'housekeeping' && readsDiscrepancies && !!propertyId,
  })
  const workOrders = useQuery({
    ...orpc.workOrders.board.queryOptions(input),
    enabled: live === 'maintenance' && !!propertyId,
  })
  let items: FloorAttention[] = []
  if (live === 'hotel' && hotel.data) {
    const { discrepanciesOpen, urgentWorkOrders } = hotel.data
    items = [
      ...discrepancyAttention(discrepanciesOpen ?? 0),
      ...urgentAttention(urgentWorkOrders ?? 0),
    ]
  } else if (live === 'housekeeping' && board.data) {
    const rooms = discrepancies.data
      ? [...new Set(discrepancies.data.items.map((item) => item.roomNumber))]
      : null
    items = supervisorAttention(board.data, rooms)
  } else if (live === 'maintenance' && workOrders.data) {
    items = maintenanceAttention(workOrders.data)
  }
  return items.map(toItem)
}
