// The booking site drawn as HTML (Stage 4 brick 1, spec: docs/specs/stage-4-booking-site.md).
// Plain strings rather than React, like the menu on guests' phones: a guest on a weak 3G phone
// downloads a few KB instead of the app's framework. Every value from the server is escaped. Pure,
// so it's tested without a browser.
import type { SiteBooking, SiteHotel, SitePlan, SiteRooms, SiteRoomType } from '@vento/shared'

export const esc = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  )

// The search a guest made, kept in the address so Back and a shared link work.
export type Search = { arrival: string; departure: string; adults: number; children: number }
export type Picked = { roomType: SiteRoomType; plan: SitePlan }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

// "Wed 2 Dec", from a calendar date (no time zone involved).
export function dayWords(date: string, withYear = false): string {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number)
  const at = new Date(Date.UTC(y, m - 1, d))
  return `${DAYS[at.getUTCDay()]} ${d} ${MONTHS[m - 1]}${withYear ? ` ${y}` : ''}`
}

export function addDays(date: string, days: number): string {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

export function nightsOf(search: Pick<Search, 'arrival' | 'departure'>): number {
  const ms = Date.parse(`${search.departure}T00:00:00Z`) - Date.parse(`${search.arrival}T00:00:00Z`)
  return Math.round(ms / 86_400_000)
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export const partyWords = (s: Pick<Search, 'adults' | 'children'>) =>
  [plural(s.adults, 'adult'), s.children ? plural(s.children, 'child', 'children') : '']
    .filter(Boolean)
    .join(', ')

const BUTTON =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-pri px-5 font-semibold text-white hover:bg-pri-hover disabled:opacity-60'
const QUIET_BUTTON =
  'inline-flex min-h-11 items-center justify-center rounded-full border border-border-strong bg-surface px-5 font-medium hover:bg-surface-2'
const FIELD =
  'min-h-11 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-[16px] placeholder:text-text-3'
const LABEL = 'text-[14px] font-medium text-text-2'
const CARD = 'rounded-lg border border-border bg-surface shadow-card'

function tel(phone: string) {
  return `tel:${phone.replace(/[^\d+]/g, '')}`
}
function whatsapp(phone: string) {
  return `https://wa.me/${phone.replace(/\D/g, '')}`
}

// The hotel's name over its cover photo, or over a deep gradient when it has none.
export function renderHero(hotel: SiteHotel, compact = false): string {
  const photo = hotel.coverPhoto
    ? `<img src="${esc(hotel.coverPhoto)}" alt="" class="absolute inset-0 size-full object-cover" />`
    : ''
  return `<header class="relative overflow-hidden bg-[linear-gradient(135deg,var(--pri),#0b2f35)] text-white ${compact ? 'h-28' : 'h-56 sm:h-64'}">
${photo}<div aria-hidden="true" class="absolute inset-0 bg-[linear-gradient(to_top,rgba(0,0,0,.72),rgba(0,0,0,.08)_70%)]"></div>
<div class="relative flex h-full flex-col justify-end gap-1 px-5 pb-5">
<p class="text-[12px] font-semibold tracking-[0.18em] uppercase opacity-90">Book direct</p>
<p class="serif text-[30px] leading-9 font-medium break-words ${compact ? 'text-[24px] leading-8' : ''}">${esc(hotel.name)}</p>
${hotel.address && !compact ? `<p class="text-[14px] opacity-90">${esc(hotel.address)}</p>` : ''}
</div></header>`
}

function numberOptions(from: number, to: number, picked: number) {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i)
    .map((n) => `<option value="${n}"${n === picked ? ' selected' : ''}>${n}</option>`)
    .join('')
}

// Step 1: dates and guests (BookingDesktop).
export function renderSearch(hotel: SiteHotel, search: Search, error = ''): string {
  return `${renderHero(hotel)}
<section aria-labelledby="dates-h" class="relative z-10 mx-4 -mt-6 ${CARD} p-4 sm:p-5">
<h1 id="dates-h" class="serif text-[22px] leading-7 font-medium">Find a room</h1>
<p class="mt-1 text-[14px] text-text-2">Prices include VAT and taxes. Pay at the hotel.</p>
<form data-search novalidate class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
<label class="flex flex-col gap-1"><span class="${LABEL}">Check-in</span>
<input class="${FIELD} num" type="date" name="arrival" required value="${esc(search.arrival)}" min="${esc(hotel.firstArrival)}" max="${esc(hotel.lastArrival)}" /></label>
<label class="flex flex-col gap-1"><span class="${LABEL}">Check-out</span>
<input class="${FIELD} num" type="date" name="departure" required value="${esc(search.departure)}" min="${esc(addDays(hotel.firstArrival, 1))}" /></label>
<label class="flex flex-col gap-1"><span class="${LABEL}">Adults per room</span>
<select class="${FIELD}" name="adults">${numberOptions(1, 6, search.adults)}</select></label>
<label class="flex flex-col gap-1"><span class="${LABEL}">Children per room</span>
<select class="${FIELD}" name="children">${numberOptions(0, 4, search.children)}</select></label>
<p id="search-error" role="alert" class="col-span-full text-[14px] font-medium text-ro empty:hidden">${esc(error)}</p>
<button type="submit" class="${BUTTON} col-span-full">See rooms</button>
</form>
</section>
${renderHotelFacts(hotel)}`
}

function renderHotelFacts(hotel: SiteHotel): string {
  const contact = [
    hotel.phone
      ? `<a class="font-medium text-pri-ink underline-offset-2 hover:underline" href="${tel(hotel.phone)}">${esc(hotel.phone)}</a>`
      : '',
    hotel.whatsapp
      ? `<a class="font-medium text-pri-ink underline-offset-2 hover:underline" href="${whatsapp(hotel.whatsapp)}" rel="noopener" target="_blank">WhatsApp</a>`
      : '',
  ]
    .filter(Boolean)
    .join('<span aria-hidden="true"> · </span>')
  return `<section aria-label="About your stay" class="mx-4 mt-6 grid gap-3 text-[14px] text-text-2 sm:grid-cols-3">
<p><span class="block font-semibold text-text">Check-in</span>From ${esc(hotel.checkInTime)} · check-out by ${esc(hotel.checkOutTime)}</p>
${hotel.cancellationText ? `<p><span class="block font-semibold text-text">Cancellation</span>${esc(hotel.cancellationText)}</p>` : ''}
${contact ? `<p><span class="block font-semibold text-text">Questions?</span>${contact}</p>` : ''}
</section>`
}

function stayLine(search: Search, nights: number) {
  return `${dayWords(search.arrival)} → ${dayWords(search.departure)} · ${plural(nights, 'night')} · ${partyWords(search)}`
}

function planRow(type: SiteRoomType, plan: SitePlan, nights: number): string {
  const details = [plan.meals, plan.cancellation].filter(Boolean).map((t) => esc(t ?? ''))
  const action = plan.blocked
    ? `<p class="text-[14px] font-medium text-am">${esc(plan.blocked)}</p>`
    : type.unavailable
      ? ''
      : `<button type="button" class="${BUTTON}" data-book="${esc(type.roomTypeId)}" data-plan="${esc(plan.ratePlanId)}" aria-label="Book ${esc(type.name)}, ${esc(plan.name)}">Book</button>`
  return `<li class="flex flex-wrap items-center gap-3 py-3">
<div class="flex min-w-0 grow basis-52 flex-col">
<span class="font-semibold">${esc(plan.name)}</span>
<span class="text-[14px] text-text-2">${details.join(' · ')}</span>
</div>
<div class="flex flex-col items-end text-right">
<span class="num text-[18px] font-semibold">${esc(plan.totalText)}</span>
<span class="text-[12px] text-text-2">for ${plural(nights, 'night')} · includes VAT and taxes</span>
</div>
${action}
</li>`
}

function roomCard(type: SiteRoomType, nights: number): string {
  const photo = type.photo
    ? `<img src="${esc(type.photo)}" alt="${esc(type.name)}" loading="lazy" class="aspect-[16/9] w-full object-cover" />`
    : `<div aria-hidden="true" class="aspect-[16/9] w-full bg-[linear-gradient(135deg,var(--pri-soft),var(--surface-3))]"></div>`
  const badge =
    type.unavailable === 'sold_out'
      ? `<span class="rounded-full bg-ro-bg px-2.5 py-0.5 text-[13px] font-semibold text-ro">Sold out for these dates</span>`
      : type.unavailable === 'too_many_guests'
        ? `<span class="rounded-full bg-sl-bg px-2.5 py-0.5 text-[13px] font-semibold text-sl">Too many guests for this room</span>`
        : type.left <= 3
          ? `<span class="rounded-full bg-am-bg px-2.5 py-0.5 text-[13px] font-semibold text-am">Only ${type.left} left</span>`
          : ''
  return `<li class="${CARD} overflow-hidden">
${photo}
<div class="flex flex-col gap-1 px-4 pt-4">
<div class="flex flex-wrap items-center gap-2"><h2 class="serif text-[22px] leading-7 font-medium">${esc(type.name)}</h2>${badge}</div>
${type.description ? `<p class="text-text-2">${esc(type.description)}</p>` : ''}
<p class="text-[14px] text-text-3">${esc(type.sleeps)}</p>
</div>
${type.unavailable === 'sold_out' ? '' : `<ul class="mx-4 mb-1 divide-y divide-border border-t border-border mt-3">${type.plans.map((plan) => planRow(type, plan, nights)).join('')}</ul>`}
</li>`
}

// Step 2: the rooms for the dates (BookingRooms).
export function renderRooms(
  hotel: SiteHotel,
  rooms: SiteRooms,
  search: Search,
  notice = '',
): string {
  const open = rooms.roomTypes.filter((type) => !type.unavailable)
  const header = `${renderHero(hotel, true)}
<div class="flex flex-wrap items-center gap-3 border-b border-border bg-surface px-4 py-3">
<p class="grow text-[15px]"><span class="font-semibold">${esc(stayLine(search, rooms.nights))}</span></p>
<button type="button" data-change class="${QUIET_BUTTON}">Change dates</button>
</div>`
  const alert = notice
    ? `<p role="alert" class="mx-4 mt-4 rounded-md bg-am-bg px-4 py-3 font-medium text-am">${esc(notice)}</p>`
    : ''
  if (open.length === 0) {
    const call = hotel.phone
      ? ` or call us on <a class="font-medium text-pri-ink underline" href="${tel(hotel.phone)}">${esc(hotel.phone)}</a>`
      : ''
    return `${header}${alert}<section class="mx-4 mt-6 ${CARD} px-5 py-8 text-center">
<h1 class="serif text-[24px] leading-8 font-medium">No rooms left for these dates</h1>
<p class="mt-2 text-text-2">Try other dates${call}.</p>
<button type="button" data-change class="${BUTTON} mt-4">Change dates</button>
</section>`
  }
  return `${header}${alert}
<h1 class="mx-4 mt-5 serif text-[24px] leading-8 font-medium">Choose your room</h1>
<p class="mx-4 text-[14px] text-text-2">Totals for your whole stay, per room, with VAT and taxes. Pay at the hotel.</p>
<ul class="mx-4 mt-4 flex flex-col gap-4">${rooms.roomTypes.map((type) => roomCard(type, rooms.nights)).join('')}</ul>`
}

// Step 3: the guest's details and the summary (BookingCheckout).
export function renderCheckout(
  hotel: SiteHotel,
  picked: Picked,
  search: Search,
  rooms: number,
  error = '',
): string {
  const nights = nightsOf(search)
  const total = picked.plan.byRooms.find((r) => r.rooms === rooms) ?? picked.plan.byRooms[0]
  const roomOptions = picked.plan.byRooms
    .map(
      (r) =>
        `<option value="${r.rooms}"${r.rooms === rooms ? ' selected' : ''}>${plural(r.rooms, 'room')}</option>`,
    )
    .join('')
  return `${renderHero(hotel, true)}
<div class="mx-4 mt-4 flex items-center gap-2">
<button type="button" data-back class="${QUIET_BUTTON}">Back to rooms</button>
</div>
<h1 class="mx-4 mt-4 serif text-[24px] leading-8 font-medium">Your details</h1>
<div class="mx-4 mt-4 grid gap-4 sm:grid-cols-[1fr_280px] sm:items-start">
<form data-confirm novalidate class="${CARD} flex flex-col gap-3 p-4 sm:order-1">
<div class="grid grid-cols-2 gap-3">
<label class="flex flex-col gap-1"><span class="${LABEL}">First name</span><input class="${FIELD}" name="firstName" autocomplete="given-name" required maxlength="60" /></label>
<label class="flex flex-col gap-1"><span class="${LABEL}">Last name</span><input class="${FIELD}" name="lastName" autocomplete="family-name" required maxlength="60" /></label>
</div>
<label class="flex flex-col gap-1"><span class="${LABEL}">Phone · WhatsApp</span><input class="${FIELD} num" name="phone" type="tel" autocomplete="tel" required value="+234 " /></label>
<label class="flex flex-col gap-1"><span class="${LABEL}">Email <span class="font-normal text-text-3">(optional, recommended)</span></span><input class="${FIELD}" name="email" type="email" autocomplete="email" /></label>
<label class="flex flex-col gap-1"><span class="${LABEL}">Arrival time <span class="font-normal text-text-3">(optional)</span></span><input class="${FIELD} num" name="arrivalTime" type="time" /></label>
<label class="flex flex-col gap-1"><span class="${LABEL}">A note to the hotel <span class="font-normal text-text-3">(optional)</span></span><textarea class="${FIELD}" name="note" rows="3" maxlength="300" placeholder="High floor, extra pillows…"></textarea></label>
<div aria-hidden="true" class="absolute -left-[9999px] size-px overflow-hidden"><label>Website<input name="website" tabindex="-1" autocomplete="off" /></label></div>
<details class="text-[14px] text-text-2"><summary class="cursor-pointer">We use your details only for this booking. <span class="font-medium text-pri-ink underline">See how we handle your data.</span></summary>
<p class="mt-2">The hotel uses your name, phone and email only to hold and manage this booking and to contact you about it, under the Nigeria Data Protection Act 2023. They are kept with your booking, never sold or shared for marketing, and you can ask the hotel to see or correct them.</p></details>
<p id="confirm-error" role="alert" class="text-[14px] font-medium text-ro empty:hidden">${esc(error)}</p>
<button type="submit" class="${BUTTON}">Confirm booking · Pay at the hotel</button>
</form>
<aside aria-label="Your stay" class="${CARD} flex flex-col gap-2 p-4 sm:order-2">
<p class="font-semibold">${esc(picked.roomType.name)} · ${esc(picked.plan.name)}</p>
<p class="text-[14px] text-text-2">${esc(stayLine(search, nights))}</p>
<label class="flex flex-col gap-1"><span class="${LABEL}">Rooms</span><select class="${FIELD}" name="rooms" data-rooms>${roomOptions}</select></label>
<p class="text-[14px] text-text-2">${esc(picked.plan.cancellation)}</p>
<p class="flex items-baseline justify-between border-t border-border pt-2"><span class="font-semibold">Total</span><span class="num text-[20px] font-semibold" data-total>${esc(total?.totalText ?? picked.plan.totalText)}</span></p>
<p class="text-[12px] text-text-2">Includes VAT and taxes. Pay at the hotel on arrival.</p>
</aside>
</div>`
}

function bookingRows(booking: SiteBooking): string {
  const row = (label: string, value: string) =>
    `<div class="flex justify-between gap-4 py-2"><dt class="text-text-2">${label}</dt><dd class="text-right font-medium">${value}</dd></div>`
  return `<dl class="divide-y divide-border">
${row('Booking', `<span class="num">${esc(booking.number)}</span>`)}
${row('Stay', `${esc(dayWords(booking.arrival))} → ${esc(dayWords(booking.departure, true))} · ${plural(booking.nights, 'night')}`)}
${row('Room', `${booking.rooms > 1 ? `${booking.rooms} × ` : ''}${esc(booking.roomTypeName)} · ${esc(booking.planName)}`)}
${row('Guests', esc(partyWords(booking)))}
${row('Total incl. taxes', `<span class="num">${esc(booking.totalText)}</span>`)}
</dl>`
}

function hotelContact(booking: SiteBooking): string {
  const { hotel } = booking
  return `<div class="flex flex-col gap-1 text-[14px] text-text-2">
<p class="font-semibold text-text">${esc(hotel.name)}</p>
${hotel.address ? `<p>${esc(hotel.address)}</p>` : ''}
<p class="flex flex-wrap gap-x-3">${hotel.phone ? `<a class="font-medium text-pri-ink underline-offset-2 hover:underline" href="${tel(hotel.phone)}">${esc(hotel.phone)}</a>` : ''}${hotel.whatsapp ? `<a class="font-medium text-pri-ink underline-offset-2 hover:underline" href="${whatsapp(hotel.whatsapp)}" rel="noopener" target="_blank">WhatsApp the hotel</a>` : ''}</p>
</div>`
}

// Step 4: booked (BookingDone).
export function renderDone(booking: SiteBooking, manageHref: string): string {
  return `<section class="mx-4 mt-8 flex flex-col gap-4">
<div class="flex flex-col items-center gap-2 text-center">
<span aria-hidden="true" class="grid size-14 place-items-center rounded-full bg-em-bg text-[28px] text-em">✓</span>
<h1 class="serif text-[30px] leading-9 font-medium">You're booked, ${esc(booking.firstName)}</h1>
<p class="text-text-2">Pay at the hotel on arrival. Check-in from ${esc(booking.hotel.checkInTime)}.</p>
</div>
<div class="${CARD} p-4">${bookingRows(booking)}</div>
<p class="text-[14px] text-text-2">${esc(booking.cancellation)}. Keep the link below to see or cancel your booking.</p>
<a href="${esc(manageHref)}" class="${BUTTON}">Manage booking</a>
<div class="${CARD} p-4">${hotelContact(booking)}</div>
</section>`
}

// Manage booking, from the private link.
export function renderManage(booking: SiteBooking, confirming = false, error = ''): string {
  const cancelled = booking.status === 'cancelled'
  const title = cancelled ? 'Booking cancelled' : 'Your booking'
  const action = cancelled
    ? ''
    : booking.canCancel
      ? confirming
        ? `<div role="group" aria-labelledby="cancel-q" class="${CARD} flex flex-col gap-3 p-4">
<p id="cancel-q" class="font-semibold">Cancel this booking? Your room goes back on sale.</p>
<div class="flex flex-wrap gap-2"><button type="button" data-cancel-yes class="inline-flex min-h-11 items-center justify-center rounded-full border border-ro-dot bg-ro-bg px-5 font-semibold text-ro">Cancel booking</button><button type="button" data-cancel-no class="${QUIET_BUTTON}">Keep it</button></div>
</div>`
        : `<button type="button" data-cancel class="${QUIET_BUTTON}">Cancel booking</button>`
      : `<p class="rounded-md bg-surface-2 px-4 py-3 text-[14px]">Call the hotel to change or cancel${booking.hotel.phone ? ` on <a class="font-medium text-pri-ink underline" href="${tel(booking.hotel.phone)}">${esc(booking.hotel.phone)}</a>` : ''}.</p>`
  return `<section class="mx-4 mt-8 flex flex-col gap-4">
<p class="text-[12px] font-semibold tracking-[0.16em] text-text-2 uppercase">${esc(booking.hotel.name)}</p>
<h1 class="serif text-[30px] leading-9 font-medium">${title}</h1>
${cancelled ? '<p class="text-text-2">Nothing to pay. We hope to see you another time.</p>' : `<p class="text-text-2">Pay at the hotel on arrival. ${esc(booking.cancellation)}.</p>`}
<div class="${CARD} p-4">${bookingRows(booking)}</div>
<p id="manage-error" role="alert" class="text-[14px] font-medium text-ro empty:hidden">${esc(error)}</p>
${action}
<div class="${CARD} p-4">${hotelContact(booking)}</div>
</section>`
}

export function renderOff(message: string): string {
  return `<section class="flex grow flex-col items-center justify-center gap-2 px-6 py-16 text-center">
<h1 class="serif text-[28px] leading-9 font-medium">${esc(message)}</h1>
<p class="max-w-[34ch] text-text-2">The link may be old. Contact the hotel to book.</p>
</section>`
}

export function renderFailed(): string {
  return `<section class="flex grow flex-col items-center justify-center gap-2 px-6 py-16 text-center">
<h1 class="serif text-[28px] leading-9 font-medium">Couldn't load</h1>
<p class="max-w-[32ch] text-text-2">Couldn't load. Check your connection and try again.</p>
<button type="button" data-retry class="${QUIET_BUTTON} mt-3">Try again</button>
</section>`
}
