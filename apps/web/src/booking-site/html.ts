// What every page of the booking site is made from. Plain strings rather than React, like the menu
// on guests' phones: a guest on a weak 3G phone downloads a few KB instead of the app's framework.
// Every value from the server is escaped.
import type { SiteBooking, SiteHotel } from '@vento/shared'

export const esc = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  )

const MONTHS =
  'January February March April May June July August September October November December'.split(' ')
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

// A calendar date's parts (no time zone involved).
function parts(date: string) {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number)
  return { y, m, d, week: new Date(Date.UTC(y, m - 1, d)).getUTCDay() }
}
export const weekday = (date: string) => parts(date).week
export const monthWords = (month: string) => {
  const { y, m } = parts(`${month}-01`)
  return `${MONTHS[m - 1]} ${y}`
}
const short = (m: number) => (MONTHS[m - 1] ?? '').slice(0, 3)

// "Wed 2 Dec".
export function dayWords(date: string): string {
  const { m, d, week } = parts(date)
  return `${DAYS[week]} ${d} ${short(m)}`
}

// "15–18 Dec 2026", "30 Dec – 2 Jan 2027".
export function rangeWords(arrival: string, departure: string): string {
  const a = parts(arrival)
  const b = parts(departure)
  const end = `${b.d} ${short(b.m)} ${b.y}`
  return a.m === b.m && a.y === b.y ? `${a.d}–${end}` : `${a.d} ${short(a.m)} – ${end}`
}

export function addDays(date: string, days: number): string {
  const { y, m, d } = parts(date)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

export function addMonths(month: string, by: number): string {
  const { y, m } = parts(`${month}-01`)
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7)
}

export function nightsOf(arrival: string, departure: string): number {
  return Math.round((Date.parse(departure) - Date.parse(arrival)) / 86_400_000)
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// Guests are counted per room: every room booked takes the same party.
export function partyWords(p: { adults: number; children: number; rooms: number }): string {
  const each = [
    plural(p.adults, 'adult'),
    p.children ? plural(p.children, 'child', 'children') : '',
  ]
    .filter(Boolean)
    .join(', ')
  return p.rooms > 1 ? `${p.rooms} rooms · ${each} in each` : each
}

export const tel = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`
export const whatsapp = (phone: string) => `https://wa.me/${phone.replace(/\D/g, '')}`
// Only the hotel's own wa.me link, built by the server, ever becomes a link here.
export const waLink = (url: string | null | undefined) =>
  url?.startsWith('https://wa.me/') ? url : null

const chevron = (path: string) =>
  `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="${path}"/></svg>`
export const LEFT = chevron('M12 4l-6 6 6 6')
export const RIGHT = chevron('M8 4l6 6-6 6')

// The slim bar over every page after the first.
export const bar = (name: string, back: string) =>
  `<header class="bar"><div>${back}<span class="brand">${esc(name)}</span></div></header>`

export const cover = (photo: string | null) =>
  photo
    ? `<img src="${esc(photo)}" alt="" fetchpriority="high" class="drift">`
    : '<div class="nophoto"></div>'

// "Message the hotel" on WhatsApp, or its phone.
export function contactButton(hotel: Pick<SiteBooking['hotel'], 'phone' | 'whatsapp'>): string {
  if (hotel.whatsapp) {
    return `<a class="quiet" href="${whatsapp(hotel.whatsapp)}" target="_blank" rel="noopener">Message the hotel</a>`
  }
  return hotel.phone ? `<a class="quiet" href="${tel(hotel.phone)}">Call the hotel</a>` : ''
}

const lone = (inner: string) => `<section class="lone">${inner}</section>`

export const renderOff = (message: string) =>
  lone(`<h1>${esc(message)}</h1><p>The link may be old. Contact the hotel to book.</p>`)

// The site is on, but the hotel can't price a night yet: how to book with it instead.
export function renderNotOpen(hotel: SiteHotel): string {
  const call = hotel.phone
    ? `<p><a href="${tel(hotel.phone)}">Call ${esc(hotel.phone)}</a></p>`
    : ''
  const message = hotel.whatsapp ? contactButton(hotel) : ''
  const how = call || message ? 'Contact the hotel to book.' : 'Check back soon.'
  return lone(
    `<p>${esc(hotel.name)}</p><h1>Online booking isn't open yet</h1><p>${how}</p>${call}${message}`,
  )
}

export const renderFailed = () =>
  lone(
    `<h1>Couldn't load</h1><p>Check your connection and try again.</p><button type="button" data-retry class="quiet">Try again</button>`,
  )

// Back from Paystack: checking before saying anything.
export const renderChecking = () =>
  lone('<h1>Checking your payment…</h1><p>This takes a few seconds.</p>')
