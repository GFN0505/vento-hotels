// Steps-to-cut 5: the words under Charge late check-out's prefilled price, from the hotel's rule.
import type { LateCheckOutPrice } from '@vento/shared'
import { naira } from '../reservations/format'

function share(percent: string): string {
  if (percent === '100') return 'A full night'
  if (percent === '50') return 'Half a night'
  return `${percent}% of a night`
}

export function lateCheckOutHint(p: LateCheckOutPrice): string | undefined {
  if (!p.price || !p.nightRate || !p.halfUntil) return undefined
  const when = p.after ? `leaving after ${p.halfUntil}` : `leaving by ${p.halfUntil}`
  return `${share(p.percent)} at ${naira(p.nightRate)}, ${when}: the hotel's late check-out rule. Change the price if you agreed another.`
}
