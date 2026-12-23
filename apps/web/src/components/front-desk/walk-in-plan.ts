// The walk-in's rate plan (fix brief D24): the one picked, else one the stay can book (no
// restriction broken, e.g. the Festive season's 2-night minimum on a 1-night walk-in): the base
// plan if it can, else the first that can. Only when none can, the base plan, whose restriction
// then asks for a reason.
type Plan = { ratePlanId: string; breaks: readonly unknown[] }

export function walkInPlan<P extends Plan>(
  plans: readonly P[],
  picked: string | undefined,
  basePlanId: string | null | undefined,
): P | undefined {
  const bookable = plans.filter((p) => p.breaks.length === 0)
  return (
    plans.find((p) => p.ratePlanId === picked) ??
    bookable.find((p) => p.ratePlanId === basePlanId) ??
    bookable[0] ??
    plans.find((p) => p.ratePlanId === basePlanId) ??
    plans[0]
  )
}
