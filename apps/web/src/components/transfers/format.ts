// Words for Transfers to confirm (decision 0053). Pure, so they're tested without a browser.
import { clockAt, type HeldTransfer, type TransferCount } from '@vento/shared'
import { naira } from '../folio/format'

// Under this, a hold shows amber with the minutes left: the desk has little time to check.
export const SOON_MS = 30 * 60_000
// The list and the Front desk count re-read this often while the page is open.
export const TRANSFERS_REFRESH_MS = 30_000

const dayIn = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone }).format(at)

// "Held until 16:30", or "Held until 16:30, 3 Dec" when that isn't today at the hotel.
export function heldUntilWords(holdUntil: string, timeZone: string, now = Date.now()): string {
  const at = new Date(holdUntil)
  const day = dayIn(at, timeZone)
  const clock = clockAt(at, timeZone)
  return `Held until ${clock}${day === dayIn(new Date(now), timeZone) ? '' : `, ${day}`}`
}

// Minutes left when under SOON_MS (never colour alone: the amber line says how long), else null.
export function minutesLeft(holdUntil: string, now = Date.now()): number | null {
  const left = Date.parse(holdUntil) - now
  if (left >= SOON_MS) return null
  return Math.max(0, Math.ceil(left / 60_000))
}

export const kindWords = (kind: HeldTransfer['kind']) => (kind === 'full' ? 'Full stay' : 'Deposit')

export const saidPaidWords = (saidPaidAt: string, timeZone: string) =>
  `Guest said they paid at ${clockAt(saidPaidAt, timeZone)}`

// The Front desk header's link: "Transfers to confirm 3 · 1 says paid", or null with none waiting.
export function countWords(count: TransferCount | undefined): string | null {
  if (!count || count.awaiting === 0) return null
  const said =
    count.saidPaid > 0 ? ` · ${count.saidPaid} ${count.saidPaid === 1 ? 'says' : 'say'} paid` : ''
  return `${count.awaiting}${said}`
}

export const confirmTitle = (row: Pick<HeldTransfer, 'amount' | 'guestName'>) =>
  `Confirm ${naira(row.amount)} from ${row.guestName}`

export const seenWords = (row: Pick<HeldTransfer, 'amount' | 'account' | 'number'>) =>
  `I've seen ${naira(row.amount)} in ${row.account} with ${row.number} as the description`

export const confirmedToast = (number: string) =>
  `Payment recorded. ${number} is confirmed and the guest's confirmation is on its way.`
