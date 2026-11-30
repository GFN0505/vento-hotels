// Brick 13c (spec: stage-1-late-check-out.md): a checked-in stay is past check-out once the hotel's
// own clock, in its time zone, is later than its check-out time on the stay's departure date. The
// business date, not the calendar, says which day "today" is: after midnight, until night audit
// closes the day, everyone due out on it is overdue; an early audit (business date ahead of the
// calendar) makes nobody overdue early.
import { calendarDateIn } from '@vento/shared'
import { clockIn } from '../finance/context.ts'

export type CheckOutClock = {
  businessDate: string
  timeZone: string
  // "12:00"
  checkOutTime: string
}

export function pastCheckOut(departure: string, hotel: CheckOutClock, now: Date): boolean {
  if (departure > hotel.businessDate) return false
  if (departure < hotel.businessDate) return true
  const today = calendarDateIn(hotel.timeZone, now)
  if (today !== hotel.businessDate) return today > hotel.businessDate
  return clockIn(hotel.timeZone, now) > hotel.checkOutTime.slice(0, 5)
}
