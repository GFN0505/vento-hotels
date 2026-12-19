// Sharing each hotel's service charge pool (spec: stage-5-service-charge.md, "Share"): pure
// arithmetic on decimal.js. The retained % comes off first (rounded once, half-up); what is left is
// shared by points × days worked, each share rounded half-up, and the kobo the rounding leaves over
// go to the first sharer, so the shares always add up to exactly what was shared.
import { type Decimal, dec, toAmount } from '@vento/shared'

export type PoolInput = { propertyId: string; collected: string; retainedPercent: string }
// Someone who shares their (first) hotel's pool: their points and days worked in the month.
export type Sharer = { employeeId: string; propertyId: string; points: string; days: number }
export type PoolOutcome = PoolInput & {
  retained: string
  shared: string
  units: string
  sharers: number
}

const ZERO = dec('0')

export function sharePools(
  pools: readonly PoolInput[],
  sharers: readonly Sharer[],
): { pools: PoolOutcome[]; shares: Map<string, string> } {
  const shares = new Map<string, string>()
  const out: PoolOutcome[] = []
  for (const pool of pools) {
    const collected = dec(pool.collected)
    // Corrections bigger than the month's service charge leave nothing to keep or share.
    const retained = collected.greaterThan(0)
      ? dec(toAmount(collected.times(pool.retainedPercent).div(100)))
      : ZERO
    const pot = collected.greaterThan(0) ? collected.minus(retained) : ZERO
    const members = sharers
      .filter((s) => s.propertyId === pool.propertyId)
      .map((s) => ({ ...s, units: dec(s.points).times(s.days) }))
    const units = members.reduce<Decimal>((t, s) => t.plus(s.units), ZERO)
    const working = members.filter((s) => s.units.greaterThan(0))
    for (const s of members) shares.set(s.employeeId, '0.00')
    let shared = ZERO
    if (units.greaterThan(0) && pot.greaterThan(0)) {
      const each = working.map((s) => ({
        id: s.employeeId,
        amount: dec(toAmount(pot.times(s.units).div(units))),
      }))
      const left = pot.minus(each.reduce<Decimal>((t, e) => t.plus(e.amount), ZERO))
      const first = each[0]
      if (first) first.amount = first.amount.plus(left)
      for (const e of each) shares.set(e.id, toAmount(e.amount))
      shared = pot
    }
    out.push({
      ...pool,
      collected: toAmount(collected),
      retained: toAmount(retained),
      shared: toAmount(shared),
      units: units.toFixed(1),
      sharers: units.greaterThan(0) && pot.greaterThan(0) ? working.length : 0,
    })
  }
  return { pools: out, shares }
}
