// Words for the Travel agents pages (spec: stage-4-travel-agents, "UI copy").
import { formatCommission } from '@vento/shared'

export const plansLabel = (count: number) =>
  count === 1 ? '1 linked plan' : `${count} linked plans`
export const bookingsLabel = (count: number) => (count === 1 ? '1 booking' : `${count} bookings`)
export const roomNightsLabel = (count: number) =>
  count === 1 ? '1 room night' : `${count.toLocaleString('en-GB')} room nights`

// What follows the agency's name on a reservation: "ref SKY-55821 · commission 10% (not tracked)".
export function agentDetailLine(agent: {
  reference: string | null
  commissionPercent: string | null
}): string {
  const commission = formatCommission(agent.commissionPercent)
  return [
    agent.reference ? `ref ${agent.reference}` : null,
    commission ? `commission ${commission} (not tracked)` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}
