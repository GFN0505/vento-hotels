// Stores and finance: what to issue, receive or count today; did yesterday close cleanly.
import type { HomeWork } from '@vento/shared'
import { plural } from '../home/figures-model'
import {
  approvalsNeed,
  approvalsTile,
  type Hero,
  type Need,
  type RoleTile,
  type RoleView,
  shortDate,
  view,
} from './model-kit'

export function storesView(work: HomeWork): RoleView {
  const stores = work.stores
  if (!stores) return view({})
  const { requisitions, deliveries } = stores
  const tiles: RoleTile[] = []
  const needs: Need[] = []
  const hero: Hero | null = requisitions
    ? {
        key: 'issue',
        icon: 'requisitions',
        label: 'Requisitions to issue',
        value: String(requisitions.toIssue),
        context:
          requisitions.toApprove === 0
            ? 'Nothing waiting for approval'
            : `${requisitions.toApprove} more waiting for approval`,
        tone: 'violet',
        to: '/stores/requisitions',
      }
    : null
  if (deliveries) {
    tiles.push({
      key: 'deliveries',
      icon: 'deliveries',
      label: 'Deliveries due today',
      value: String(deliveries.due),
      context: deliveries.late > 0 ? `${deliveries.late} overdue` : 'None overdue',
      tone: deliveries.late > 0 ? 'amber' : 'slate',
      to: '/stores/orders',
    })
    if (deliveries.late > 0) {
      needs.push({
        key: 'late',
        tone: 'amber',
        title: `${plural(deliveries.late, 'delivery', 'deliveries')} overdue`,
        detail: 'Call the supplier or change the expected date.',
        to: '/stores/orders',
      })
    }
    if (deliveries.short > 0) {
      needs.push({
        key: 'short',
        tone: 'blue',
        title: `${plural(deliveries.short, 'order')} delivered short`,
        detail: 'Receive the rest, or close the order with a reason.',
        to: '/stores/orders',
      })
    }
  }
  if (stores.belowReorder !== null) {
    tiles.push({
      key: 'reorder',
      icon: 'reorder',
      label: 'Below reorder level',
      value: String(stores.belowReorder),
      context: stores.belowReorder === 0 ? 'Every item above its level' : 'Items to reorder',
      tone: stores.belowReorder > 0 ? 'amber' : 'slate',
      to: '/stores',
    })
  }
  if (stores.countsWaiting !== null) {
    tiles.push({
      key: 'counts',
      icon: 'counts',
      label: 'Counts waiting',
      value: String(stores.countsWaiting),
      context: stores.countsWaiting === 0 ? 'No count waiting' : 'For approval',
      tone: 'slate',
      to: '/stores',
    })
  }
  if (requisitions && requisitions.toIssueLate > 0) {
    needs.unshift({
      key: 'issue-late',
      tone: 'amber',
      title: `${plural(requisitions.toIssueLate, 'requisition')} from earlier days`,
      detail: 'Approved and still not issued. Issue them first.',
      to: '/stores/requisitions',
    })
  }
  return view({ hero, tiles, needs })
}

// --- Finance ---------------------------------------------------------------------------------------

export function financeView(work: HomeWork): RoleView {
  const finance = work.finance
  if (!finance) return view({ needs: approvalsNeed(work.approvals) })
  const { audits } = finance
  const closed = audits.filter((a) => a.closed).length
  const one = audits.length === 1 ? audits[0] : undefined
  const hero: Hero | null =
    audits.length === 0
      ? null
      : {
          key: 'audit',
          icon: 'audit',
          label: 'Night audit',
          value: one ? (one.closed ? 'Closed' : 'Not closed') : `${closed} of ${audits.length}`,
          context: one
            ? one.lastClosed
              ? `Last closed ${shortDate(one.lastClosed)}`
              : 'No day closed yet'
            : closed === audits.length
              ? 'Every hotel closed yesterday'
              : 'hotels closed yesterday',
          tone: closed === audits.length ? 'emerald' : 'amber',
          to: '/night-audit',
          progress: one ? undefined : { done: closed, of: audits.length, label: 'Closed' },
        }
  const tiles: RoleTile[] = []
  const needs: Need[] = []
  for (const audit of audits.filter((a) => !a.closed)) {
    needs.push({
      key: `audit-${audit.hotelId}`,
      tone: 'amber',
      title: `Night audit didn't run at ${audit.name}`,
      detail: audit.lastClosed
        ? `Last closed ${shortDate(audit.lastClosed)}. Yesterday's figures aren't final.`
        : 'No day closed yet.',
      to: '/night-audit',
    })
  }
  if (finance.paymentsNotMatched !== null) {
    tiles.push({
      key: 'unmatched',
      icon: 'unmatched',
      label: 'Payments not matched',
      value: String(finance.paymentsNotMatched),
      context:
        finance.oldestPaymentDays === null
          ? 'Every desk payment matched'
          : `Oldest ${plural(finance.oldestPaymentDays, 'day')}`,
      tone: (finance.overFlag ?? 0) > 0 ? 'amber' : 'slate',
      to: '/cash/matching',
    })
    if ((finance.overFlag ?? 0) > 0) {
      needs.push({
        key: 'over-flag',
        tone: 'amber',
        title: `${plural(finance.overFlag ?? 0, 'payment')} unmatched too long`,
        detail: "Past the hotel's flag days: they show on the owner's report.",
        to: '/cash/matching',
      })
    }
  }
  if (finance.unbalancedShifts !== null) {
    tiles.push({
      key: 'shifts',
      icon: 'shifts',
      label: 'Shifts with a difference',
      value: String(finance.unbalancedShifts),
      context: 'Last 7 days',
      tone: finance.unbalancedShifts > 0 ? 'amber' : 'slate',
      to: '/cash/shifts',
    })
  }
  if (finance.billsToApprove !== null) {
    tiles.push({
      key: 'bills',
      icon: 'bills',
      label: 'Bills to approve',
      value: String(finance.billsToApprove),
      context: `${finance.billsOverdue ?? 0} overdue · ${finance.billsDueThisWeek ?? 0} due this week`,
      tone: (finance.billsOverdue ?? 0) > 0 ? 'amber' : 'slate',
      to: '/finance/bills',
    })
    if ((finance.billsOverdue ?? 0) > 0) {
      needs.push({
        key: 'overdue',
        tone: 'amber',
        title: `${plural(finance.billsOverdue ?? 0, 'supplier bill')} overdue`,
        detail: 'Pay them or agree a new date with the supplier.',
        to: '/finance/bills',
      })
    }
  }
  tiles.push(approvalsTile(work.approvals))
  needs.push(...approvalsNeed(work.approvals))
  return view({
    hero,
    tiles,
    needs,
    list:
      audits.length > 1
        ? {
            heading: 'Night audit by hotel',
            rows: audits.map((a) => ({
              key: a.hotelId,
              label: a.name,
              value: a.closed ? 'Closed' : 'Not closed',
              detail: a.lastClosed ? `Last closed ${shortDate(a.lastClosed)}` : 'No day closed yet',
              tone: a.closed ? 'emerald' : 'amber',
              to: '/night-audit',
            })),
          }
        : null,
  })
}
