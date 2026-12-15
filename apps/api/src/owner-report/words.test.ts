// How exceptions read (spec: "The exceptions"): facts with names and amounts, no alarm words.
import { ALARM_WORDS, compactNaira } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { type EventRow, typeOf, describe as words } from './words.ts'

const row = (action: string, after: Record<string, unknown>, extra: Partial<EventRow> = {}) =>
  ({
    id: '01a22f7d-0000-7000-8000-000000000001',
    action,
    actorName: 'Ibrahim Musa',
    reason: null,
    after,
    createdAt: new Date('2026-11-25T23:58:00Z'),
    approverName: null,
    reservationId: null,
    drawerName: 'Desk 1',
    ...extra,
  }) satisfies EventRow

describe('exception words', () => {
  it("reads an owner's self-approval by its kind, reference and hotel (decision 0041)", () => {
    const self = row(
      'approval.self_approved',
      {
        exception: 'owner_self_approved',
        selfApproved: true,
        kind: 'credit_note',
        kindLabel: 'Credit note',
        reference: 'KHL-CN-000002',
        hotelName: 'Kora Victoria Island',
        amount: '73500.00',
      },
      { actorName: 'Adaeze Okafor', reason: 'Rate correction', approverName: 'Adaeze Okafor' },
    )
    expect(typeOf(self)).toBe('owner_self_approved')
    expect(words('owner_self_approved', self)).toMatchObject({
      title: 'Credit note · KHL-CN-000002 · Kora Victoria Island',
      by: 'Adaeze Okafor',
      approvedBy: null,
      reason: 'Rate correction',
      amount: '73500.00',
    })
  })

  it('reads a stock variance by its shortages, and a cancelled count as cancelled', () => {
    const posted = row('stock_count.posted', {
      exception: 'stock_variance',
      title: 'Bar store count',
      total: '4000.00',
      short: '126000.00',
      over: '130000.00',
      submittedByName: 'Musa Danladi',
    })
    expect(words('stock_variance', posted)).toMatchObject({
      title: 'Bar store count',
      by: 'Musa Danladi',
      amount: '126000.00',
      sign: 'short',
    })
    const cancelled = row('stock_count.cancelled', {
      exception: 'stock_variance',
      status: 'cancelled',
      title: 'Kitchen store count',
      total: '-62400.00',
      short: '62400.00',
      submittedByName: 'Musa Danladi',
    })
    expect(words('stock_variance', cancelled).title).toBe('Kitchen store count · cancelled')
  })

  it('reads an employee bank change with the last 4 digits only (brick 12)', () => {
    const changed = row(
      'employee.bank_changed',
      {
        exception: 'employee_bank_changed',
        employeeName: 'Peter Eko',
        bankName: 'GTBank',
        last4: '2210',
      },
      { actorName: 'Yetunde Ogunleye', reason: 'New salary account' },
    )
    const read = words('employee_bank_changed', changed)
    expect(read).toMatchObject({
      title: 'Peter Eko · bank account changed to GTBank ••••2210',
      by: 'Yetunde Ogunleye',
    })
  })

  it('reads a transfer received short (brick 11)', () => {
    const short = row('transfer.received', {
      exception: 'transfer_short',
      number: 'TR-VI-0001',
      route: 'Main store → Kora Ikeja GRA',
      shortWords: '2 short',
      shortValue: '800.00',
      receivedByName: 'Adaeze Okafor',
    })
    expect(words('transfer_short', short)).toMatchObject({
      title: 'TR-VI-0001 · Main store → Kora Ikeja GRA · 2 short · received by Adaeze Okafor',
      by: 'Adaeze Okafor',
      amount: '800.00',
      sign: 'short',
    })
  })

  it('reads a delivery over its order and a bill above what was received (brick 10)', () => {
    const over = row('goods.received', {
      exception: 'received_over_order',
      orderNumber: 'PO-VI-0001',
      receivedByName: 'Musa Danladi',
      overValue: '10000.00',
      overLines: [{ item: 'Tilapia', overWords: '2 kg over order' }],
    })
    expect(words('received_over_order', over)).toMatchObject({
      title: 'PO-VI-0001 · tilapia · 2 kg over order · received by Musa Danladi',
      by: 'Musa Danladi',
      amount: '10000.00',
    })
    const bill = row(
      'bill.approved',
      {
        exception: 'bill_over_order',
        supplierName: 'Bariga Fresh Fish',
        supplierInvoiceNumber: 'BFF-2211',
        overOrder: '12000.00',
        enteredByName: 'Kunle Ade',
        approverName: 'Adaeze Okafor',
      },
      { actorName: 'Adaeze Okafor' },
    )
    expect(words('bill_over_order', bill)).toMatchObject({
      title: 'Bariga Fresh Fish · BFF-2211 · ₦12,000.00 above what was received',
      by: 'Kunle Ade',
      approvedBy: 'Adaeze Okafor',
      amount: '12000.00',
    })
  })

  it('reads a POS void after send with who rang it, and no second person on one’s own (⚑ 6)', () => {
    const own = row(
      'pos_check.line_voided_after_send',
      {
        exception: 'pos_void_after_send',
        outlet: 'Pool bar',
        table: '3',
        name: 'Hennessy VS',
        quantity: 1,
        amount: '18000.00',
        rungBy: 'Femi Adeyemi',
        selfApproved: true,
      },
      { actorName: 'Femi Adeyemi', reason: 'Entered on the wrong table: re-rung on table 6' },
    )
    expect(words('pos_void_after_send', own)).toMatchObject({
      title: 'Pool bar · Table 3 · 1 × Hennessy VS · Rung and voided by Femi · no second person',
      by: 'Femi Adeyemi',
      reason: 'Entered on the wrong table: re-rung on table 6',
      amount: '18000.00',
    })
    const comped = row(
      'pos_check.line_comped',
      {
        exception: 'pos_comp',
        outlet: 'Calabash restaurant',
        table: '12',
        name: 'Chapman',
        quantity: 1,
        amount: '6000.00',
        rungBy: 'Emeka Nwosu',
        selfApproved: false,
        approverName: 'Femi Adeyemi',
      },
      { actorName: 'Emeka Nwosu' },
    )
    expect(words('pos_comp', comped)).toMatchObject({
      title: 'Calabash restaurant · Table 12 · 1 × Chapman · Rung and comped by Emeka',
      approvedBy: 'Femi Adeyemi',
      amount: '6000.00',
    })
  })
  it('reads a power log changed after night audit as the change, who and why', () => {
    const changed = row(
      'power_log.changed',
      {
        exception: 'power_log_changed_after_audit',
        words: 'Power log 19 Nov changed after night audit · diesel used 840 → 880 L',
      },
      { actorName: 'Sani Bello', reason: 'Meter misread at handover' },
    )
    expect(typeOf(changed)).toBe('power_log_changed_after_audit')
    expect(words('power_log_changed_after_audit', changed)).toMatchObject({
      title: 'Power log 19 Nov changed after night audit · diesel used 840 → 880 L',
      by: 'Sani Bello',
      reason: 'Meter misread at handover',
      amount: null,
    })
  })
  it('reads a written-off late charge as facts: room, minibar, guest, poster, amount, note', () => {
    const off = row(
      'late_charge.resolved',
      {
        exception: 'late_charge_written_off',
        status: 'written_off',
        roomNumber: '808',
        guestName: 'Ada Obi',
        total: '4500.00',
        postedBy: 'Blessing Udo',
      },
      { actorName: 'Chiamaka Eze', reason: 'Guest unreachable' },
    )
    expect(typeOf(off)).toBe('late_charge_written_off')
    expect(words('late_charge_written_off', off)).toMatchObject({
      title: 'Room 808 · Minibar written off · Ada Obi · posted by Blessing Udo',
      by: 'Chiamaka Eze',
      reason: 'Guest unreachable',
      amount: '4500.00',
    })
  })

  it('lists a shift closed for someone else once, with its difference', () => {
    const closed = row(
      'cashier_shift.closed',
      {
        exception: 'shift_closed_for_other',
        cashVariance: true,
        number: 3,
        cashierName: 'Chiamaka Eze',
        totalDifference: '-2000.00',
        closeOtherReason: 'Went home without closing',
      },
      { reason: 'Change given twice' },
    )
    expect(typeOf(closed)).toBe('shift_closed_for_other')
    expect(words('shift_closed_for_other', closed)).toMatchObject({
      title: 'Shift 3 · Desk 1 · Chiamaka Eze · counted by Ibrahim Musa',
      reason: 'Went home without closing · Difference: Change given twice',
      amount: '2000.00',
      sign: 'short',
    })
  })

  it('names a cash variance over, a handover, and a room count change', () => {
    const over = row('cashier_shift.closed', {
      exception: 'cash_variance',
      number: 2,
      cashierName: 'Halima Bello',
      totalDifference: '500.00',
    })
    expect(words('cash_variance', over)).toMatchObject({ amount: '500.00', sign: 'over' })
    const handover = row('cashier_shift.opened', {
      exception: 'cash_variance',
      stage: 'handover',
      number: 4,
      cashierName: 'Emeka Okoro',
      handover: { difference: '-1000.00', previousCashierName: 'Halima Bello' },
    })
    expect(words('cash_variance', handover).title).toContain('handed over by Halima Bello')
    const archived = row('room.archived', {
      roomCountChange: true,
      liveProperty: true,
      number: '503',
    })
    expect(typeOf(archived)).toBe('room_count_changed')
    expect(words('room_count_changed', archived).title).toBe('Room archived · Room 503')
  })

  it('never uses an alarm word for any type', () => {
    const text = JSON.stringify(
      ['discount', 'refund', 'void', 'not_covered', 'credit_limit_exceeded'].map((type) =>
        words(type as never, row('x.y', { exception: type, guestName: 'Ngozi Okafor' })),
      ),
    ).toLowerCase()
    for (const word of ALARM_WORDS) expect(text).not.toContain(word)
  })

  it('writes compact naira for the summary', () => {
    expect(compactNaira('18612345.00')).toBe('₦18.6M')
    expect(compactNaira('2000000.00')).toBe('₦2M')
    expect(compactNaira('159000.00')).toBe('₦159k')
    expect(compactNaira('950.00')).toBe('₦950')
  })
})
