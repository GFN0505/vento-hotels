import { describe, expect, it } from 'vitest'
import {
  age,
  answerLine,
  cashLimitLine,
  cashMeta,
  cashTitle,
  folioApproveLabel,
  folioTitle,
  nobodyLine,
  promptMeta,
  promptTitle,
  rowAmount,
  rowLabel,
  rowTitle,
  statusBadge,
  subjectFigures,
  withArticle,
  withoutPinLine,
  yourRequestLine,
} from './format'

const SUBJECT = {
  hotelName: 'Kora Victoria Island',
  guestName: 'Sarah Collins',
  roomTypeName: 'Deluxe King',
  planName: 'Bed & breakfast',
  arrival: '2026-12-09',
  departure: '2026-12-12',
  nights: 3,
  planPrice: '168000.00',
  newPrice: '142800.00',
  varies: false,
  percent: '15',
  discountTotal: '75600.00',
  totalBefore: '617400.00',
  totalAfter: '524790.00',
  depositAfter: '174930.00',
  reason: 'repeat_guest' as const,
  reasonText: null,
  note: 'Stayed 4 times this year',
  requesterName: 'Chiamaka Eze',
  requesterLimit: '12',
  requesterRole: 'front desk',
  deviceName: 'FD-VI-01',
}
const TZ = 'Africa/Lagos'
const VIEW = {
  kind: 'stay_discount' as const,
  subject: SUBJECT,
  status: 'pending' as const,
  approver: { memberId: 'm', name: 'Tunde Bello' },
  requestedAt: '2026-11-25T09:36:00.000Z',
  expiresAt: '2026-11-25T10:06:00.000Z',
  answeredAt: null,
  comment: null,
  usedFor: null,
}

describe('the approval prompt', () => {
  it('says what is asked, by whom, and the figures', () => {
    expect(promptTitle(SUBJECT)).toBe('Discount 15% on Deluxe King · Bed & breakfast')
    expect(promptMeta(SUBJECT, new Date(VIEW.requestedAt), TZ)).toBe(
      "Chiamaka's limit is 12%. Asked at 10:36 on FD-VI-01.",
    )
    expect(subjectFigures(SUBJECT).map((f) => `${f.label}: ${f.value}`)).toEqual([
      'Plan price: ₦168,000.00 a night',
      'Discount 15%: − ₦25,200.00 a night',
      'New rate: ₦142,800.00 a night',
      'Stay total incl. taxes: ₦617,400.00 → ₦524,790.00',
    ])
  })
  it('shows an amount off the stay with the totals before and after (stage 6)', () => {
    const amount = { ...SUBJECT, amountOff: '20000.00', percent: '11.91' }
    expect(promptTitle(amount)).toBe('₦20,000.00 off Deluxe King · Bed & breakfast (11.91%)')
    expect(subjectFigures(amount).map((f) => `${f.label}: ${f.value}`)).toEqual([
      'Discount 11.91%: ₦20,000.00 off the stay',
      'Stay total incl. taxes: ₦617,400.00 → ₦524,790.00',
    ])
  })
  it('says when nobody can approve', () => {
    expect(nobodyLine(SUBJECT)).toBe(
      'Nobody at Kora Victoria Island can approve 15% right now. Use up to 12%.',
    )
    expect(withoutPinLine(['Tunde Bello'])).toBe(
      "Approvers need a PIN. Tunde Bello hasn't set one yet.",
    )
    expect(withoutPinLine([])).toBeUndefined()
  })
})

describe('inbox rows and Review', () => {
  it('names the kind, the hotel, the guest and the discount over the stay', () => {
    expect(rowLabel(VIEW)).toBe('Over limit · Kora Victoria Island')
    expect(rowTitle(VIEW)).toBe('Discount 15% · Sarah Collins')
    expect(rowAmount(VIEW)).toBe('− ₦75,600.00')
    expect(statusBadge({ status: 'approved', usedFor: 'VI-2611-0484' }).label).toBe(
      'Approved · used for VI-2611-0484',
    )
    expect(statusBadge({ status: 'pending', usedFor: null })).toEqual({
      tone: 'amber',
      label: 'Waiting',
    })
    expect(age('2026-11-25T09:36:00.000Z', new Date('2026-11-25T09:38:30.000Z'))).toBe('2 min')
  })
  it('writes the waiting, approved, declined and expired lines', () => {
    expect(answerLine(VIEW, TZ)).toBe('Waiting for Tunde Bello · asked 10:36 · expires 11:06')
    expect(
      answerLine({ ...VIEW, status: 'approved', answeredAt: '2026-11-25T09:39:00.000Z' }, TZ),
    ).toBe('Approved by Tunde Bello at 10:39')
    expect(answerLine({ ...VIEW, status: 'declined', comment: 'Max 12% this week' }, TZ)).toBe(
      'Tunde Bello declined 15%: “Max 12% this week”',
    )
    expect(answerLine({ ...VIEW, status: 'expired' }, TZ)).toBe(
      "Tunde didn't answer by 11:06. Ask again or change the discount.",
    )
    expect(yourRequestLine({ ...VIEW, status: 'approved' })).toBe(
      'Tunde approved 15% for Sarah Collins',
    )
  })
})

describe('cash differences', () => {
  const subject = {
    stage: 'close' as const,
    hotelName: 'Kora Victoria Island',
    drawerName: 'Desk 2',
    shiftNumber: 3,
    shiftBusinessDate: '2026-11-24',
    difference: '12500.00',
    lines: [{ label: 'Cash', difference: '12500.00', words: 'over' as const }],
    handover: null,
    reason: 'Late check-out fee',
    requesterName: 'Ibrahim Musa',
    requesterRole: 'front desk',
    requesterLimit: '5000.00',
    deviceName: null,
  }

  it('asks as the spec words it, with the right article', () => {
    expect(cashTitle(subject)).toBe('Approve a ₦12,500.00 difference on shift 3?')
    expect(
      cashTitle({ ...subject, stage: 'handover', shiftNumber: null, difference: '8000.00' }),
    ).toBe('Approve an ₦8,000.00 hand-over difference on Desk 2?')
    expect(withArticle('18000.00')).toBe('an ₦18,000.00')
    expect(withArticle('180000.00')).toBe('a ₦180,000.00')
    expect(cashMeta(subject)).toBe('Desk 2 · Ibrahim Musa · Cash ₦12,500.00 over')
    expect(cashLimitLine(subject)).toBe("Ibrahim's limit is ₦5,000.00.")
    expect(rowTitle({ subject })).toBe('₦12,500.00 cash difference · Ibrahim Musa · Shift 3')
  })
})

describe('a settlement over a credit limit', () => {
  const subject = {
    folioAction: 'credit_limit' as const,
    hotelName: 'Kora Victoria Island',
    guestName: 'Kayode Ajibola',
    reservationNumber: 'VI-2611-0471',
    roomNumber: '412',
    folioLabel: 'Folio B · Acme Energy Ltd',
    amount: '390000.00',
    what: 'Settle to Acme Energy Ltd',
    detail: '₦310,000.00 over its ₦4,500,000.00 limit · owes ₦4,420,000.00',
    correction: false,
    reason: 'Company confirmed payment',
    requesterName: 'Chiamaka Eze',
    requesterRole: 'front desk',
    requesterLimit: null,
    deviceName: null,
  }

  it('asks, lists and approves as the spec words it', () => {
    expect(folioTitle(subject)).toBe(
      'Settle ₦390,000.00 to Acme Energy Ltd, ₦310,000.00 over its ₦4,500,000.00 limit?',
    )
    expect(rowTitle({ subject })).toBe(
      "₦390,000.00 over Acme Energy Ltd's limit · Chiamaka Eze · Room 412",
    )
    expect(folioApproveLabel(subject)).toBe('Approve settlement')
  })
})

describe('Pay later (brick 13b)', () => {
  const subject = {
    folioAction: 'pay_later' as const,
    hotelName: 'Kora Victoria Island',
    guestName: 'Ngozi Okafor',
    reservationNumber: 'VI-2611-0405',
    roomNumber: '404',
    folioLabel: 'Folio A · Guest',
    amount: '186000.00',
    what: 'Check in',
    detail: '25–27 Nov 2026 · 2 nights · ₦150,000.00 received',
    correction: false,
    reason: 'Pays at check-out',
    requesterName: 'Chiamaka Eze',
    requesterRole: 'front desk',
    requesterLimit: null,
    deviceName: 'FD-VI-01',
  }

  it('asks, lists and approves as the spec words it', () => {
    expect(folioTitle(subject)).toBe('Approve Pay later ₦186,000.00 for Ngozi Okafor?')
    expect(rowTitle({ subject })).toBe(
      'Pay later · ₦186,000.00 · Ngozi Okafor · Room 404 · Chiamaka Eze',
    )
    expect(rowLabel({ kind: 'pay_later', subject })).toBe('Pay later · Kora Victoria Island')
    expect(folioApproveLabel(subject)).toBe('Approve Pay later')
    expect(rowAmount({ subject })).toBe('₦186,000.00')
  })
})
