// The maintenance board's rules (spec: stage-2-work-orders.md, flow 4), kept apart so they're
// tested without a browser: the area chips, the columns, the header line and each card's words.
import {
  WORK_ORDER_AREA_LABELS,
  WORK_ORDER_CATEGORY_LABELS,
  WORK_ORDER_COLUMNS,
  type WorkOrderBoard,
  type WorkOrderCard,
  type WorkOrderColumn,
  workOrderHeadline,
} from '@vento/shared'
import type { AreaFilter } from './board-filters'

export { AREA_FILTER_LABELS, AREA_FILTERS, type AreaFilter, isAreaFilter } from './board-filters'

export function matchesArea(
  card: WorkOrderCard,
  filter: AreaFilter,
  memberId: string | undefined,
): boolean {
  if (filter === 'all') return true
  if (filter === 'mine') return Boolean(memberId) && card.assignee?.id === memberId
  return card.area === filter
}

// Each column's cards, in the server's order (urgent first, then the oldest).
export function lanesOf(items: readonly WorkOrderCard[]): Record<WorkOrderColumn, WorkOrderCard[]> {
  const lanes = Object.fromEntries(WORK_ORDER_COLUMNS.map((c) => [c, []])) as unknown as Record<
    WorkOrderColumn,
    WorkOrderCard[]
  >
  for (const card of items) lanes[card.status === 'closed' ? 'resolved' : card.status].push(card)
  return lanes
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// "6 open · 2 urgent · 2 rooms out of order"
export function boardLine(counts: WorkOrderBoard['counts']): string {
  return [
    `${counts.open} open`,
    `${counts.urgent} urgent`,
    `${plural(counts.outOfOrder, 'room', 'rooms')} out of order`,
  ].join(' · ')
}

type Words = Pick<WorkOrderCard, 'room' | 'location' | 'title' | 'category' | 'area'>

// The device's saved copy keeps no typed words (offline/saved-data.ts): offline a card says its
// category ("AC") and area ("Kitchen") instead of what was typed.
export const titleOf = (card: Pick<WorkOrderCard, 'title' | 'category'>) =>
  card.title || WORK_ORDER_CATEGORY_LABELS[card.category]
export const placeOf = (card: Pick<WorkOrderCard, 'location' | 'area'>) =>
  card.location ?? WORK_ORDER_AREA_LABELS[card.area]

// "503 · AC not cooling", "Lobby lift · Door sensor sticking"
export const headlineOf = (card: Words) =>
  workOrderHeadline({
    roomNumber: card.room?.number ?? null,
    location: card.room ? card.location : placeOf(card),
    title: titleOf(card),
  })

// Occupied while a guest is in (a stayover or due out), otherwise vacant.
export const occupiedWords = (card: WorkOrderCard) =>
  card.room
    ? card.room.occupancy === 'stayover' || card.room.occupancy === 'due_out'
      ? 'Occupied'
      : 'Vacant'
    : null

// "SB" for Sani Bello.
export const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')

// "Sani B."
export const shortName = (name: string) => {
  const [first, ...rest] = name.trim().split(/\s+/)
  const last = rest.at(-1)
  return last ? `${first} ${last.slice(0, 1)}.` : (first ?? name)
}

// 07:40 in the hotel's time zone.
export const clockAt = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).format(
    new Date(iso),
  )
