// How guest profiles read on screen. Pure, so it's unit-tested.
import type { GuestListRow } from '@vento/shared'
import { stayRange } from '../reservations/format'

export const fullName = (g: { title: string | null; firstName: string; lastName: string }) =>
  [g.title, g.firstName, g.lastName].filter(Boolean).join(' ')

// "Kora Victoria Island · 25–27 Nov 2026", or "No stays yet".
export function lastStayLine(row: Pick<GuestListRow, 'lastStay'>): string {
  if (!row.lastStay) return 'No stays yet'
  return `${row.lastStay.hotelName} · ${stayRange(row.lastStay.arrival, row.lastStay.departure)}`
}

export const staysLabel = (n: number) => (n === 1 ? '1 stay' : `${n} stays`)

// The contact line in a list: "+234 803 ••• 4567 · s•••@example.com".
export const contactLine = (row: { maskedPhone: string | null; maskedEmail: string | null }) =>
  [row.maskedPhone, row.maskedEmail].filter(Boolean).join(' · ') || 'No contact'

// "2 possible duplicates", "100+ possible duplicates".
export function duplicatesLabel(count: number, more: boolean): string {
  if (more) return `${count}+ possible duplicates`
  return count === 1 ? '1 possible duplicate' : `${count} possible duplicates`
}
