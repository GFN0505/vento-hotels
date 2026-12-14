// A closed day's journal lines (spec: "Lines", "Suspense"), from the rows day-rows.ts reads. Each
// part balances on its own: a charge code's guest ledger debit equals its revenue and tax credits
// (net + rounding + tax lines = gross); a payment's account equals its guest ledger side; a POS bill's
// revenue and taxes equal its payments. Every line carries the hotel. An item with no active account
// posts to Suspense, its memo naming it; whatever is left after the lines (which should be nothing)
// also goes to Suspense, so the journal always balances and nothing is dropped. All NGN.
import {
  CHARGE_CODES,
  type ChargeCode,
  chargeOf,
  dec,
  LEDGER_DEPARTMENTS,
  type LedgerDepartment,
  MAPPED_PAYMENT_METHOD_LABELS,
  MAPPED_PAYMENT_METHODS,
  type MappedPaymentMethod,
  type MappingKind,
  toAmount,
} from '@vento/shared'
import type {
  ChargeRow,
  ChargeTaxRow,
  CreditNoteDayRow,
  GuestLedgerRow,
  OutletBill,
  PaymentRow,
  ReceiptRow,
} from './day-rows.ts'
import type { CleanLine } from './journals.ts'

type Decimal = ReturnType<typeof dec>

// Something a company maps to an account (ledger/items.ts keys).
export type Item = { kind: MappingKind; key: string; label: string }
// `lost`: a POS bill's tax whose name matches no tax of the hotel any more (an older bill, the tax
// renamed since). Nothing can be mapped for it, so it goes to Suspense with no item behind it.
type Target = { item: Item } | { role: 'guest_ledger' } | { lost: string }
type Entry = {
  target: Target
  department: LedgerDepartment | null
  memo: string
  // Signed: a debit positive, a credit negative.
  amount: Decimal
}

export type DayInput = {
  propertyId: string
  hotelName: string
  charges: ChargeRow[]
  chargeTaxes: ChargeTaxRow[]
  guestLedger: GuestLedgerRow[]
  folioPayments: PaymentRow[]
  outletBills: OutletBill[]
  outletPayments: PaymentRow[]
  receipts: ReceiptRow[]
  // Stage 5 brick 3: WHT recorded that day (net of releases) and credit notes approved that day.
  wht: string
  creditNotes: CreditNoteDayRow[]
  depositsHeld: string
  depositsBefore: string
  // Names for terminals and bank accounts (memos), and the taxes of the hotel by name (a POS bill's
  // snapshot keeps taxes by name).
  labels: Map<string, string>
  taxIdByName: Map<string, string>
}

export type DayLine = CleanLine & { unmappedKind: MappingKind | null; unmappedKey: string | null }

export type Resolver = {
  // The active account an item is mapped to, or null (Suspense).
  accountFor: (item: Item) => string | null
  guestLedger: string
  suspense: string
}

const codeLabel = (code: string) =>
  (CHARGE_CODES as string[]).includes(code) ? chargeOf(code as ChargeCode).label : code
const departmentOf = (value: string | null): LedgerDepartment | null =>
  value && (LEDGER_DEPARTMENTS as readonly string[]).includes(value)
    ? (value as LedgerDepartment)
    : null
const chargeItem = (code: string): Item => ({
  kind: 'charge_code',
  key: code,
  label: codeLabel(code),
})
const taxItem = (taxId: string, name: string): Item => ({ kind: 'tax', key: taxId, label: name })
const GUEST: Target = { role: 'guest_ledger' }

// The account a payment debits: a named terminal or bank account first, then the method at the
// hotel; the city ledger control for a settlement; Guest deposits for a deposit brought forward
// (already in the opening balances).
export function paymentItem(input: DayInput, row: PaymentRow): Item {
  if (row.method === 'city_ledger') return { kind: 'city_ledger', key: '', label: 'City ledger' }
  if (row.method === 'brought_forward')
    return { kind: 'deposits', key: '', label: 'Guest deposits' }
  if (row.method === 'pos_terminal' && row.terminalId) {
    const label = input.labels.get(row.terminalId) ?? 'POS terminal'
    return { kind: 'pos_terminal', key: row.terminalId, label }
  }
  if (row.method === 'bank_transfer' && row.bankAccountId) {
    const label = input.labels.get(row.bankAccountId) ?? 'Bank account'
    return { kind: 'bank_account', key: row.bankAccountId, label }
  }
  const known = (MAPPED_PAYMENT_METHODS as readonly string[]).includes(row.method)
  const label = known
    ? MAPPED_PAYMENT_METHOD_LABELS[row.method as MappedPaymentMethod]
    : row.method.replaceAll('_', ' ')
  return {
    kind: 'payment_method',
    key: `${input.propertyId}:${row.method}`,
    label: `${label} · ${input.hotelName}`,
  }
}

const METHOD_WORDS: Record<string, string> = {
  ...MAPPED_PAYMENT_METHOD_LABELS,
  city_ledger: 'City ledger',
  brought_forward: 'Deposits brought forward',
}
const methodWords = (method: string | null) =>
  method ? (METHOD_WORDS[method] ?? method.replaceAll('_', ' ')) : 'Payments'

function chargeEntries(input: DayInput): Entry[] {
  const out: Entry[] = []
  for (const correction of [false, true]) {
    const prefix = correction ? 'Corrections · ' : ''
    for (const row of input.charges.filter((r) => r.correction === correction)) {
      const label = codeLabel(row.code)
      out.push({
        target: GUEST,
        department: null,
        memo: `Guest ledger · ${prefix}${label}`,
        amount: dec(row.gross),
      })
      out.push({
        target: { item: chargeItem(row.code) },
        department: departmentOf(row.department),
        memo: `${prefix}${label}`,
        amount: dec(row.net).negated(),
      })
      for (const tax of input.chargeTaxes.filter(
        (t) => t.code === row.code && t.correction === correction,
      )) {
        out.push({
          target: { item: taxItem(tax.taxId, tax.name) },
          department: null,
          memo: `${prefix}${tax.name} · ${label}`,
          amount: dec(tax.amount).negated(),
        })
      }
    }
  }
  return out
}

function paymentEntries(input: DayInput, list: PaymentRow[], suffix: string): Entry[] {
  return list.map((row) => {
    const invoices = row.invoices.length ? ` · ${row.invoices.join(', ')}` : ''
    const out = row.direction === 'out' ? ' · refunds and voids' : ''
    return {
      target: { item: paymentItem(input, row) },
      department: null,
      memo: `${methodWords(row.method)}${out}${suffix}${invoices}`,
      amount: row.direction === 'in' ? dec(row.amount) : dec(row.amount).negated(),
    }
  })
}

// A paid bill's stored net (net + rounding) split between food and drinks in proportion to their
// totals, the last share taking what rounding leaves, so the shares add up to the stored net.
function outletRevenue(bill: OutletBill): { code: string; net: Decimal }[] {
  const gross = bill.lines.reduce((sum, l) => sum.plus(l.total), dec('0'))
  const net = bill.taxes ? dec(bill.taxes.net).plus(bill.taxes.rounding) : gross
  const shares: { code: string; net: Decimal }[] = []
  let left = net
  bill.lines.forEach((line, index) => {
    const share =
      index === bill.lines.length - 1 || gross.isZero()
        ? left
        : dec(toAmount(net.times(line.total).div(gross)))
    shares.push({ code: line.code, net: share })
    left = left.minus(share)
  })
  return shares
}

function outletEntries(input: DayInput): Entry[] {
  const out: Entry[] = []
  for (const bill of input.outletBills) {
    for (const share of outletRevenue(bill)) {
      out.push({
        target: { item: chargeItem(share.code) },
        department: departmentOf(chargeOf(share.code as ChargeCode).department),
        memo: `Outlet bills · ${codeLabel(share.code)}`,
        amount: share.net.negated(),
      })
    }
    for (const tax of bill.taxes?.lines ?? []) {
      // The snapshot's tax id (bills since Stage 5 brick 2), else the hotel's tax by that name.
      const taxId = tax.taxId ?? input.taxIdByName.get(tax.name)
      out.push({
        // A name no tax has any more can't be mapped: Suspense, named, outside the Map count.
        target: taxId ? { item: taxItem(taxId, tax.name) } : { lost: tax.name },
        department: null,
        memo: `${tax.name} · outlet bills`,
        amount: dec(tax.amount).negated(),
      })
    }
  }
  return [...out, ...paymentEntries(input, input.outletPayments, ' · outlet bills')]
}

const CITY_LEDGER: Target = { item: { kind: 'city_ledger', key: '', label: 'City ledger' } }

// WHT deducted: the company owes it to the tax office in the hotel's name, so it leaves the city
// ledger for WHT receivable until the credit note from FIRS settles it.
function whtEntries(input: DayInput): Entry[] {
  const amount = dec(input.wht)
  if (amount.isZero()) return []
  const memo = 'WHT deducted by companies'
  return [
    {
      target: { item: { kind: 'wht_receivable', key: '', label: 'WHT receivable' } },
      department: null,
      memo,
      amount,
    },
    { target: CITY_LEDGER, department: null, memo, amount: amount.negated() },
  ]
}

// A credit note reverses its invoice's revenue (net per charge code, in its department) and taxes,
// and lowers what the company owes.
function creditNoteEntries(input: DayInput): Entry[] {
  return input.creditNotes.flatMap((note) => {
    const out: Entry[] = []
    let total = dec('0')
    for (const line of note.lines) {
      total = total.plus(line.amount)
      out.push(
        line.kind === 'charge'
          ? {
              target: { item: chargeItem(line.code) },
              department: departmentOf(line.department),
              memo: `Credit note ${note.number} · ${codeLabel(line.code)}`,
              amount: dec(line.amount),
            }
          : {
              target: { item: taxItem(line.taxId, line.name) },
              department: null,
              memo: `Credit note ${note.number} · ${line.name}`,
              amount: dec(line.amount),
            },
      )
    }
    out.push({
      target: CITY_LEDGER,
      department: null,
      memo: `Credit note ${note.number}`,
      amount: total.negated(),
    })
    return out
  })
}

export function dayEntries(input: DayInput): Entry[] {
  const deposits = dec(input.depositsHeld).minus(input.depositsBefore)
  return [
    ...chargeEntries(input),
    ...outletEntries(input),
    ...paymentEntries(input, input.folioPayments, ''),
    // The folios' side of their payments: money in lowers what guests owe.
    ...input.guestLedger.map((row) => ({
      target: GUEST,
      department: null,
      memo: `Guest ledger · ${methodWords(row.method)}`,
      amount: dec(row.gross),
    })),
    // Credit on folios of stays not yet arrived is a deposit held, not the guest ledger's.
    {
      target: GUEST,
      department: null,
      memo: 'Deposits held for stays not yet arrived',
      amount: deposits,
    },
    {
      target: { item: { kind: 'deposits', key: '', label: 'Guest deposits' } },
      department: null,
      memo: 'Deposits held for stays not yet arrived',
      amount: deposits.negated(),
    },
    ...input.receipts.flatMap((row) => {
      const bank = input.labels.get(row.bankAccountId) ?? 'Bank account'
      const memo = `City ledger receipts · ${bank}`
      return [
        {
          target: { item: { kind: 'bank_account' as const, key: row.bankAccountId, label: bank } },
          department: null,
          memo,
          amount: dec(row.amount),
        },
        {
          target: { item: { kind: 'city_ledger' as const, key: '', label: 'City ledger' } },
          department: null,
          memo,
          amount: dec(row.amount).negated(),
        },
      ]
    }),
    ...whtEntries(input),
    ...creditNoteEntries(input),
  ]
}

const clip = (memo: string) => (memo.length > 200 ? `${memo.slice(0, 199)}…` : memo)

// Entries to lines: each resolved to its account (or Suspense), lines with the same account,
// department, memo and unmapped item added together, zeros dropped, the sign made a side. Then
// anything left over to Suspense.
export function toLines(entries: Entry[], resolver: Resolver, propertyId: string): DayLine[] {
  const merged = new Map<string, DayLine & { total: Decimal }>()
  for (const entry of entries) {
    const mapped =
      'role' in entry.target
        ? resolver.guestLedger
        : 'item' in entry.target
          ? resolver.accountFor(entry.target.item)
          : null
    const unmapped = mapped === null && 'item' in entry.target ? entry.target.item : null
    const memo =
      'lost' in entry.target
        ? clip(`Tax not found: ${entry.memo}`)
        : unmapped
          ? clip(
              unmapped.label === entry.memo
                ? `Not mapped: ${unmapped.label}`
                : `Not mapped: ${unmapped.label} · ${entry.memo}`,
            )
          : clip(entry.memo)
    const accountId = mapped ?? resolver.suspense
    const key = [accountId, entry.department, memo, unmapped?.kind, unmapped?.key].join('|')
    const found = merged.get(key)
    if (found) {
      found.total = found.total.plus(entry.amount)
      continue
    }
    merged.set(key, {
      accountId,
      propertyId,
      department: entry.department,
      debit: '0.00',
      credit: '0.00',
      memo,
      unmappedKind: unmapped?.kind ?? null,
      unmappedKey: unmapped?.key ?? null,
      total: entry.amount,
    })
  }
  const lines: DayLine[] = []
  let left = dec('0')
  for (const { total, ...line } of merged.values()) {
    const value = dec(toAmount(total))
    if (value.isZero()) continue
    left = left.plus(value)
    lines.push({
      ...line,
      debit: value.greaterThan(0) ? toAmount(value) : '0.00',
      credit: value.lessThan(0) ? toAmount(value.negated()) : '0.00',
    })
  }
  if (!left.isZero()) {
    lines.push({
      accountId: resolver.suspense,
      propertyId,
      department: null,
      debit: left.lessThan(0) ? toAmount(left.negated()) : '0.00',
      credit: left.greaterThan(0) ? toAmount(left) : '0.00',
      memo: "Difference left after the day's lines",
      unmappedKind: null,
      unmappedKey: null,
    })
  }
  return lines
}
