// Lost and found on screen (spec: docs/specs/stage-2-lost-and-found.md), kept apart from the screens
// so it's tested without a browser.
import { calendarDateIn, clockAt, formatRateDate, lostItemWhere } from '@vento/shared'

// "403 · 25 Nov 13:52" in the hotel's time zone.
export function foundWords(
  item: { roomNumber: string | null; place: string | null; foundAt: string },
  timeZone: string,
): string {
  const date = formatRateDate(calendarDateIn(timeZone, new Date(item.foundAt)), false)
  return `${lostItemWhere(item)} · ${date} ${clockAt(item.foundAt, timeZone)}`
}
