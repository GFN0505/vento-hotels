// Words for approvals, as the spec writes them ("UI copy"): the prompt's figures, inbox rows, the
// waiting line on Review, and PIN errors. Pure, so they are tested without a browser.
import {
  type AnyApprovalSubject,
  APPROVAL_KIND_LABELS,
  type ApprovalStatus,
  type ApprovalSubject,
  type ApprovalView,
  type CashVarianceSubject,
  clockAt,
  DISCOUNT_REASON_LABELS,
  dec,
  type FolioApprovalSubject,
  firstNameOf,
  formatMoney,
  formatPercent,
  isCashSubject,
  isFolioSubject,
  isWaiverSubject,
  PENALTY_KIND_LABELS,
  toAmount,
  type WaiverSubject,
} from '@vento/shared'

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export const NEEDS_CONNECTION = 'Approval needs a connection.'

// "Repeat guest · Stayed 4 times this year"
export function reasonLine(subject: Pick<ApprovalSubject, 'reason' | 'reasonText' | 'note'>) {
  return [subject.reasonText || DISCOUNT_REASON_LABELS[subject.reason], subject.note]
    .filter(Boolean)
    .join(' · ')
}

// The prompt's figures: plan price, the discount a night, the new rate and the stay total.
// An amount off the whole stay shows as "₦20,000.00 off the stay" with the totals before and after.
export function subjectFigures(subject: ApprovalSubject) {
  if (subject.amountOff) {
    return [
      { label: `Discount ${subject.percent}%`, value: `${naira(subject.amountOff)} off the stay` },
      {
        label: 'Stay total incl. taxes',
        value: `${naira(subject.totalBefore)} → ${naira(subject.totalAfter)}`,
        strong: true,
      },
    ]
  }
  const off = toAmount(dec(subject.planPrice).minus(subject.newPrice))
  const aNight = subject.varies ? 'first night' : 'a night'
  return [
    { label: 'Plan price', value: `${naira(subject.planPrice)} ${aNight}` },
    { label: `Discount ${subject.percent}%`, value: `− ${naira(off)} ${aNight}` },
    { label: 'New rate', value: `${naira(subject.newPrice)} ${aNight}`, strong: true },
    {
      label: 'Stay total incl. taxes',
      value: `${naira(subject.totalBefore)} → ${naira(subject.totalAfter)}`,
    },
  ]
}

// "Discount 15% on Deluxe King · Bed & breakfast"
// An upgrade at the booked price (brick 7): "Upgrade at the booked price · Deluxe King → Executive
// King, 26.32% below the Executive King price".
export const promptTitle = (subject: ApprovalSubject) =>
  subject.reason === 'upgrade' && subject.fromRoomTypeName
    ? `Upgrade at the booked price for ${subject.guestName} · ${subject.fromRoomTypeName} → ${subject.roomTypeName}, ${subject.percent}% below the ${subject.roomTypeName} price`
    : subject.amountOff
      ? `${naira(subject.amountOff)} off ${subject.roomTypeName} · ${subject.planName} (${subject.percent}%)`
      : `Discount ${subject.percent}% on ${subject.roomTypeName} · ${subject.planName}`

// "Chiamaka's limit is 12%. Asked at 10:36 on FD-VI-01."
export function promptMeta(subject: ApprovalSubject, askedAt: Date, timeZone: string) {
  const device = subject.deviceName ? ` on ${subject.deviceName}` : ''
  return `${firstNameOf(subject.requesterName)}'s limit is ${subject.requesterLimit}%. Asked at ${clockAt(askedAt, timeZone)}${device}.`
}

// "Nobody at Kora Victoria Island can approve 15% right now. Use up to 12%."
export const nobodyLine = (subject: ApprovalSubject) =>
  `Nobody at ${subject.hotelName} can approve ${subject.percent}% right now. Use up to ${subject.requesterLimit}%.`

// "Approvers need a PIN. Tunde Bello hasn't set one yet."
export function withoutPinLine(names: string[]): string | undefined {
  if (names.length === 0) return undefined
  const who =
    names.length === 1
      ? `${names[0]} hasn't`
      : `${names.slice(0, -1).join(', ')} and ${names.at(-1)} haven't`
  return `Approvers need a PIN. ${who} set one yet.`
}

// What is asked, as the toasts and lines say it: "15%", "the waiver", or "₦12,500.00".
export const whatOf = (subject: AnyApprovalSubject) =>
  isCashSubject(subject)
    ? naira(subject.difference)
    : isFolioSubject(subject)
      ? naira(subject.amount)
      : isWaiverSubject(subject)
        ? 'the waiver'
        : `${subject.percent}%`

// Who or what it's for: the guest, or the cashier's shift ("Ibrahim Musa · Shift 3").
export function forWhom(subject: AnyApprovalSubject): string {
  if (!isCashSubject(subject)) return subject.guestName
  return subject.shiftNumber === null
    ? `${subject.requesterName} · ${subject.drawerName}`
    : `${subject.requesterName} · Shift ${subject.shiftNumber}`
}

// "a ₦12,500.00", "an ₦8,000.00" (eight, eleven and eighteen start with a vowel sound).
export function withArticle(amount: string): string {
  const shown = naira(amount)
  const lead = toAmount(amount).split('.')[0] ?? ''
  const group = lead.length % 3 === 0 ? lead.slice(0, 3) : lead.slice(0, lead.length % 3)
  const vowel = lead.startsWith('8') || group === '11' || group === '18'
  return `${vowel ? 'an' : 'a'} ${shown}`
}

// "Approve a ₦12,500.00 difference on shift 3?" / "Approve an ₦8,000.00 hand-over difference on
// Desk 2?"
export const cashTitle = (subject: CashVarianceSubject) =>
  subject.stage === 'handover' || subject.shiftNumber === null
    ? `Approve ${withArticle(subject.difference)} hand-over difference on ${subject.drawerName}?`
    : `Approve ${withArticle(subject.difference)} difference on shift ${subject.shiftNumber}?`

// "Cash ₦12,500.00 over · POS ₦2,500.00 short"
export const cashLinesText = (subject: CashVarianceSubject) =>
  subject.lines
    .map((line) => `${line.label} ${naira(dec(line.difference).abs().toFixed(2))} ${line.words}`)
    .join(' · ')

// "Desk 2 · Ibrahim Musa · Cash ₦12,500.00 over"
export const cashMeta = (subject: CashVarianceSubject) =>
  [subject.drawerName, subject.requesterName, cashLinesText(subject)].filter(Boolean).join(' · ')

// "Ibrahim's limit is ₦5,000.00."
export function cashLimitLine(subject: CashVarianceSubject): string {
  const first = firstNameOf(subject.requesterName)
  if (subject.requesterLimit === null) return `${first} has no limit.`
  if (dec(subject.requesterLimit).isZero()) return `${first} can't close with a difference.`
  return `${first}'s limit is ${naira(subject.requesterLimit)}.`
}

// The prompt's figures for a cash difference.
export function cashFigures(subject: CashVarianceSubject) {
  const rows: { label: string; value: string; strong?: boolean }[] = []
  if (subject.handover) {
    rows.push(
      {
        label: subject.handover.fromName ? `Left by ${subject.handover.fromName}` : 'Float left',
        value: naira(subject.handover.floatLeft),
      },
      { label: 'Counted at opening', value: naira(subject.handover.counted) },
    )
  } else {
    for (const line of subject.lines) {
      rows.push({
        label: line.label,
        value: `${naira(dec(line.difference).abs().toFixed(2))} ${line.words}`,
      })
    }
  }
  rows.push({ label: 'Difference to approve', value: naira(subject.difference), strong: true })
  return rows
}

// "Nobody at Kora Victoria Island can approve ₦250,000.00 right now."
export const nobodyCashLine = (subject: CashVarianceSubject) =>
  `Nobody at ${subject.hotelName} can approve ${naira(subject.difference)} right now.`

// Inbox rows: "Over limit · Kora Victoria Island", "Discount 15% · Sarah Collins", "− ₦75,600.00";
// a waiver: "Waiver · Kora Victoria Island", "Waive ₦183,750.00 · VI-2611-0405", "₦183,750.00".
export const rowLabel = (view: Pick<ApprovalView, 'kind' | 'subject'>) =>
  `${APPROVAL_KIND_LABELS[view.kind]} · ${view.subject.hotelName}`
export const rowTitle = (view: Pick<ApprovalView, 'subject'>) =>
  isCashSubject(view.subject)
    ? `${naira(view.subject.difference)} cash difference · ${forWhom(view.subject)}`
    : isFolioSubject(view.subject)
      ? view.subject.folioAction === 'credit_limit'
        ? creditLimitRow(view.subject)
        : view.subject.folioAction === 'pay_later'
          ? payLaterRow(view.subject)
          : view.subject.folioAction === 'manual_journal'
            ? journalRow(view.subject)
            : view.subject.folioAction === 'credit_note'
              ? creditNoteRow(view.subject)
              : view.subject.folioAction === 'bill'
                ? billRow(view.subject)
                : view.subject.folioAction === 'stock_count'
                  ? stockCountRow(view.subject)
                  : view.subject.folioAction === 'purchase_order'
                    ? orderRow(view.subject)
                    : view.subject.folioAction === 'payroll_run'
                      ? payrollRow(view.subject)
                      : `${FOLIO_WORDS[view.subject.folioAction]} ${naira(view.subject.amount)} · ${view.subject.reservationNumber}`
      : isWaiverSubject(view.subject)
        ? `Waive ${naira(view.subject.penalty.amount)} · ${view.subject.reservationNumber}`
        : view.subject.amountOff
          ? `${naira(view.subject.amountOff)} off · ${view.subject.guestName}`
          : `Discount ${view.subject.percent}% · ${view.subject.guestName}`
export const rowAmount = (view: Pick<ApprovalView, 'subject'>) =>
  isCashSubject(view.subject)
    ? naira(view.subject.difference)
    : isFolioSubject(view.subject)
      ? naira(view.subject.amount)
      : isWaiverSubject(view.subject)
        ? naira(view.subject.penalty.amount)
        : `− ${naira(view.subject.discountTotal)}`

// Brick 10's kinds: a refund, a void or correction, a transfer to confirm.
export const FOLIO_WORDS: Record<FolioApprovalSubject['folioAction'], string> = {
  refund: 'Refund',
  posting_void: 'Void',
  transfer_confirmation: 'Confirm transfer',
  credit_limit: 'Settle',
  pay_later: 'Pay later',
  pos_void: 'Void after send',
  pos_comp: 'Comp',
  manual_journal: 'Journal',
  credit_note: 'Credit note',
  bill: 'Bill',
  stock_count: 'Stock count',
  purchase_order: 'Purchase order',
  payroll_run: 'Payroll',
}

// Stage 5 brick 13: "November 2026 payroll ₦4,218,450.00 net · 25 staff · Kora Hospitality Ltd"
export const payrollRow = (subject: FolioApprovalSubject) =>
  [
    `${subject.guestName} ${naira(subject.amount)} net`,
    subject.reservationNumber,
    subject.hotelName,
  ].join(' · ')

// Stage 5 brick 10: "Purchase order ₦260,000.00 · PO-VI-0001 · Bariga Fresh Fish Ltd · Musa Danladi"
export const orderRow = (subject: FolioApprovalSubject) =>
  [
    `Purchase order ${naira(subject.amount)}`,
    subject.reservationNumber,
    subject.guestName,
    subject.requesterName,
  ].join(' · ')

// Stage 5 brick 6: "Bill ₦850,000.00 · MDS-0412 · Mainland Diesel Supply Ltd · Tunde Bello"
export const billRow = (subject: FolioApprovalSubject) =>
  [
    `Bill ${naira(subject.amount)}`,
    subject.reservationNumber,
    subject.guestName,
    subject.requesterName,
  ].join(' · ')

// Stage 5 brick 9: "Stock count ₦85,600.00 short · Bar store · Musa Danladi"
export const stockCountRow = (subject: FolioApprovalSubject) =>
  [`Stock count ${subject.what}`, subject.guestName, subject.requesterName].join(' · ')

// Stage 5 brick 3: "Credit note ₦73,500.00 · KHL-000118 · Acme Energy Ltd"
export const creditNoteRow = (subject: FolioApprovalSubject) =>
  `Credit note ${naira(subject.amount)} · ${subject.reservationNumber} · ${subject.guestName}`

// Brick 13b: "Pay later · ₦186,000.00 · Ngozi Okafor · Room 404 · Chiamaka Eze"
export const payLaterRow = (subject: FolioApprovalSubject) =>
  [
    `Pay later · ${naira(subject.amount)}`,
    subject.guestName,
    subject.roomNumber ? `Room ${subject.roomNumber}` : subject.what,
    subject.requesterName,
  ].join(' · ')

// Brick 12: the account a credit_limit request settles to, from its `what` ("Settle to Acme Energy
// Ltd"), and what it is over by ("₦310,000.00 over its ₦4,500,000.00 limit"), from its `detail`.
export const settleAccount = (subject: Pick<FolioApprovalSubject, 'what'>) =>
  subject.what.replace(/^Settle to /, '')
const overLine = (subject: Pick<FolioApprovalSubject, 'detail'>) =>
  subject.detail?.split(' · ')[0] ?? ''

// "₦390,000.00 over Acme Energy Ltd's limit · Chiamaka Eze · Room 4xx"
export const creditLimitRow = (subject: FolioApprovalSubject) =>
  [
    `${naira(subject.amount)} over ${settleAccount(subject)}'s limit`,
    subject.requesterName,
    subject.roomNumber ? `Room ${subject.roomNumber}` : subject.reservationNumber,
  ].join(' · ')

// Stage 5 brick 1: "Journal ₦3,250,000.00 · Accrue November security contract · Kunle Ade"
export const journalRow = (subject: FolioApprovalSubject) =>
  [`Journal ${naira(subject.amount)}`, subject.what, subject.requesterName].join(' · ')

// "Refund ₦45,000.00 · VI-2611-0419 · Kola Shittu", "Confirm a ₦450,000.00 transfer for Kwame Asante?"
export function folioTitle(subject: FolioApprovalSubject): string {
  if (subject.folioAction === 'credit_limit') {
    // "Settle ₦390,000.00 to Acme Energy Ltd, ₦310,000.00 over its ₦4,500,000.00 limit?"
    const over = overLine(subject)
    return `Settle ${naira(subject.amount)} to ${settleAccount(subject)}${over ? `, ${over}` : ''}?`
  }
  if (subject.folioAction === 'pay_later') {
    // "Approve Pay later ₦186,000.00 for Ngozi Okafor?"
    return `Approve Pay later ${naira(subject.amount)} for ${subject.guestName}?`
  }
  if (subject.folioAction === 'manual_journal') {
    // "Post the ₦3,250,000.00 journal Accrue November security contract?"
    return `Post the ${naira(subject.amount)} ${subject.correction ? 'reversal' : 'journal'} ${subject.what}?`
  }
  if (subject.folioAction === 'credit_note') {
    // "Approve a ₦73,500.00 credit note to Acme Energy Ltd against KHL-000118?"
    return `Approve ${withArticle(subject.amount)} credit note to ${subject.guestName} against ${subject.reservationNumber}?`
  }
  if (subject.folioAction === 'stock_count') {
    // "Approve Bar store's count, ₦85,600.00 short?"
    return `Approve ${subject.guestName}'s count, ${subject.what}?`
  }
  if (subject.folioAction === 'payroll_run') {
    // "Approve November 2026 payroll, ₦4,218,450.00 net to 25 staff?"
    return `Approve ${subject.guestName}, ${naira(subject.amount)} net to ${subject.reservationNumber}?`
  }
  if (subject.folioAction === 'purchase_order') {
    // "Approve PO-VI-0001, ₦260,000.00 to Bariga Fresh Fish Ltd?"
    return `Approve ${subject.reservationNumber}, ${naira(subject.amount)} to ${subject.guestName}?`
  }
  if (subject.folioAction === 'bill') {
    // "Approve the ₦850,000.00 bill MDS-0412 from Mainland Diesel Supply Ltd?"
    return `Approve the ${naira(subject.amount)} bill ${subject.reservationNumber} from ${subject.guestName}?`
  }
  if (subject.folioAction === 'transfer_confirmation') {
    return `Confirm ${withArticle(subject.amount)} transfer for ${subject.guestName}?`
  }
  if (subject.folioAction === 'posting_void') {
    return `${subject.correction ? 'Correct' : 'Void'} ${naira(subject.amount)} ${subject.what} · ${subject.reservationNumber}`
  }
  return `Refund ${naira(subject.amount)} · ${subject.reservationNumber} · ${subject.guestName}`
}

// "Requested by Chiamaka. Her refund limit is ₦20,000.00."
export function folioMeta(subject: FolioApprovalSubject, askedAt: Date, timeZone: string): string {
  const first = firstNameOf(subject.requesterName)
  const device = subject.deviceName ? ` on ${subject.deviceName}` : ''
  if (subject.folioAction === 'pay_later') {
    // "Requested by Chiamaka · Reason: Pays at check-out · Asked at 13:05 on FD-VI-01."
    return `Requested by ${first} · Reason: ${subject.reason ?? ''} · Asked at ${clockAt(askedAt, timeZone)}${device}.`
  }
  if (subject.folioAction === 'manual_journal' || subject.folioAction === 'credit_note') {
    // "Kora Hospitality Ltd · Dated 25 Nov 2026 · Drafted by Kunle · Asked at 09:12."
    return `${subject.hotelName} · ${subject.folioLabel} · Drafted by ${first} · Asked at ${clockAt(askedAt, timeZone)}.`
  }
  if (subject.folioAction === 'stock_count') {
    // "Kora Victoria Island · Counted 15 Dec 2026 · Counted by Musa · Asked at 09:12."
    return `${subject.hotelName} · ${subject.folioLabel} · Counted by ${first} · Asked at ${clockAt(askedAt, timeZone)}.`
  }
  if (subject.folioAction === 'payroll_run') {
    // "Kora Hospitality Ltd · Dated 30 Nov 2026 · Prepared by Yetunde · Asked at 09:12."
    return `${subject.hotelName} · ${subject.folioLabel} · Prepared by ${first} · Asked at ${clockAt(askedAt, timeZone)}.`
  }
  if (subject.folioAction === 'purchase_order') {
    // "Kora Victoria Island · Kitchen store · Raised by Musa · Asked at 09:12."
    return `${subject.hotelName} · ${subject.folioLabel} · Raised by ${first} · Asked at ${clockAt(askedAt, timeZone)}.`
  }
  if (subject.folioAction === 'bill') {
    // "Kora Victoria Island · Bill dated 13 Dec 2026 · Entered by Tunde (limit ₦500,000.00) · Asked at 09:12."
    const limit =
      subject.requesterLimit === null || dec(subject.requesterLimit).isZero()
        ? ''
        : ` (limit ${naira(subject.requesterLimit)})`
    return `${subject.hotelName} · ${subject.folioLabel} · Entered by ${first}${limit} · Asked at ${clockAt(askedAt, timeZone)}.`
  }
  if (subject.folioAction === 'credit_limit') {
    // "Room 4xx · Kayode Ajibola · Requested by Chiamaka · Asked at 07:36 on FD-VI-01."
    const room = subject.roomNumber ? `Room ${subject.roomNumber} · ` : ''
    return `${room}${subject.guestName} · Requested by ${first} · Asked at ${clockAt(askedAt, timeZone)}${device}.`
  }
  const limit =
    subject.folioAction === 'refund'
      ? subject.requesterLimit === null || dec(subject.requesterLimit).isZero()
        ? ` ${first} can't give refunds.`
        : ` ${first}'s refund limit is ${naira(subject.requesterLimit)}.`
      : ''
  return `Requested by ${first}.${limit} Asked at ${clockAt(askedAt, timeZone)}${device}.`
}

export function folioFigures(subject: FolioApprovalSubject) {
  if (subject.folioAction === 'manual_journal') {
    const rows: { label: string; value: string; strong?: boolean }[] = [
      { label: 'Journal', value: subject.reservationNumber },
      { label: 'Lines', value: subject.detail ?? '' },
    ]
    if (subject.reason) rows.push({ label: 'Reason', value: subject.reason })
    rows.push({ label: 'Debits = credits', value: naira(subject.amount), strong: true })
    return rows
  }
  if (subject.folioAction === 'credit_note') {
    return [
      { label: 'Invoice', value: `${subject.reservationNumber} · ${subject.guestName}` },
      { label: 'Reason', value: subject.what },
      { label: 'Lines', value: subject.detail ?? '' },
      { label: 'Credit note', value: naira(subject.amount), strong: true },
    ]
  }
  if (subject.folioAction === 'stock_count') {
    const store = {
      label: 'Store',
      value: `${subject.guestName} · ${subject.hotelName}`,
      strong: false,
    }
    // The counter's own view of their request carries no figures (the count is blind).
    if (subject.detail === null) return [store]
    return [
      store,
      { label: 'Differences', value: subject.detail },
      { label: 'Difference to approve', value: subject.what, strong: true },
    ]
  }
  if (subject.folioAction === 'payroll_run') {
    return [
      { label: 'Run', value: `${subject.guestName} · ${subject.reservationNumber}` },
      { label: 'Totals', value: subject.detail ?? '' },
      { label: 'Net to staff', value: naira(subject.amount), strong: true },
    ]
  }
  if (subject.folioAction === 'purchase_order') {
    return [
      { label: 'Supplier', value: `${subject.guestName} · ${subject.reservationNumber}` },
      { label: 'Lines', value: subject.detail ?? subject.what },
      { label: 'Order', value: naira(subject.amount), strong: true },
    ]
  }
  if (subject.folioAction === 'bill') {
    return [
      { label: 'Supplier', value: `${subject.guestName} · ${subject.reservationNumber}` },
      { label: 'Lines', value: subject.detail ?? subject.what },
      { label: 'Bill', value: naira(subject.amount), strong: true },
    ]
  }
  const rows: { label: string; value: string; strong?: boolean }[] = [
    {
      label: 'Booking',
      value: [
        subject.reservationNumber,
        subject.roomNumber ? `Room ${subject.roomNumber}` : null,
        subject.folioLabel,
      ]
        .filter(Boolean)
        .join(' · '),
    },
    { label: subject.folioAction === 'refund' ? 'How' : 'What', value: subject.what },
  ]
  if (subject.detail) rows.push({ label: 'Details', value: subject.detail })
  rows.push({
    label:
      subject.folioAction === 'refund'
        ? 'Refund'
        : subject.folioAction === 'credit_limit'
          ? 'To settle'
          : subject.folioAction === 'pay_later'
            ? 'Not covered'
            : subject.folioAction === 'posting_void'
              ? subject.correction
                ? 'Correction'
                : 'Void'
              : 'Transfer',
    value: naira(subject.amount),
    strong: true,
  })
  return rows
}

export const folioApproveLabel = (subject: FolioApprovalSubject) =>
  subject.folioAction === 'manual_journal'
    ? subject.correction
      ? 'Approve and post reversal'
      : 'Approve and post'
    : subject.folioAction === 'credit_note'
      ? 'Approve credit note'
      : subject.folioAction === 'bill'
        ? 'Approve bill'
        : subject.folioAction === 'purchase_order'
          ? 'Approve order'
          : subject.folioAction === 'payroll_run'
            ? 'Approve payroll'
            : subject.folioAction === 'stock_count'
              ? 'Approve count'
              : subject.folioAction === 'credit_limit'
                ? 'Approve settlement'
                : subject.folioAction === 'pay_later'
                  ? 'Approve Pay later'
                  : subject.folioAction === 'refund'
                    ? `Approve and refund ${naira(subject.amount)}`
                    : subject.folioAction === 'posting_void'
                      ? subject.correction
                        ? 'Approve correction'
                        : 'Approve void'
                      : 'Confirm transfer received'

export const nobodyFolioLine = (subject: FolioApprovalSubject) =>
  `Nobody at ${subject.hotelName} can approve this right now. Ask finance or the owner.`

// "Waive penalty ₦257,250.00 on VI-2611-0447 · Kelechi Obi"
export const waiverTitle = (subject: WaiverSubject) =>
  `Waive penalty ${naira(subject.penalty.amount)} on ${subject.reservationNumber} · ${subject.guestName}`

// "Chiamaka can't waive penalties. Asked at 11:21 on FD-VI-01."
export function waiverMeta(subject: WaiverSubject, askedAt: Date, timeZone: string) {
  const device = subject.deviceName ? ` on ${subject.deviceName}` : ''
  return `${firstNameOf(subject.requesterName)} can't waive penalties. Asked at ${clockAt(askedAt, timeZone)}${device}.`
}

// The prompt's figures for a waiver: the penalty, its basis and the policy.
export function waiverFigures(subject: WaiverSubject) {
  return [
    { label: 'Booking', value: `${subject.reservationNumber} · ${subject.roomTypeName}` },
    { label: 'Policy', value: subject.penalty.policy },
    {
      label: PENALTY_KIND_LABELS[subject.penalty.kind],
      value: subject.penalty.basisLabel,
    },
    { label: 'Penalty to waive', value: naira(subject.penalty.amount), strong: true },
  ]
}

// "Nobody at Kora Victoria Island can waive penalties right now."
export const nobodyWaiverLine = (subject: WaiverSubject) =>
  `Nobody at ${subject.hotelName} can waive penalties right now.`

// "2 min", "1 h", "yesterday": how long ago, as the rows say it.
export function age(iso: string, now = new Date()): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h`
  const days = Math.floor(hours / 24)
  return days === 1 ? 'yesterday' : `${days} days`
}

export function statusBadge(view: Pick<ApprovalView, 'status' | 'usedFor'>): {
  tone: 'amber' | 'emerald' | 'slate'
  label: string
} {
  const labels: Record<ApprovalStatus, string> = {
    pending: 'Waiting',
    approved: view.usedFor ? `Approved · used for ${view.usedFor}` : 'Approved',
    declined: 'Declined',
    cancelled: 'Cancelled',
    expired: 'Expired',
  }
  const tone =
    view.status === 'pending' ? 'amber' : view.status === 'approved' ? 'emerald' : 'slate'
  return { tone, label: labels[view.status] }
}

// Review & book while a request is out, and once it's answered.
// What answerLine needs: the answer, and either the request's subject or the words for what was
// asked ("15%") when there's no stored request to read it from (the booking sheet's own waiting line).
export type AnswerLineInput = Pick<
  ApprovalView,
  'status' | 'requestedAt' | 'expiresAt' | 'answeredAt' | 'comment'
> & { approver: { name: string } | null } & (Pick<ApprovalView, 'subject'> | { what: string })

export function answerLine(view: AnswerLineInput, timeZone: string): string {
  const name = view.approver?.name ?? 'the manager'
  const first = firstNameOf(name)
  switch (view.status) {
    case 'pending':
      return `Waiting for ${name} · asked ${clockAt(view.requestedAt, timeZone)} · expires ${clockAt(view.expiresAt, timeZone)}`
    case 'approved':
      return `Approved by ${name} at ${clockAt(view.answeredAt ?? view.requestedAt, timeZone)}`
    case 'declined':
      return `${name} declined ${'what' in view ? view.what : whatOf(view.subject)}${view.comment ? `: “${view.comment}”` : ''}`
    case 'expired':
      return view.answeredAt
        ? `${first}'s approval expired at ${clockAt(view.expiresAt, timeZone)}. Ask again.`
        : `${first} didn't answer by ${clockAt(view.expiresAt, timeZone)}. Ask again or change the discount.`
    default:
      return `Request to ${first} cancelled`
  }
}

// The bell's "Your requests" line: "Tunde approved 15% for Sarah Collins".
export function yourRequestLine(view: Pick<ApprovalView, 'status' | 'approver' | 'subject'>) {
  const first = firstNameOf(view.approver?.name ?? 'The manager')
  const what = `${whatOf(view.subject)} for ${forWhom(view.subject)}`
  switch (view.status) {
    case 'pending':
      return `Waiting for ${view.approver?.name ?? 'a manager'} · ${what}`
    case 'approved':
      return `${first} approved ${what}`
    case 'declined':
      return `${first} declined ${what}`
    case 'expired':
      return `${first}'s answer expired · ${what}`
    default:
      return `Cancelled · ${what}`
  }
}

export const percentText = (value: string) => `${formatPercent(value)}%`
