// Words for payroll runs (spec: stage-5-payroll-run.md, "UI copy"). Pure, so they are tested
// without a browser.
import {
  daysWorkedWords,
  dec,
  formatMoney,
  formatRateDate,
  monthLabel,
  type PayrollChanges,
  type PayrollLine,
  type PayrollRunStatus,
} from '@vento/shared'

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })
export const longDate = (date: string) => formatRateDate(date, true)

export const STATUS_TONES: Record<PayrollRunStatus, 'slate' | 'amber' | 'blue' | 'emerald'> = {
  draft: 'slate',
  reviewed: 'amber',
  approved: 'blue',
  paid: 'emerald',
  discarded: 'slate',
}

// "PAYE ₦22,557.50 · Pension ₦19,200.00 · NHF ₦3,750.00"
export function deductionLine(
  line: Pick<PayrollLine, 'paye' | 'pension' | 'nhf' | 'otherDeductions'>,
) {
  return [
    `PAYE ${naira(line.paye)}`,
    `Pension ${naira(line.pension)}`,
    `NHF ${naira(line.nhf)}`,
    line.otherDeductions !== '0.00' ? `Other ${naira(line.otherDeductions)}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

// The review's groups, in the spec's words, leaving out the empty ones.
export function changeGroups(changes: PayrollChanges) {
  return [
    { title: 'Joined', items: changes.joined },
    { title: 'Left', items: changes.left },
    { title: 'Pay changed', items: changes.payChanged },
    { title: 'Bank changed', items: changes.bankChanged },
    { title: 'Missing bank details', items: changes.missingBank },
  ].filter((g) => g.items.length > 0)
}

// "What changed since October", or the first run's heading.
export const changesTitle = (since: string | null) =>
  since ? `What changed since ${monthLabel(since, false)}` : 'Before the first run'

// "2 people aren't on the bank schedule (missing bank details or nothing to pay): ₦… held."
export function heldWords(held: { count: number; amount: string }): string | null {
  if (held.count === 0) return null
  const who = held.count === 1 ? "1 person isn't" : `${held.count} people aren't`
  return `${who} on the bank schedule (missing bank details or nothing to pay): ${naira(held.amount)} held.`
}

// The owner's own run reads "Approved by you (owner)" to her, "Self-approved by …" to others.
export const approvedWords = (
  run: { approvedByName: string | null; selfApproved: boolean },
  owner: boolean,
) =>
  !run.approvedByName
    ? null
    : run.selfApproved
      ? owner
        ? 'Approved by you (owner)'
        : `Self-approved by ${run.approvedByName} (owner)`
      : `Approved by ${run.approvedByName}`

// "18 days worked · typed · 2 points · Service charge ₦14,218.16" (brick 15); null for a salaried
// person who doesn't share service charge.
export function shareLine(
  line: Pick<
    PayrollLine,
    'daysWorked' | 'daysFrom' | 'serviceChargePoints' | 'serviceChargeShare' | 'serviceChargeNoPool'
  >,
): string | null {
  if (line.daysWorked === null || line.daysFrom === null) return null
  const points = line.serviceChargePoints
  return [
    daysWorkedWords(line.daysWorked, line.daysFrom),
    points ? `${dec(points).toString()} ${dec(points).equals(1) ? 'point' : 'points'}` : null,
    points
      ? line.serviceChargeNoPool
        ? 'No pool'
        : `Service charge ${naira(line.serviceChargeShare)}`
      : null,
  ]
    .filter(Boolean)
    .join(' · ')
}
