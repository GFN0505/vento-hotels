// The words of the Assets & power tab (spec: stage-2-power-log.md; design #13 MaintPower), kept
// apart so they're tested without a browser. The server does the maths; these only format it.
import {
  dec,
  formatMoney,
  formatQuantity,
  formatRateDate,
  type PowerDelivery,
  type PowerLog,
  weekdayOf,
} from '@vento/shared'
import { shortName } from './board-model'

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// "Thu 19 Nov"
export const dayLabel = (date: string) =>
  `${WEEKDAYS[weekdayOf(date)]} ${formatRateDate(date, false)}`

// "19–25 Nov 2026", "28 Nov – 4 Dec 2026", "29 Dec 2026 – 4 Jan 2027"
export function rangeWords(from: string, to: string): string {
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${formatRateDate(from)} – ${formatRateDate(to)}`
  if (from.slice(0, 7) !== to.slice(0, 7)) {
    return `${formatRateDate(from, false)} – ${formatRateDate(to)}`
  }
  return `${Number(from.slice(8))}–${formatRateDate(to)}`
}

// "19–25 Nov 2026 · diesel at ₦1,150.00 per litre (last delivery)"
export function headerLine(log: Pick<PowerLog, 'window' | 'price'>): string {
  const range = rangeWords(log.window.from, log.window.to)
  return log.price
    ? `${range} · diesel at ${naira(log.price)} per litre (last delivery)`
    : `${range} · no diesel delivery logged yet`
}

// "−2.1 h vs the 7 days before"
export function gridChangeWords(average: string | null, previous: string | null): string {
  if (average === null) return 'No readings yet'
  if (previous === null) return 'No readings the 7 days before'
  const change = dec(average).minus(previous)
  if (change.isZero()) return 'Same as the 7 days before'
  return `${change.isNegative() ? '−' : '+'}${change.abs().toFixed(1)} h vs the 7 days before`
}

// "18,600 of 30,000 L · about 23 days"
export function tankWords(tank: PowerLog['tiles']['tank']): string {
  if (tank.capacity === 0) return 'Add a generator to see the tank'
  if (tank.dip === null) return 'No dip logged yet'
  const level = `${formatQuantity(tank.dip)} of ${formatQuantity(String(tank.capacity))} L`
  if (tank.daysLeft === null) return level
  return `${level} · about ${tank.daysLeft === 1 ? '1 day' : `${tank.daysLeft} days`}`
}

export const overTarget = (perRoom: string | null, target: string | null) =>
  perRoom !== null && target !== null && dec(perRoom).greaterThan(target)

// "Delivery 22 Nov: 4,000 L from Total Energies depot, Apapa · ₦4,600,000.00 · logged by Sani B."
export function deliveryWords(delivery: PowerDelivery): string {
  const from = delivery.supplier ? ` from ${delivery.supplier}` : ''
  return `Delivery ${formatRateDate(delivery.businessDate, false)}: ${formatQuantity(delivery.litres)} L${from} · ${naira(delivery.total)} · logged by ${shortName(delivery.byName)}`
}

// Today's row before it's saved says "To now"; saved, "To 18:00" (the time of the save).
export function todayWords(savedAt: string | null, timeZone: string): string {
  if (!savedAt) return 'To now'
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(savedAt))
  return `To ${clock}`
}
