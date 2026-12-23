// Faults and work orders (spec: docs/specs/stage-2-work-orders.md, docs/DOMAIN.md "Work order"): the
// words, limits and pure rules the API and the web app share. A work order moves
// open → assigned → in_progress → resolved → closed; Start from open is allowed; Reopen is
// resolved → in_progress. Closed leaves the board.
import { z } from 'zod'
import type { OutOfOrderReason } from './tape-chart.ts'

export const WORK_ORDER_STATUSES = [
  'open',
  'assigned',
  'in_progress',
  'resolved',
  'closed',
] as const
export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number]

export const WORK_ORDER_STATUS_LABELS: Record<WorkOrderStatus, string> = {
  open: 'Open',
  assigned: 'Assigned',
  in_progress: 'In progress',
  resolved: 'Resolved',
  closed: 'Closed',
}

// Where it is: a room of the hotel, or somewhere else with a location ("Lobby lift").
export const WORK_ORDER_AREAS = ['room', 'public', 'kitchen', 'plant'] as const
export type WorkOrderArea = (typeof WORK_ORDER_AREAS)[number]
export const WORK_ORDER_AREA_LABELS: Record<WorkOrderArea, string> = {
  room: 'Room',
  public: 'Public area',
  kitchen: 'Kitchen',
  plant: 'Plant & power',
}

export const WORK_ORDER_CATEGORIES = [
  'ac',
  'plumbing',
  'electrical',
  'tv_internet',
  'door_lock',
  'furniture',
  'other',
] as const
export type WorkOrderCategory = (typeof WORK_ORDER_CATEGORIES)[number]
export const WORK_ORDER_CATEGORY_LABELS: Record<WorkOrderCategory, string> = {
  ac: 'AC',
  plumbing: 'Plumbing',
  electrical: 'Electrical',
  tv_internet: 'TV & internet',
  door_lock: 'Door & lock',
  furniture: 'Furniture',
  other: 'Other',
}

// A few quick picks per category that fill "What's wrong".
export const WORK_ORDER_QUICK_PICKS: Record<WorkOrderCategory, readonly string[]> = {
  ac: ['Not cooling', 'Leaking water', 'Noisy', 'Remote not working'],
  plumbing: ['No hot water', 'Leaking', 'Toilet blocked', 'Low pressure'],
  electrical: ['No power', 'Light not working', 'Socket not working'],
  tv_internet: ['TV not working', 'No Wi-Fi', 'No channels'],
  door_lock: ['Key card not working', 'Lock battery low', "Door won't close"],
  furniture: ['Broken chair', 'Bed damaged', 'Wardrobe door broken'],
  other: ['Bad smell', 'Pests', 'Window broken'],
}

export const WORK_ORDER_PRIORITIES = ['normal', 'urgent'] as const
export type WorkOrderPriority = (typeof WORK_ORDER_PRIORITIES)[number]

export const WORK_ORDER_TITLE_MIN = 2
export const WORK_ORDER_TITLE_MAX = 120
export const WORK_ORDER_LOCATION_MIN = 2
export const WORK_ORDER_LOCATION_MAX = 60
export const WORK_ORDER_NOTE_MIN = 2
export const WORK_ORDER_NOTE_MAX = 300
// One photo per work order, downscaled on the phone to 1600px JPEG; the API caps it at 5 MB.
export const WORK_ORDER_PHOTO_MAX_BYTES = 5 * 1024 * 1024
// JPEG only: the phone re-encodes every photo to JPEG, which drops its metadata.
export const WORK_ORDER_PHOTO_TYPES = ['image/jpeg'] as const
export type WorkOrderPhotoType = (typeof WORK_ORDER_PHOTO_TYPES)[number]
export const WORK_ORDER_PHOTO_TOO_LARGE = 'That photo is over 5 MB. Take it again.'
export const WORK_ORDER_PHOTO_WRONG_FILE = "That isn't a photo. Take a photo of the fault."
// A report from the outbox older than this is dated when it reaches the server (a phone clock far
// behind can't backdate it).
export const WORK_ORDER_MAX_AGE_DAYS = 7
// A viewed photo's link works this long.
export const WORK_ORDER_PHOTO_LINK_SECONDS = 60

// "WO-0013": numbered per hotel, never reused.
export function workOrderNumber(n: number): string {
  return `WO-${String(n).padStart(4, '0')}`
}

// "503 · AC not cooling", or "Lobby lift · Door sensor".
export function workOrderHeadline(order: {
  roomNumber: string | null
  location: string | null
  title: string
}): string {
  const where = order.roomNumber ?? order.location
  return where ? `${where} · ${order.title}` : order.title
}

// The Stage 1 out-of-order reason a work order's category gives (Put out of order).
export function oooReasonOf(category: WorkOrderCategory): {
  reason: OutOfOrderReason
  reasonText?: string
} {
  if (category === 'ac' || category === 'plumbing' || category === 'electrical') {
    return { reason: category }
  }
  return { reason: 'other', reasonText: WORK_ORDER_CATEGORY_LABELS[category] }
}

// What can be done to a work order in a status (the panel's actions; the server checks again).
export type WorkOrderAction = 'assign' | 'start' | 'resolve' | 'reopen' | 'close'
const ALLOWED: Record<WorkOrderStatus, readonly WorkOrderAction[]> = {
  open: ['assign', 'start'],
  assigned: ['assign', 'start'],
  in_progress: ['resolve'],
  resolved: ['reopen', 'close'],
  closed: [],
}
export function canDo(status: WorkOrderStatus, action: WorkOrderAction): boolean {
  return ALLOWED[status].includes(action)
}

// Not resolved yet: the room shows a wrench (board tile, room card, front desk rows, tape chart).
export const FAULT_STATUSES: readonly WorkOrderStatus[] = ['open', 'assigned', 'in_progress']
export const isOpenFault = (status: WorkOrderStatus) => FAULT_STATUSES.includes(status)

// The board's columns. Resolved shows only on the business date it was resolved; closed leaves.
export const WORK_ORDER_COLUMNS = ['open', 'assigned', 'in_progress', 'resolved'] as const
export type WorkOrderColumn = (typeof WORK_ORDER_COLUMNS)[number]
export const WORK_ORDER_COLUMN_LABELS: Record<WorkOrderColumn, string> = {
  open: 'Open',
  assigned: 'Assigned',
  in_progress: 'In progress',
  resolved: 'Resolved today',
}

export function columnOf(
  order: { status: WorkOrderStatus; resolvedBusinessDate: string | null },
  businessDate: string,
): WorkOrderColumn | null {
  if (order.status === 'closed') return null
  if (order.status === 'resolved') {
    return order.resolvedBusinessDate === businessDate ? 'resolved' : null
  }
  return order.status
}

// Urgent first, then the oldest report.
export function compareWorkOrders(
  a: { priority: WorkOrderPriority; reportedAt: string; number: string },
  b: { priority: WorkOrderPriority; reportedAt: string; number: string },
): number {
  if (a.priority !== b.priority) return a.priority === 'urgent' ? -1 : 1
  if (a.reportedAt !== b.reportedAt) return a.reportedAt < b.reportedAt ? -1 : 1
  return a.number.localeCompare(b.number)
}

// "1 h 10 min", "45 min", "3 days": how long it has been open.
export function workOrderAge(fromIso: string, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - new Date(fromIso).getTime()) / 60_000))
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`
  const days = Math.floor(hours / 24)
  return days === 1 ? '1 day' : `${days} days`
}

// The wrench on a room: its first work order not resolved yet (urgent first, then oldest), and how
// many more there are.
export const roomFaultSchema = z.object({
  number: z.string(),
  title: z.string(),
  more: z.number().int(),
})
export type RoomFault = z.infer<typeof roomFaultSchema>

// "Wrench · WO-0013 AC not cooling" (+ "and 1 more"), for screen readers and titles.
export function faultWords(fault: RoomFault): string {
  return `${fault.number} ${fault.title}${fault.more ? ` and ${fault.more} more` : ''}`
}

// The toast once the server has it: "Work order WO-0013 · Room 503 · AC not cooling".
export function reportedWords(order: {
  number: string
  roomNumber: string | null
  location: string | null
  title: string
}): string {
  const where = order.roomNumber ? `Room ${order.roomNumber}` : order.location
  return `Work order ${order.number}${where ? ` · ${where}` : ''} · ${order.title}`
}

// Said when a fault is saved on the phone with no connection (plan ⚑ 7).
export const FAULT_SAVED_OFFLINE = "Saved on this device · sends when you're back online"
