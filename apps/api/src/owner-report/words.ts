// How each exception reads in the owner's daily report (spec: "The exceptions"). One audit event
// in, one line out: what happened, then who, the reason, the approver and the amount, each from
// what the event recorded at the time (names are snapshots). Facts only, never a judgement
// (ux-writing rule 12). An event missing a detail still reads: its type, who, when and why.
import {
  DESK_CHARGES,
  DISCOUNT_REASON_LABELS,
  type DiscountReason,
  type ExceptionItem,
  type ExceptionType,
  formatMoney,
  formatRateDate,
  monthLabel,
  PAYMENT_METHOD_INFO,
  type PaymentMethod,
  REVERSE_REASON_LABELS,
  type ReverseReason,
} from '@vento/shared'

export type EventRow = {
  id: string
  action: string
  actorName: string | null
  reason: string | null
  after: Record<string, unknown>
  createdAt: Date
  approverName: string | null
  reservationId: string | null
  drawerName: string | null
}

// Folio, refund, penalty, cover and city ledger amounts are naira (DOMAIN: folios and refunds are
// naira only); only a market-rate payment and a statement line carry their own currency.
type Out = Pick<ExceptionItem, 'title' | 'amount' | 'sign' | 'approvedBy' | 'reason' | 'by'> & {
  currency?: ExceptionItem['currency']
  opens?: ExceptionItem['opens']
}

const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v : typeof v === 'number' ? String(v) : null
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
const naira = (amount: string | null) => (amount ? formatMoney({ amount, currency: 'NGN' }) : null)
const join = (...parts: (string | null | undefined | false)[]) =>
  parts.filter((p): p is string => Boolean(p)).join(' · ')
const currencyOf = (v: unknown): ExceptionItem['currency'] =>
  v === 'USD' || v === 'GBP' || v === 'EUR' ? v : 'NGN'
const short = (date: string | null) => (date ? formatRateDate(date, false) : null)
const method = (m: string | null) =>
  m ? (PAYMENT_METHOD_INFO[m as PaymentMethod]?.label ?? m.replaceAll('_', ' ')) : null
const charge = (code: string | null) =>
  code
    ? (DESK_CHARGES[code as keyof typeof DESK_CHARGES]?.label ?? code.replaceAll('_', ' '))
    : null
const roomOf = (a: Record<string, unknown>) => {
  const number = str(obj(a.room).number) ?? str(a.room) ?? str(a.roomNumber)
  return number ? `Room ${number}` : null
}
const absolute = (amount: string) => amount.replace(/^-/, '')

// The type an event is listed under. A shift closed for someone else is one event with any
// variance on it, listed once under its own type.
export function typeOf(row: EventRow): ExceptionType | null {
  const exception = str(row.after.exception)
  if (!exception) return row.after.roomCountChange === true ? 'room_count_changed' : null
  if (exception === 'walk_in_unpaid') return 'pay_later'
  return exception as ExceptionType
}

// "Paystack key changed", "Bank account archived": setup events name themselves by their action.
function actionWords(action: string): string {
  const [thing = '', verb = ''] = action.split('.')
  const words = `${thing.replaceAll('_', ' ')} ${verb.replaceAll('_', ' ')}`.trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function describe(type: ExceptionType, row: EventRow): Out {
  const a = row.after
  const base: Out = {
    title: '',
    by: row.actorName,
    approvedBy: str(a.approverName) ?? str(obj(a.approval).approverName) ?? row.approverName,
    reason: row.reason,
    amount: null,
    sign: null,
  }
  const reservation = join(str(a.reservationNumber), str(a.guestName))
  switch (type) {
    case 'discount': {
      const nights = Array.isArray(a.nights) ? a.nights.length : str(a.nights)
      return {
        ...base,
        title: join(
          reservation,
          str(a.percent) ? `${a.percent}% off ${str(a.planName) ?? 'the plan price'}` : null,
          str(a.roomTypeName),
          nights ? `${nights} ${nights === 1 || nights === '1' ? 'night' : 'nights'}` : null,
        ),
        reason:
          join(
            DISCOUNT_REASON_LABELS[str(a.discountReason) as DiscountReason] ??
              str(a.discountReason),
            str(a.note),
          ) || row.reason,
      }
    }
    case 'rate_lowered_tonight': {
      const lowered = Array.isArray(a.lowered) ? a.lowered.map(obj) : []
      return {
        ...base,
        title:
          lowered
            .map((l) =>
              join(
                str(l.planName),
                str(l.roomTypeName),
                str(l.before) && str(l.after)
                  ? `${naira(str(l.before))} → ${naira(str(l.after))}`
                  : null,
              ),
            )
            .join('; ') || actionWords(row.action),
      }
    }
    case 'void':
    case 'correction': {
      const amount = str(a.gross)
      return {
        ...base,
        title: join(
          roomOf(a) ?? str(a.reservationNumber),
          str(a.guestName),
          str(a.description) ?? charge(str(a.chargeCode)) ?? method(str(a.method)),
          str(a.postedBy)
            ? `posted by ${a.postedBy}${str(a.postedOn) ? ` ${short(str(a.postedOn))}` : ''}`
            : null,
        ),
        amount: amount ? absolute(amount) : null,
      }
    }
    case 'refund':
      return {
        ...base,
        title: join(
          reservation,
          method(str(a.method)) && `by ${method(str(a.method))?.toLowerCase()}`,
          str(a.account),
        ),
        amount: str(a.amount),
      }
    case 'penalty_waived':
      return {
        ...base,
        title: join(
          reservation,
          str(a.kindLabel),
          str(a.requestedBy) && `requested by ${a.requestedBy}`,
        ),
        amount: str(a.amount),
      }
    case 'pay_later': {
      const when = { check_in: 'check-in', walk_in: 'walk-in', change: 'a change of stay' }[
        str(a.when) ?? ''
      ]
      return {
        ...base,
        title: join(roomOf(a), reservation, when ? `not covered at ${when}` : 'not covered'),
        amount: str(a.amount),
      }
    }
    case 'not_covered': {
      const cause = str(a.cause)
      const words =
        cause === 'offline_sync'
          ? 'checked in offline, not covered when it synced'
          : cause === 'paystack_lapsed'
            ? 'Paystack payment not received'
            : cause === 'night_audit_extend'
              ? 'extended at night audit'
              : 'not covered'
      return {
        ...base,
        title: join(roomOf(a), reservation, words),
        by: str(a.byName) ?? row.actorName,
        amount: str(a.amount),
      }
    }
    case 'registration_unfinished':
      // The reason column says whether it was finished since (exceptions.ts).
      return {
        ...base,
        title: join(
          roomOf(a),
          reservation,
          a.walkIn === true ? 'walk-in, details to finish' : 'checked in, details to finish',
        ),
      }
    case 'check_in_reversed':
      return {
        ...base,
        title: join(
          roomOf(a),
          reservation,
          str(a.checkedInByName) && `checked in by ${a.checkedInByName}`,
        ),
        reason:
          str(a.reasonText) ??
          REVERSE_REASON_LABELS[str(a.reverseReason) as ReverseReason] ??
          row.reason,
      }
    case 'check_out_reversed': {
      const voided = Array.isArray(a.invoicesVoided)
        ? a.invoicesVoided.map(str).filter(Boolean)
        : []
      return {
        ...base,
        title: join(
          reservation,
          str(a.checkedOutBy) && `checked out by ${a.checkedOutBy}`,
          voided.length > 0 && `invoice ${voided.join(', ')} voided`,
        ),
      }
    }
    // Stage 2 brick 9: facts written when it happened; the amount is revenue recorded, for
    // information (never a reduction). A short stay opens its reservation; a re-made room the board.
    case 'quick_turn': {
      const shortStay = a.cause === 'short_stay'
      return {
        ...base,
        title: str(a.words) ?? join(roomOf(a), str(a.number) && `Room ${a.number}`),
        by: shortStay ? (str(a.checkedInByName) ?? row.actorName) : row.actorName,
        amount: shortStay ? str(a.roomCharges) : null,
        ...(shortStay ? {} : { opens: 'room' as const }),
      }
    }
    // Stage 2 brick 10: "Room 808 · Minibar · Ada Obi · posted by Blessing Udo", the amount not
    // collected, who wrote it off and their note.
    case 'late_charge_written_off':
      return {
        ...base,
        title: join(
          roomOf(a),
          'Minibar written off',
          str(a.guestName),
          str(a.postedBy) && `posted by ${a.postedBy}`,
        ),
        amount: str(a.total),
      }
    // Stage 2 brick 12: "Power log 24 Nov changed after night audit · diesel used 810 → 600 L".
    case 'power_log_changed_after_audit':
      return { ...base, title: str(a.words) ?? join('Power log changed after night audit') }
    case 'credit_limit_exceeded':
      return {
        ...base,
        title: join(
          str(a.accountName),
          roomOf(a) && str(a.guestName) ? `${roomOf(a)} (${a.guestName})` : str(a.guestName),
          str(a.exposureAfter) && str(a.limit)
            ? `now ${naira(str(a.exposureAfter))} of ${naira(str(a.limit))}`
            : null,
        ),
        amount: str(a.amount),
      }
    case 'market_fx_rate': {
      const currency = currencyOf(a.currency)
      const foreign = str(a.amount)
      return {
        ...base,
        title: join(
          reservation,
          foreign ? formatMoney({ amount: foreign, currency }) : null,
          str(a.fxRate) && `at ₦${a.fxRate}${str(a.cbnRate) ? ` (CBN ₦${a.cbnRate})` : ''}`,
        ),
        amount: str(a.amountNgn),
      }
    }
    case 'cash_variance':
    case 'shift_closed_for_other': {
      const handover = a.stage === 'handover'
      const difference = handover ? str(obj(a.handover).difference) : str(a.totalDifference)
      const shift = join(
        str(a.number) && `Shift ${a.number}`,
        str(a.drawerName) ?? row.drawerName,
        str(a.cashierName),
      )
      const forOther = type === 'shift_closed_for_other'
      return {
        ...base,
        title: forOther
          ? join(shift, `counted by ${row.actorName ?? 'someone else'}`)
          : handover
            ? join(
                shift,
                str(obj(a.handover).previousCashierName) &&
                  `handed over by ${obj(a.handover).previousCashierName}`,
              )
            : shift,
        reason: forOther
          ? join(str(a.closeOtherReason), row.reason && `Difference: ${row.reason}`) || null
          : row.reason,
        amount: difference && difference !== '0.00' ? absolute(difference) : null,
        sign:
          difference && difference !== '0.00'
            ? difference.startsWith('-')
              ? 'short'
              : 'over'
            : null,
      }
    }
    // Stage 3 brick 4 (plan ⚑ 6): who rang it, and "no second person" on one's own permission.
    case 'pos_void_after_send':
    case 'pos_comp': {
      const first = (name: string | null) => (name ? (name.split(/\s+/)[0] ?? name) : null)
      const rung = str(a.rungBy)
      const verb = type === 'pos_comp' ? 'comped' : 'voided'
      const self = a.selfApproved === true
      const who =
        rung && row.actorName && rung === row.actorName
          ? `Rung and ${verb} by ${first(rung)}`
          : join(
              rung && `Rung by ${first(rung)}`,
              `${verb[0]?.toUpperCase()}${verb.slice(1)} by ${first(row.actorName) ?? 'someone'}`,
            )
      return {
        ...base,
        title: join(
          str(a.outlet),
          str(a.table) && `Table ${a.table}`,
          str(a.quantity) && str(a.name) ? `${a.quantity} × ${a.name}` : str(a.name),
          who,
          self && 'no second person',
        ),
        amount: str(a.amount),
      }
    }
    // Stage 3 brick 5: a bill printed again ("Calabash · Check 42 · copy 2 · ₦38,000.00").
    case 'pos_bill_reprinted':
      return {
        ...base,
        title: join(
          str(a.number) && `Check ${a.number}`,
          str(a.copy) && `copy ${a.copy}`,
          row.actorName && `printed by ${row.actorName.split(/\s+/)[0]}`,
        ),
        amount: str(a.total),
      }
    // Stage 3 brick 8: "Calabash · Check 42 · closes 23:00, closed 23:40".
    case 'blacklisted_guest_booked':
      return {
        ...base,
        title: join(str(a.number), str(a.guestName), str(a.channel)),
        by: str(a.channel) ?? row.actorName,
        reason: str(a.blacklistReason) ?? row.reason,
      }
    case 'pos_bill_open_past_closing':
      return {
        ...base,
        title: join(
          str(a.outlet),
          str(a.number) && `Check ${a.number}`,
          str(a.closesAt) && `closes ${a.closesAt}`,
          row.actorName &&
            `${a.how === 'paid' ? 'paid' : 'posted to room'} by ${row.actorName.split(/\s+/)[0]}`,
        ),
        amount: null,
      }
    case 'line_set_aside': {
      const line = obj(a.line)
      return {
        ...base,
        title: join(
          str(a.terminal) ?? str(line.account),
          str(line.from),
          short(str(line.date)),
          str(a.category) && `set aside as ${String(a.category).replaceAll('_', ' ')}`,
        ),
        amount: str(a.amount),
        currency: currencyOf(a.currency),
        opens: 'matching',
      }
    }
    case 'match_undone': {
      const lines = Array.isArray(a.lines) ? a.lines.map(obj) : []
      const first = lines[0] ?? obj(a.line)
      return {
        ...base,
        title:
          a.kind === 'city_ledger_receipt'
            ? join(
                'City ledger receipt',
                str(a.accountName),
                str(a.bankAccount),
                str(a.receivedBy) && `received by ${a.receivedBy}`,
              )
            : join(
                reservation || null,
                str(first.from),
                short(str(first.date)),
                str(a.matchedBy) && `matched by ${a.matchedBy}`,
                str(a.setAsideBy) && `set aside by ${a.setAsideBy}`,
              ),
        amount: str(a.amount) ?? str(first.amount),
        opens: 'matching',
      }
    }
    case 'out_of_order': {
      const nights = str(a.nights) ?? str(a.nightsAdded)
      return {
        ...base,
        title: join(
          str(a.number) && `Room ${a.number}`,
          str(a.roomTypeName),
          str(a.from) && str(a.backInService)
            ? `${short(str(a.from))}–${short(str(a.backInService))}`
            : null,
          nights &&
            `${nights} ${nights === '1' ? 'night' : 'nights'}${a.nightsAdded ? ' added' : ''}`,
        ),
        reason: join(str(a.reasonText) ?? str(a.reason)?.replaceAll('_', ' ')) || row.reason,
      }
    }
    // Stage 2 brick 8: who did the check is `by`; whether it is resolved comes from the row
    // (exceptions.ts), since the report lists it on the date found, open or resolved.
    case 'room_discrepancy':
      return { ...base, title: str(a.words) ?? join(str(a.number) && `Room ${a.number}`) }
    case 'room_count_changed':
      return { ...base, title: join(actionWords(row.action), str(a.number) && `Room ${a.number}`) }
    // Stage 5 brick 1: drafted by one person, approved (and posted) by another.
    case 'manual_journal':
      return {
        ...base,
        title: join(str(a.number), str(a.memo), str(a.source) === 'reversal' && 'reversal'),
        by: str(a.draftedByName) ?? row.actorName,
        approvedBy: str(a.approverName),
        amount: str(a.amount),
      }
    case 'period_reopened':
      return {
        ...base,
        title: join(str(a.monthLabel) && `${a.monthLabel} reopened`, str(a.companyName)),
        approvedBy: null,
      }
    // Stage 5 brick 2: "Kora Victoria Island · 30 Nov 2026 · November 2026 is locked".
    case 'ledger_post_blocked':
      return {
        ...base,
        title: join(
          str(a.hotelName),
          str(a.dateLabel),
          a.reason === 'no_numbering'
            ? `${str(a.companyName)} has no invoice prefix to number journals`
            : str(a.monthLabel) && `${a.monthLabel} is locked`,
        ),
        by: null,
        approvedBy: null,
      }
    // Stage 5 brick 3: "Credit note KHL-CN-000001 · against KHL-000120 · Acme Energy Ltd".
    case 'credit_note':
      return {
        ...base,
        title: join(
          str(a.number) && `Credit note ${a.number}`,
          str(a.invoiceNumber) && `against ${a.invoiceNumber}`,
          str(a.accountName),
        ),
        by: str(a.draftedByName) ?? row.actorName,
        approvedBy: str(a.approverName),
        amount: str(a.amount),
      }
    // Stage 5 brick 6: "Petty cash count · counted ₦95,500.00 of ₦96,000.00".
    case 'petty_cash_variance': {
      const difference = str(a.difference)
      return {
        ...base,
        title: join(
          'Petty cash count',
          str(a.counted) &&
            str(a.expected) &&
            `counted ${naira(str(a.counted))} of ${naira(str(a.expected))}`,
        ),
        amount: difference && difference !== '0.00' ? absolute(difference) : null,
        sign:
          difference && difference !== '0.00'
            ? difference.startsWith('-')
              ? 'short'
              : 'over'
            : null,
      }
    }
    // Stage 5 brick 9: "Kitchen store count · ₦62,000.00 short · approved by Tunde", or a waiting
    // count that was cancelled ("Kitchen store count · cancelled"). The amount is the shortages,
    // which overages on the same count don't net away.
    case 'stock_variance': {
      const total = str(a.total)
      const short = str(a.short)
      return {
        ...base,
        title: join(str(a.title) ?? 'Stock count', a.status === 'cancelled' && 'cancelled'),
        by: str(a.submittedByName) ?? row.actorName,
        amount: short ?? (total ? absolute(total) : null),
        sign: short ? 'short' : total?.startsWith('-') ? 'short' : total ? 'over' : null,
      }
    }
    // "PO-VI-0001 · tilapia · 2 kg over order · received by Musa": the first line received over,
    // and how many more. The amount is the value received above what was still to come.
    case 'received_over_order': {
      const lines = Array.isArray(a.overLines) ? a.overLines.map(obj) : []
      const first = lines[0]
      const more = lines.length > 1 ? `and ${lines.length - 1} more` : null
      return {
        ...base,
        title: join(
          str(a.orderNumber),
          first && str(first.item)?.toLowerCase(),
          first && str(first.overWords),
          more,
          `received by ${str(a.receivedByName) ?? row.actorName ?? 'someone'}`,
        ),
        by: str(a.receivedByName) ?? row.actorName,
        amount: str(a.overValue),
        sign: str(a.overValue) ? 'over' : null,
      }
    }
    // "Bariga Fresh Fish · BFF-2211 · ₦12,000.00 above what was received"
    case 'bill_over_order': {
      const over = str(a.overOrder)
      return {
        ...base,
        title: join(
          str(a.supplierName),
          str(a.supplierInvoiceNumber),
          over && `${naira(over)} above what was received`,
          // Decision 0041: the owner's own says so here rather than on a second line.
          a.selfApproved === true && str(a.approval),
        ),
        by: str(a.enteredByName) ?? row.actorName,
        approvedBy: a.selfApproved === true ? null : (str(a.approverName) ?? row.approverName),
        amount: over,
        sign: over ? 'over' : null,
      }
    }
    // "TR-VI-0001 · Main store → Kora Ikeja GRA · 2 short · received by Adaeze" (brick 11). The
    // amount is the sent value less the received value.
    case 'transfer_short': {
      const short = str(a.shortValue)
      return {
        ...base,
        title: join(
          str(a.number),
          str(a.route),
          str(a.shortWords),
          `received by ${str(a.receivedByName) ?? row.actorName ?? 'someone'}`,
        ),
        by: str(a.receivedByName) ?? row.actorName,
        amount: short,
        sign: short ? 'short' : null,
      }
    }
    // Stage 5 brick 12: "Peter Eko · bank account changed to GTBank ••••2210".
    case 'employee_bank_changed':
      return {
        ...base,
        title: join(
          str(a.employeeName),
          str(a.bankName) && str(a.last4) && `bank account changed to ${a.bankName} ••••${a.last4}`,
        ),
      }
    // Stage 5 brick 14: "Chioma Obi · 25 Nov · in 07:22 → 07:05, out — → 15:02".
    case 'attendance_corrected': {
      const change = (label: string, was: string | null, now: string | null) =>
        was === now ? null : `${label} ${was ?? '—'} → ${now ?? '—'}`
      return {
        ...base,
        title: join(
          str(a.employeeName),
          str(a.dateWords),
          change('in', str(a.wasClockIn), str(a.clockIn)),
          change('out', str(a.wasClockOut), str(a.clockOut)),
        ),
      }
    }
    // Decision 0041: "Manual journal · JE-KHL-26-11-0003 · Kora Hospitality Ltd", by the owner, with
    // no approver: the group's label says it was self-approved.
    case 'owner_self_approved':
      return {
        ...base,
        title: join(str(a.kindLabel), str(a.reference), str(a.hotelName)),
        approvedBy: null,
        amount: str(a.amount),
      }
    // D34: "December payroll · Kora Hospitality Ltd · days worked 12 of 230 rostered days".
    case 'service_charge_attendance_short': {
      const short = obj(a.attendanceShort)
      const counted = typeof short.counted === 'number' ? short.counted : null
      const expected = typeof short.expected === 'number' ? short.expected : null
      const of = short.basis === 'roster' ? 'rostered days' : 'days so far'
      return {
        ...base,
        title: join(
          str(a.month) && `${monthLabel(String(a.month), false)} payroll`,
          str(a.companyName),
          counted !== null && expected !== null && `days worked ${counted} of ${expected} ${of}`,
        ),
      }
    }
    // Decision 0055: "VI-2612-0012 · Ada Okafor · seen in Zenith Bank ••••4471 · Ref 100004…9012".
    case 'booking_transfer_confirmed':
      return {
        ...base,
        title: join(
          reservation,
          str(a.account) && `seen in ${a.account}`,
          str(a.reference) && `Ref ${a.reference}`,
        ),
        amount: str(a.amount),
      }
    default:
      return {
        ...base,
        title: join(
          actionWords(row.action),
          str(a.name) ?? str(a.accountName) ?? str(a.entityName),
        ),
      }
  }
}
