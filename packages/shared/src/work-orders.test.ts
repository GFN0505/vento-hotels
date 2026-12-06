import { describe, expect, it } from 'vitest'
import {
  canDo,
  columnOf,
  compareWorkOrders,
  faultWords,
  oooReasonOf,
  workOrderAge,
  workOrderHeadline,
  workOrderNumber,
} from './work-orders.ts'

describe('work orders', () => {
  it('numbers WO-0001 upward', () => {
    expect(workOrderNumber(1)).toBe('WO-0001')
    expect(workOrderNumber(13)).toBe('WO-0013')
    expect(workOrderNumber(12345)).toBe('WO-12345')
  })

  it('follows open → assigned → in progress → resolved → closed, with Start from open', () => {
    expect(canDo('open', 'start')).toBe(true)
    expect(canDo('open', 'assign')).toBe(true)
    expect(canDo('assigned', 'assign')).toBe(true)
    expect(canDo('in_progress', 'assign')).toBe(false)
    expect(canDo('in_progress', 'resolve')).toBe(true)
    expect(canDo('assigned', 'resolve')).toBe(false)
    expect(canDo('resolved', 'reopen')).toBe(true)
    expect(canDo('resolved', 'close')).toBe(true)
    expect(canDo('closed', 'reopen')).toBe(false)
  })

  it('puts resolved work orders on the board only on the day they were resolved', () => {
    expect(columnOf({ status: 'open', resolvedBusinessDate: null }, '2026-11-25')).toBe('open')
    expect(columnOf({ status: 'resolved', resolvedBusinessDate: '2026-11-25' }, '2026-11-25')).toBe(
      'resolved',
    )
    expect(
      columnOf({ status: 'resolved', resolvedBusinessDate: '2026-11-24' }, '2026-11-25'),
    ).toBeNull()
    expect(columnOf({ status: 'closed', resolvedBusinessDate: null }, '2026-11-25')).toBeNull()
  })

  it('sorts urgent first, then the oldest', () => {
    const list = [
      { number: 'WO-0003', priority: 'normal' as const, reportedAt: '2026-11-25T08:00:00Z' },
      { number: 'WO-0002', priority: 'urgent' as const, reportedAt: '2026-11-25T10:00:00Z' },
      { number: 'WO-0001', priority: 'normal' as const, reportedAt: '2026-11-25T07:00:00Z' },
    ]
    expect(list.sort(compareWorkOrders).map((w) => w.number)).toEqual([
      'WO-0002',
      'WO-0001',
      'WO-0003',
    ])
  })

  it('takes the out-of-order reason from the category', () => {
    expect(oooReasonOf('ac')).toEqual({ reason: 'ac' })
    expect(oooReasonOf('plumbing')).toEqual({ reason: 'plumbing' })
    expect(oooReasonOf('door_lock')).toEqual({ reason: 'other', reasonText: 'Door & lock' })
  })

  it('says how long it has been open, and what it is', () => {
    const now = new Date('2026-11-25T12:00:00Z')
    expect(workOrderAge('2026-11-25T11:15:00Z', now)).toBe('45 min')
    expect(workOrderAge('2026-11-25T10:50:00Z', now)).toBe('1 h 10 min')
    expect(workOrderAge('2026-11-25T10:00:00Z', now)).toBe('2 h')
    expect(workOrderAge('2026-11-22T12:00:00Z', now)).toBe('3 days')
    expect(workOrderHeadline({ roomNumber: '503', location: null, title: 'AC not cooling' })).toBe(
      '503 · AC not cooling',
    )
    expect(
      workOrderHeadline({ roomNumber: null, location: 'Lobby lift', title: 'Door sensor' }),
    ).toBe('Lobby lift · Door sensor')
    expect(faultWords({ number: 'WO-0013', title: 'AC not cooling', more: 1 })).toBe(
      'WO-0013 AC not cooling and 1 more',
    )
  })
})
