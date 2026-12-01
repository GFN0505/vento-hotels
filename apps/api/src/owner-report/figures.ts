// The report's numbers, straight from the day close (frozen at night audit, decision 0036): rooms,
// ADR and RevPAR as the close computed them, revenue before taxes by department, and what was
// collected by payment method. Amounts charged to companies are what the city ledger invoiced.
import {
  type DayCloseFigures,
  DEPARTMENT_LABELS,
  type Department,
  dec,
  type OwnerReportFigures,
  PAYMENT_METHOD_INFO,
  type PaymentMethod,
  toAmount,
} from '@vento/shared'

const methodLabel = (method: string) =>
  PAYMENT_METHOD_INFO[method as PaymentMethod]?.label ??
  (method === 'paystack' ? 'Paystack' : method.replaceAll('_', ' '))

function summed(entries: Iterable<[string, string]>) {
  const out = new Map<string, ReturnType<typeof dec>>()
  for (const [label, amount] of entries) {
    out.set(label, (out.get(label) ?? dec('0')).plus(amount))
  }
  return [...out.entries()]
    .filter(([, value]) => !value.isZero())
    .map(([label, value]) => ({ label, amount: toAmount(value) }))
}

export function figuresOf(f: DayCloseFigures): OwnerReportFigures {
  const revenue = summed([
    ...f.revenue.map(
      (line) =>
        [DEPARTMENT_LABELS[line.department as Department] ?? 'Other', line.net] as [string, string],
    ),
    ['Corrections', f.corrections],
  ])
  const incoming = f.payments.filter((p) => p.direction === 'in' && p.method !== 'city_ledger')
  const collected = summed(incoming.map((p) => [methodLabel(p.method), p.amountNgn]))
  const refunded = f.payments
    .filter((p) => p.direction === 'out')
    .reduce((sum, p) => sum.plus(p.amountNgn), dec('0'))
  return {
    occupancyPercent: f.rooms.occupancyPercent,
    occupied: f.rooms.occupied,
    available: f.rooms.available,
    adr: f.rooms.adr,
    revpar: f.rooms.revpar,
    revenueNet: f.revenueNet,
    taxes: toAmount(f.taxes.reduce((sum, t) => sum.plus(t.amount), dec('0'))),
    revenue,
    collected,
    collectedTotal: toAmount(incoming.reduce((sum, p) => sum.plus(p.amountNgn), dec('0'))),
    refunded: toAmount(refunded),
    chargedToCompanies: f.cityLedger.invoiced,
  }
}
