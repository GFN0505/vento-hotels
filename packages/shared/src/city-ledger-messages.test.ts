import { describe, expect, it } from 'vitest'
import {
  messageSubject,
  messageTitle,
  reminderStepOn,
  sendNowPeriod,
  statementPeriodOn,
  statementPeriodWords,
} from './city-ledger-messages.ts'

describe('the reminder schedule', () => {
  const due = '2026-12-18'
  it('names the step due on each day: 3 before, on the day, 7 and 30 after', () => {
    expect(reminderStepOn(due, '2026-12-14')).toBeNull()
    expect(reminderStepOn(due, '2026-12-15')).toBe('before_due')
    expect(reminderStepOn(due, '2026-12-18')).toBe('due')
    expect(reminderStepOn(due, '2026-12-25')).toBe('past_7')
    expect(reminderStepOn(due, '2027-01-17')).toBe('past_30')
  })

  it('sends a missed step up to 3 days late, then skips it', () => {
    expect(reminderStepOn(due, '2026-12-28')).toBe('past_7')
    expect(reminderStepOn(due, '2026-12-29')).toBeNull()
    expect(reminderStepOn(due, '2027-01-20')).toBe('past_30')
    expect(reminderStepOn(due, '2027-01-21')).toBeNull()
  })

  it('sends the previous month’s statement from the 1st to the 4th', () => {
    expect(statementPeriodOn('2027-01-01')).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(statementPeriodOn('2027-03-04')).toEqual({ from: '2027-02-01', to: '2027-02-28' })
    expect(statementPeriodOn('2027-03-05')).toBeNull()
    expect(sendNowPeriod('2026-12-14')).toEqual({ from: '2026-11-01', to: '2026-12-14' })
  })
})

describe('the words', () => {
  it('names a whole month, or the dates', () => {
    expect(statementPeriodWords('2026-12-01', '2026-12-31')).toBe('December 2026')
    expect(statementPeriodWords('2026-11-01', '2026-12-14')).toBe('1 Nov – 14 Dec 2026')
    expect(statementPeriodWords('2026-12-01', '2027-01-03')).toBe('1 Dec 2026 – 3 Jan 2027')
  })

  it('writes the subjects and the log titles as the spec does', () => {
    expect(
      messageSubject({
        kind: 'statement',
        companyName: 'Kora Hospitality Ltd',
        from: '2026-12-01',
        to: '2026-12-31',
      }),
    ).toBe('Statement from Kora Hospitality Ltd · December 2026')
    const invoice = { invoiceNumber: 'KHL-000120', dueDate: '2026-12-18' }
    expect(messageSubject({ kind: 'before_due', ...invoice })).toBe(
      'KHL-000120 is due on 18 December',
    )
    expect(messageSubject({ kind: 'due', ...invoice })).toBe('KHL-000120 is due today')
    expect(messageSubject({ kind: 'past_30', ...invoice })).toBe('KHL-000120 is overdue')
    expect(
      messageTitle({
        kind: 'before_due',
        invoiceNumber: 'KHL-000120',
        periodFrom: null,
        periodTo: null,
      }),
    ).toBe('Reminder · KHL-000120 · 3 days before due')
    expect(
      messageTitle({
        kind: 'statement',
        invoiceNumber: null,
        periodFrom: '2026-12-01',
        periodTo: '2026-12-31',
      }),
    ).toBe('Statement · December 2026')
  })
})
