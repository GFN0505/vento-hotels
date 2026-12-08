// What the sync queue shows for the device's outbox (spec: stage-2-sync-queue.md), kept apart so
// it's tested without a browser. Every command kind reads the same way: its kind's name from the
// table below (a kind added later reads "Change" until it gets one), its label as the title, and
// Vento's own words as the body.
import { canDiscard, canRetry, type Problem, type Queued } from './outbox-rules'

const KIND_NAMES: Record<string, string> = {
  'rooms.setStatus': 'Room status',
  'stays.checkIn': 'Check-in',
  'payments.take': 'Payment',
  'housekeeping.progress': 'My rooms',
  'housekeeping.inspect': 'Inspection',
  'workOrders.report': 'Fault report',
  'roomChecks.submit': 'Room check',
  'minibar.post': 'Minibar',
  'lostItems.log': 'Lost and found',
  'powerLog.save': 'Power log',
  'pos.check.open': 'Open check',
  'pos.check.addLines': 'Add items',
  'pos.check.setCovers': 'Change covers',
  'pos.check.send': 'Send to kitchen',
  'pos.check.voidUnsent': 'Remove item',
  'pos.check.voidSent': 'Void after send',
  'pos.check.comp': 'Comp item',
  'pos.check.bill': 'Bill',
  'pos.check.split': 'Split check',
  'pos.check.merge': 'Merge checks',
  'pos.check.pay': 'Payment',
  'pos.check.postToRoom': 'Post to room',
  'print.ticket': 'Kitchen ticket printed',
}

export const kindName = (kind: string) => KIND_NAMES[kind] ?? 'Change'

// When the change was made on the device: a room check carries its check time instead.
export const savedAt = (item: Queued): string =>
  'occurredAt' in item.input ? item.input.occurredAt : item.input.checkedAt

export type SyncQueueView = {
  // The signed-in person's changes Vento didn't apply, oldest first.
  attention: Queued[]
  // The signed-in person's changes still to send, oldest first.
  waiting: Queued[]
  // Everyone else's on this device: counted, never shown (a shared device).
  others: number
}

export function syncQueueView(
  list: readonly Queued[],
  memberId: string | undefined,
): SyncQueueView {
  const mine = list.filter((item) => item.memberId === memberId)
  return {
    attention: mine.filter((item) => item.state === 'attention'),
    waiting: mine.filter((item) => item.state === 'waiting'),
    others: list.length - mine.length,
  }
}

// For the top bar's chip: how many of this person's changes are still on the device, and whether
// any needs them.
export function syncCount(list: readonly Queued[], memberId: string | undefined) {
  const view = syncQueueView(list, memberId)
  return { total: view.attention.length + view.waiting.length, needsYou: view.attention.length }
}

export const problemOf = (item: Queued): Problem => item.problem ?? 'refused'

export type ItemAction = 'ok' | 'retry' | 'open-check-in' | 'discard'

// What a person can do with a change that needs them. A change Vento kept out by a later one is in
// the history already, so OK clears it; anything Vento never recorded can be retried (not a
// check-in: its sealed details are gone) or opened again, and discarded after a confirm. A payment
// can't be discarded (canDiscard): it stays until Vento has it.
export function actionsOf(item: Queued): ItemAction[] {
  if (item.state !== 'attention') return []
  if (problemOf(item) === 'kept') return ['ok']
  const actions: ItemAction[] = []
  if (item.kind === 'stays.checkIn') actions.push('open-check-in')
  else if (canRetry(item)) actions.push('retry')
  if (canDiscard(item)) actions.push('discard')
  return actions
}

// A line under a refused payment: why there's no Discard.
export const noteOf = (item: Queued): string | undefined =>
  item.kind === 'payments.take' && item.state === 'attention'
    ? 'Payments stay here until Vento has them, so the money is always accounted for. Retry once the reason is fixed, or show this to your GM.'
    : undefined

export const badgeOf = (item: Queued) =>
  problemOf(item) === 'kept' ? 'Changed meanwhile' : 'Needs you'

// Vento's words for the card's body. The queue stores "502 marked dirty: <reason>" so a page that
// shows only the message names the change; under the card's title the reason alone reads better.
// Items saved before brick 5 may have no words kept.
export function bodyOf(item: Queued): string {
  if (!item.message) {
    return problemOf(item) === 'kept'
      ? 'Someone changed this after you did, so Vento kept their change.'
      : "Vento didn't apply this change."
  }
  const prefix = `${item.label}: `
  return item.message.startsWith(prefix) ? item.message.slice(prefix.length) : item.message
}

// The hotel a change belongs to, for the line under it when the group has several.
export function hotelIdOf(item: Queued): string | undefined {
  if ('propertyId' in item && typeof item.propertyId === 'string') return item.propertyId
  const input = item.input as { propertyId?: unknown }
  return typeof input.propertyId === 'string' ? input.propertyId : undefined
}

// The confirm before a discard (ux-writing rule 4): the title asks, the body says what is lost and
// what to do instead, the button repeats the action.
export function discardCopy(item: Queued): { title: string; body: string; confirm: string } {
  if (item.kind === 'stays.checkIn') {
    return {
      title: `Discard ${item.guestName}'s check-in to ${item.roomNumber}?`,
      body: `It's removed from this device. The ID details typed for it were already deleted. Check ${item.guestName} in again from Arrivals.`,
      confirm: 'Discard check-in',
    }
  }
  return {
    title: `Discard “${item.label}”?`,
    body: 'Vento never recorded this change. It is removed from this device; make it again if it is still needed.',
    confirm: 'Discard change',
  }
}
