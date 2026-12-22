// Restaurant and bar: the F&B manager's service, a waiter's tables and the cashier's shift.
import type { HomeWork } from '@vento/shared'
import { clock, plural } from '../home/figures-model'
import {
  ageSince,
  approvalsNeed,
  type Hero,
  minutesSince,
  type Need,
  type RoleTile,
  type RoleView,
  view,
} from './model-kit'

export function billsTile(pos: NonNullable<HomeWork['pos']>): RoleTile {
  return {
    key: 'bills',
    icon: 'bills',
    label: 'Open bills',
    value: String(pos.openBills),
    context: `${plural(pos.covers, 'cover')} today · ${pos.billed} billed`,
    tone: pos.pastClosing > 0 ? 'amber' : 'violet',
    to: '/pos',
  }
}

export const pastClosingNeed = (n: number): Need => ({
  key: 'past-closing',
  tone: 'amber',
  title: `${plural(n, 'bill')} open past closing`,
  detail: "Close them: they show on the owner's report.",
  to: '/pos',
})

const SLOW_TICKET = 20

export function fnbView(work: HomeWork, now: Date): RoleView {
  const pos = work.pos
  const tiles: RoleTile[] = []
  const needs: Need[] = []
  let hero: Hero | null = null
  if (pos) {
    hero = {
      ...billsTile(pos),
      context: `${plural(pos.covers, 'cover')} today · ${pos.billed} billed, waiting for payment`,
    }
    const oldest = pos.oldestTicketAt ? minutesSince(pos.oldestTicketAt, now) : null
    tiles.push(
      {
        key: 'tickets',
        icon: 'tickets',
        label: 'Tickets at the pass',
        value: String(pos.ticketsAtPass),
        context:
          oldest === null || !pos.oldestTicketAt
            ? 'Kitchen and bar are clear'
            : `Oldest ${ageSince(pos.oldestTicketAt, now)}`,
        tone: oldest !== null && oldest >= SLOW_TICKET ? 'amber' : 'slate',
        to: '/pos',
      },
      {
        key: 'unavailable',
        icon: 'unavailable',
        label: "86'd items",
        value: String(pos.unavailable),
        context: pos.unavailable === 0 ? 'Everything on the menu' : 'Off the menu today',
        tone: pos.unavailable > 0 ? 'amber' : 'slate',
        to: '/restaurant/menu',
      },
      {
        key: 'voids',
        icon: 'voids',
        label: 'Voids and comps today',
        value: String(pos.voids + pos.comps),
        context: `${plural(pos.voids, 'void')} · ${plural(pos.comps, 'comp')}`,
        tone: pos.voids + pos.comps > 0 ? 'amber' : 'slate',
        to: '/leakage',
      },
    )
    if (pos.pastClosing > 0) needs.push(pastClosingNeed(pos.pastClosing))
    for (const person of pos.voidsBy) {
      needs.push({
        key: `voids-${person.name}`,
        tone: 'blue',
        title: `${person.name}: ${[
          person.voids ? plural(person.voids, 'void') : null,
          person.comps ? plural(person.comps, 'comp') : null,
        ]
          .filter(Boolean)
          .join(', ')} today`,
        detail: 'Each with its reason on the voids report.',
        to: '/leakage',
      })
    }
  }
  const requisitions = work.stores?.requisitions
  if (requisitions) {
    tiles.push({
      key: 'requisitions',
      icon: 'requisitions',
      label: 'Kitchen and bar requisitions',
      value: String(requisitions.kitchenAndBar),
      context: requisitions.kitchenAndBar === 0 ? 'Nothing waiting' : 'Waiting to approve or issue',
      tone: 'slate',
      to: '/stores/requisitions',
    })
  }
  needs.push(...approvalsNeed(work.approvals))
  return view({
    hero,
    tiles,
    needs,
    list: pos?.outlets.length
      ? {
          heading: 'By outlet',
          rows: pos.outlets.map((outlet) => ({
            key: outlet.id,
            label: outlet.name,
            value: plural(outlet.open, 'open bill'),
            detail: `${plural(outlet.covers, 'cover')} today`,
            to: '/pos',
            search: { outlet: outlet.id },
          })),
        }
      : null,
  })
}

const OVER = 90

export function waiterView(work: HomeWork, now: Date): RoleView {
  const mine = work.myTables
  if (!mine) return view({})
  const long = mine.checks.filter(
    (check) => check.status === 'open' && minutesSince(check.openedAt, now) >= OVER,
  )
  return view({
    hero: {
      key: 'checks',
      icon: 'bills',
      label: 'Your open tables',
      value: String(mine.open),
      context:
        mine.open === 0
          ? 'No tables open. Open one from the table map.'
          : `${plural(mine.ticketsWaiting, 'ticket')} in the kitchen · ${mine.billed} waiting for payment`,
      tone: 'violet',
      to: '/pos',
    },
    tiles: [
      {
        key: 'tickets',
        icon: 'tickets',
        label: 'Sent, not ready yet',
        value: String(mine.ticketsWaiting),
        context: mine.ticketsWaiting === 0 ? 'Nothing waiting on the pass' : 'Tickets not bumped',
        tone: 'slate',
        to: '/pos',
      },
      {
        key: 'billed',
        icon: 'bills',
        label: 'Waiting for the bill',
        value: String(mine.billed),
        context: mine.billed === 0 ? 'No bills out' : 'Billed, not paid yet',
        tone: 'slate',
        to: '/pos',
      },
    ],
    needs: long.map((check) => ({
      key: `long-${check.id}`,
      tone: 'amber',
      title: `${check.place} open ${ageSince(check.openedAt, now)}`,
      detail: 'Check on the table, or bring the bill.',
      to: '/pos',
      search: { check: check.id },
    })),
    list: mine.checks.length
      ? {
          heading: 'Open checks',
          rows: mine.checks.map((check) => ({
            key: check.id,
            // The check number only when one table has two checks.
            label:
              mine.checks.filter((other) => other.place === check.place).length > 1
                ? `${check.place} · Check ${check.number}`
                : check.place,
            value: check.status === 'billed' ? 'Billed' : ageSince(check.openedAt, now),
            detail: `${plural(check.covers, 'cover')}${
              check.ticketsWaiting ? ` · ${check.ticketsWaiting} in the kitchen` : ''
            }`,
            tone: check.status === 'billed' ? 'blue' : undefined,
            to: '/pos',
            search: { check: check.id },
          })),
        }
      : null,
  })
}

// --- Cashier ---------------------------------------------------------------------------------------

const METHOD: Record<string, string> = {
  cash: 'Cash',
  bank_transfer: 'Transfer',
  pos_terminal: 'Card on the terminal',
  paystack: 'Paystack',
}

export function cashierView(work: HomeWork): RoleView {
  const cashier = work.cashier
  if (!cashier) return view({})
  const { shift } = cashier
  const zone = work.hotels[0]?.timeZone ?? 'Africa/Lagos'
  const taken = cashier.payments.reduce((sum, p) => sum + p.count, 0)
  const hero: Hero =
    shift.state === 'open'
      ? {
          key: 'shift',
          icon: 'shift',
          label: 'Your shift',
          value: `Open since ${clock(shift.openedAt, zone)}`,
          context: `Shift ${shift.number} · ${shift.drawerName} · ${plural(taken, 'payment')} taken`,
          tone: 'emerald',
          to: '/cash',
        }
      : shift.state === 'elsewhere'
        ? {
            key: 'shift',
            icon: 'shift',
            label: 'Your shift',
            value: 'Open elsewhere',
            context: `Shift ${shift.number} at ${shift.hotelName}. Close it there first.`,
            tone: 'amber',
            to: '/cash',
          }
        : {
            key: 'shift',
            icon: 'shift',
            label: 'Your shift',
            value: 'Not open',
            context: 'No shift open on this hotel yet.',
            tone: 'amber',
            to: '/cash',
            action: { label: 'Open shift', to: '/cash' },
          }
  const tiles: RoleTile[] = []
  if (cashier.billsToSettle !== null) {
    tiles.push({
      key: 'bills',
      icon: 'bills',
      label: 'Bills to settle',
      value: String(cashier.billsToSettle),
      context: cashier.billsToSettle === 0 ? 'Every bill settled' : 'Open or billed at the hotel',
      tone: cashier.billsToSettle > 0 ? 'blue' : 'emerald',
      to: '/pos',
    })
  }
  tiles.push({
    key: 'payments',
    icon: 'payments',
    label: 'Payments taken',
    value: String(taken),
    context: shift.state === 'open' ? 'On this shift, by count' : 'No shift open',
    tone: 'slate',
    to: '/cash',
  })
  const needs: Need[] = [
    ...(shift.state === 'none'
      ? [
          {
            key: 'open-shift',
            tone: 'amber' as const,
            title: 'Open your shift',
            detail: 'Count your float to start taking payments.',
            to: '/cash',
          },
        ]
      : []),
    ...approvalsNeed(work.approvals),
  ]
  return view({
    hero,
    tiles,
    needs,
    list: cashier.payments.length
      ? {
          heading: 'Payments on this shift',
          rows: cashier.payments.map((p) => ({
            key: p.method,
            label: METHOD[p.method] ?? p.method,
            value: String(p.count),
            detail: p.count === 1 ? 'payment' : 'payments',
            to: '/cash',
          })),
        }
      : null,
  })
}
