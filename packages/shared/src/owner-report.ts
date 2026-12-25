// The owner's daily report (spec: docs/specs/stage-1-owner-report.md): the exception types it
// groups by, in the order the owner reads them, and the compact naira the summary lines use.
import { dec } from './money.ts'

export const EXCEPTION_TYPES = [
  'discount',
  'rate_lowered_tonight',
  'void',
  'correction',
  'refund',
  'penalty_waived',
  'pay_later',
  'not_covered',
  // Finish details later: a guest checked in from a paper card, the registration typed in later.
  'registration_unfinished',
  'check_in_reversed',
  'check_out_reversed',
  // Stage 2 brick 9: for information, revenue recorded, never a reduction.
  'quick_turn',
  // Stage 2 brick 10: minibar after the folio closed, written off at the desk (revenue not
  // collected).
  'late_charge_written_off',
  // Stage 2 brick 12: diesel used, added, its price or the dip of a closed day changed, with a
  // reason (its cost per occupied room moves after the owner may have read it).
  'power_log_changed_after_audit',
  'credit_limit_exceeded',
  'market_fx_rate',
  'shift_closed_for_other',
  'cash_variance',
  'unmatched_payment',
  'line_set_aside',
  'match_undone',
  'out_of_order',
  'room_discrepancy',
  'room_count_changed',
  'setup_changed',
  // Stage 3 brick 4.
  'pos_void_after_send',
  'pos_comp',
  // Stage 3 brick 5.
  'pos_bill_reprinted',
  // Stage 3 brick 8.
  'pos_bill_open_past_closing',
  // Stage 4 brick 9: a site, OTA or chat booking taken for a blacklisted guest.
  'blacklisted_guest_booked',
  // Stage 5 brick 1: company-only, in the report's company section (plan ⚑ 3).
  'manual_journal',
  'period_reopened',
  // Stage 5 brick 2: a closed date's journal not posted because its month is locked.
  'ledger_post_blocked',
  // Stage 5 brick 3: every approved credit note, on its invoice's hotel's report.
  'credit_note',
  // Stage 5 brick 6: a petty cash count that differs from what it should hold.
  'petty_cash_variance',
  // Stage 5 brick 7: money out of a bank account with no record in Vento after the flag-after days.
  'bank_debit_unexplained',
  // Stage 5 brick 9 (DOMAIN): a posted stock count short by more than the hotel's limit.
  'stock_variance',
  // Stage 5 brick 10: a delivery received above what was still to come on its order, and a bill for
  // ordered goods above what was received at the ordered price.
  'received_over_order',
  'bill_over_order',
  // Stage 5 brick 11: a transfer received with less than was sent on any line.
  'transfer_short',
  // Stage 5 brick 12: a bank account changed on an active employee; company-only (plan ⚑ 3).
  'employee_bank_changed',
  // Stage 5 brick 14: someone's clock times corrected by HR or the GM, with a reason.
  'attendance_corrected',
  // Decision 0041: each action the owner completed with no second person (kind, reference, hotel,
  // amount). A journal's is company-only, in the company section.
  'owner_self_approved',
  // Stage 6 test fixes (D34): a payroll run prepared or recalculated with a reason although days
  // worked cover under half of what was expected, so its service charge shares are on short
  // attendance; company-only.
  'service_charge_attendance_short',
  // Decision 0055: a booking's transfer confirmed by a person who checked the bank account (no
  // Paystack verify behind it), with the amount, account and reference.
  'booking_transfer_confirmed',
] as const
export type ExceptionType = (typeof EXCEPTION_TYPES)[number]

export const EXCEPTION_LABELS: Record<ExceptionType, { one: string; many: string }> = {
  discount: { one: 'Discount', many: 'Discounts' },
  rate_lowered_tonight: { one: 'Rate lowered for tonight', many: 'Rates lowered for tonight' },
  void: { one: 'Void', many: 'Voids' },
  correction: { one: 'Correction', many: 'Corrections' },
  refund: { one: 'Refund', many: 'Refunds' },
  penalty_waived: { one: 'Penalty waived', many: 'Penalties waived' },
  pay_later: { one: 'Pay later', many: 'Pay later' },
  not_covered: { one: 'Not covered', many: 'Not covered' },
  registration_unfinished: {
    one: 'Registration finished later',
    many: 'Registrations finished later',
  },
  check_in_reversed: { one: 'Check-in reversed', many: 'Check-ins reversed' },
  check_out_reversed: { one: 'Check-out reversed', many: 'Check-outs reversed' },
  quick_turn: { one: 'Quick turn', many: 'Quick turns' },
  late_charge_written_off: { one: 'Late charge written off', many: 'Late charges written off' },
  power_log_changed_after_audit: {
    one: 'Power log changed after night audit',
    many: 'Power logs changed after night audit',
  },
  credit_limit_exceeded: { one: 'Credit limit exceeded', many: 'Credit limits exceeded' },
  market_fx_rate: { one: 'Market FX rate', many: 'Market FX rates' },
  shift_closed_for_other: {
    one: 'Shift closed for someone else',
    many: 'Shifts closed for someone else',
  },
  cash_variance: { one: 'Cash variance', many: 'Cash variances' },
  unmatched_payment: { one: 'Unmatched payment', many: 'Unmatched payments' },
  line_set_aside: { one: 'Line set aside', many: 'Lines set aside' },
  match_undone: { one: 'Match undone', many: 'Matches undone' },
  out_of_order: { one: 'Out of order', many: 'Out of order' },
  room_discrepancy: { one: 'Room discrepancy', many: 'Room discrepancies' },
  room_count_changed: { one: 'Room count changed', many: 'Room count changed' },
  setup_changed: { one: 'Setup changed', many: 'Setup changes' },
  pos_void_after_send: { one: 'POS void after send', many: 'POS voids after send' },
  pos_comp: { one: 'Comp', many: 'Comps' },
  pos_bill_reprinted: { one: 'Bill reprinted', many: 'Bills reprinted' },
  pos_bill_open_past_closing: {
    one: 'Bill open past closing',
    many: 'Bills open past closing',
  },
  blacklisted_guest_booked: {
    one: 'Blacklisted guest booked',
    many: 'Blacklisted guests booked',
  },
  manual_journal: { one: 'Manual journal', many: 'Manual journals' },
  period_reopened: { one: 'Month reopened', many: 'Months reopened' },
  ledger_post_blocked: {
    one: 'Day not posted to the ledger',
    many: 'Days not posted to the ledger',
  },
  credit_note: { one: 'Credit note', many: 'Credit notes' },
  petty_cash_variance: { one: 'Petty cash difference', many: 'Petty cash differences' },
  bank_debit_unexplained: { one: 'Money out not explained', many: 'Money out not explained' },
  stock_variance: { one: 'Stock variance', many: 'Stock variances' },
  received_over_order: { one: 'Received over order', many: 'Received over order' },
  bill_over_order: { one: 'Bill above what was received', many: 'Bills above what was received' },
  transfer_short: { one: 'Transfer short', many: 'Transfers short' },
  employee_bank_changed: {
    one: 'Employee bank account changed',
    many: 'Employee bank accounts changed',
  },
  attendance_corrected: { one: 'Attendance corrected', many: 'Attendance corrected' },
  owner_self_approved: { one: 'Self-approved by the owner', many: 'Self-approved by the owner' },
  service_charge_attendance_short: {
    one: 'Service charge shared on short attendance',
    many: 'Service charge shared on short attendance',
  },
  booking_transfer_confirmed: {
    one: 'Booking transfer confirmed by hand',
    many: 'Booking transfers confirmed by hand',
  },
}

export const exceptionLabel = (type: ExceptionType, count: number) =>
  count === 1 ? EXCEPTION_LABELS[type].one : EXCEPTION_LABELS[type].many

// Words that never appear in leakage copy (ux-writing rule 12); tests check the report against it.
export const ALARM_WORDS = ['fraud', 'suspicious', 'theft', 'caught', 'stolen', 'cheat'] as const

// "₦18.6M", "₦159k", "₦950": the summary's compact naira. Amounts in full everywhere else.
export function compactNaira(amount: string): string {
  const value = dec(amount)
  const sign = value.isNegative() ? '−' : ''
  const abs = value.abs()
  if (abs.gte(1_000_000)) return `${sign}₦${trim(abs.div(1_000_000).toFixed(1))}M`
  if (abs.gte(1_000)) return `${sign}₦${trim(abs.div(1_000).toFixed(0))}k`
  return `${sign}₦${abs.toFixed(0)}`
}

const trim = (n: string) => n.replace(/\.0$/, '')
