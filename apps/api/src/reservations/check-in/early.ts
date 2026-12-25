// "Early check-in · before 14:00": only before the hotel's check-in time on the arrival date itself,
// on the hotel's clock (retest R-3: at 00:26 on 25 Dec a booking arriving 23 Dec was called early,
// because only the time of day was compared).
export function isEarlyCheckIn(
  at: Date,
  timeZone: string,
  arrival: string,
  checkInTime: string,
): boolean {
  const parts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).formatToParts(at)
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? ''
  const today = `${part('year')}-${part('month')}-${part('day')}`
  return today === arrival && `${part('hour')}:${part('minute')}` < checkInTime
}
