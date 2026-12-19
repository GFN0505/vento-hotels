import { describe, expect, it } from 'vitest'
import { instantAt } from './dates.ts'
import {
  attendanceDay,
  attendanceWords,
  pairPunches,
  saveRosterSettingsSchema,
  shiftInstants,
  shiftShort,
  weekDates,
  weekStartOf,
  workDateOf,
} from './rosters.ts'

const TZ = 'Africa/Lagos'
const at = (date: string, time: string) => instantAt(date, time, TZ)

describe('rosters', () => {
  it('runs weeks Monday to Sunday', () => {
    expect(weekStartOf('2026-11-25')).toBe('2026-11-23')
    expect(weekStartOf('2026-11-29')).toBe('2026-11-23')
    expect(weekStartOf('2026-11-23')).toBe('2026-11-23')
    expect(weekDates('2026-11-23').at(-1)).toBe('2026-11-29')
  })

  it('ends a night shift the next morning', () => {
    const night = shiftInstants('2026-11-25', { start: '23:00', end: '07:00' }, TZ)
    expect(night.end.getTime() - night.start.getTime()).toBe(8 * 3_600_000)
    expect(shiftShort({ start: '07:00', end: '15:00' })).toBe('07–15')
    expect(shiftShort({ start: '07:30', end: '15:00' })).toBe('07:30–15')
  })

  it('refuses a grace over two hours and equal start and end', () => {
    const shifts = {
      morning: { start: '07:00', end: '15:00' },
      afternoon: { start: '15:00', end: '15:00' },
      night: { start: '23:00', end: '07:00' },
    }
    const parsed = saveRosterSettingsSchema.safeParse({
      propertyId: '0193c2f4-8f1e-7c3a-9b2d-4f5e6a7b8c9d',
      shifts,
      graceMinutes: 121,
    })
    expect(parsed.success).toBe(false)
    expect(parsed.error?.issues.map((i) => i.path.join('.'))).toEqual([
      'shifts.afternoon.end',
      'graceMinutes',
    ])
  })
})

describe('attendance', () => {
  const morning = shiftInstants('2026-11-25', { start: '07:00', end: '15:00' }, TZ)
  const day = (
    clockIn: Date | null,
    now = at('2026-11-25', '18:00'),
    clockOut: Date | null = null,
  ) => attendanceDay({ rostered: morning, clockIn, clockOut, graceMinutes: 15, now })

  it('is on time within the grace and late after it', () => {
    expect(day(at('2026-11-25', '06:54')).status).toBe('on_time')
    expect(day(at('2026-11-25', '07:15')).status).toBe('on_time')
    const late = day(at('2026-11-25', '07:22'))
    expect(late).toMatchObject({ status: 'late', lateMinutes: 22 })
    expect(attendanceWords(late)).toBe('22 min late')
  })

  it('is not in yet until the grace passes, then absent', () => {
    expect(day(null, at('2026-11-25', '07:10')).status).toBe('due')
    expect(day(null, at('2026-11-25', '07:16')).status).toBe('absent')
  })

  it('is on duty while clocked in, for at most 16 hours', () => {
    expect(day(at('2026-11-25', '06:54'), at('2026-11-25', '12:00')).onDuty).toBe(true)
    expect(day(at('2026-11-25', '06:54'), at('2026-11-26', '00:00')).onDuty).toBe(false)
    expect(
      day(at('2026-11-25', '06:54'), at('2026-11-25', '12:00'), at('2026-11-25', '11:00')).onDuty,
    ).toBe(false)
  })

  it('reads a clock-in without a shift as not rostered', () => {
    expect(
      attendanceDay({
        rostered: null,
        clockIn: at('2026-11-25', '09:00'),
        clockOut: null,
        graceMinutes: 15,
        now: at('2026-11-25', '10:00'),
      }).status,
    ).toBe('not_rostered')
  })

  it("puts a late arrival after midnight on the night shift's day", () => {
    const night = shiftInstants('2026-11-25', { start: '23:00', end: '07:00' }, TZ)
    expect(workDateOf(at('2026-11-26', '00:20'), TZ, night)).toBe('2026-11-25')
    expect(workDateOf(at('2026-11-26', '06:50'), TZ, morning)).toBe('2026-11-26')
    expect(workDateOf(at('2026-11-25', '22:50'), TZ, null)).toBe('2026-11-25')
  })

  it('pairs clock-ins and outs in time order', () => {
    const pairs = pairPunches([
      { kind: 'out', at: at('2026-11-25', '15:03') },
      { kind: 'in', at: at('2026-11-25', '06:54') },
      { kind: 'in', at: at('2026-11-25', '06:55') },
      { kind: 'out', at: at('2026-11-25', '16:00') },
    ])
    expect(pairs).toEqual([
      { in: at('2026-11-25', '06:54'), out: at('2026-11-25', '15:03') },
      { in: null, out: at('2026-11-25', '16:00') },
    ])
  })
})
