// What the guest's pages are told when something can't be done: a status and plain words, never
// an internal detail. The HTTP layer (http.ts) turns these into JSON answers.
import { SITE_OFF } from '@vento/shared'

export class SiteProblem extends Error {
  readonly status: 400 | 404 | 409 | 429 | 503
  readonly code: string
  // Sent to the page beside the message: only what this guest may see.
  readonly extra: Record<string, unknown>

  constructor(
    status: 400 | 404 | 409 | 429 | 503,
    code: string,
    message: string,
    extra: Record<string, unknown> = {},
  ) {
    super(message)
    this.status = status
    this.code = code
    this.extra = extra
  }
}

export const siteOff = () => new SiteProblem(404, 'SITE_OFF', SITE_OFF)
// Switched on, but the hotel's taxes aren't set up, so nothing can be priced.
export const siteNotOpen = () =>
  new SiteProblem(409, 'SITE_NOT_OPEN', "Online booking isn't open yet. Contact the hotel to book.")
export const bookingNotFound = () =>
  new SiteProblem(404, 'BOOKING_NOT_FOUND', "We couldn't find that booking. Check the link.")
export const badDates = (message: string) => new SiteProblem(400, 'DATES', message)
export const rateGone = () =>
  new SiteProblem(409, 'RATE_GONE', "That rate isn't available any more. Pick another.")
export const payOff = () =>
  new SiteProblem(
    409,
    'PAY_OFF',
    "Paying online isn't available right now. Call the hotel to book.",
  )
// Decision 0056: Reserve free isn't offered for these dates (a busy period, or the hotel's choice).
export const guaranteeNeeded = () =>
  new SiteProblem(
    409,
    'GUARANTEE_NEEDED',
    'The hotel asks for a payment to hold a room on these dates. Choose Guarantee my room.',
  )
