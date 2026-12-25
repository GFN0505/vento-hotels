// The booking site drawn as HTML (Stage 4 brick 1, spec: docs/specs/stage-4-booking-site.md).
// Plain strings rather than React, like the menu on guests' phones: a guest on a weak 3G phone
// downloads a few KB instead of the app's framework. Every value from the server is escaped. Pure,
// so it's tested without a browser.
import type {
  SiteBooking,
  SiteHotel,
  SitePay,
  SitePlan,
  SiteReserve,
  SiteRooms,
  SiteRoomType,
} from '@vento/shared'

import {
  type Choice,
  cancelQuestion,
  heldWords,
  payFor,
  planPayWords,
  refundWords,
  releasedAtCutOff,
  renderChoice,
  renderComing,
  renderRefund,
} from './reserve'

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

export const BUTTON =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-pri px-5 font-semibold text-white hover:bg-pri-hover disabled:opacity-60'
export const QUIET_BUTTON =
  'inline-flex min-h-11 items-center justify-center rounded-full border border-border-strong bg-surface px-5 font-medium hover:bg-surface-2'
const FIELD =
  'min-h-11 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-[16px] placeholder:text-text-3'
const LABEL = 'text-[14px] font-medium text-text-2'
export const CARD = 'rounded-lg border border-border bg-surface shadow-card'

export function tel(phone: string) {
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
<p class="mt-1 text-[14px] text-text-2">Prices include taxes and service charge.</p>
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

function planRow(type: SiteRoomType, plan: SitePlan, nights: number, reserve: SiteReserve): string {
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
<span class="text-[12px] text-text-2">for ${plural(nights, 'night')} · includes taxes and service charge</span>
<span class="text-[12px] font-medium text-text-2">${esc(planPayWords(reserve, plan) ?? payWhen(plan))}</span>
</div>
${action}
</li>`
}

// When the guest pays (Stage 4 brick 2), for one room.
function payWhen(plan: SitePlan): string {
  const pay = plan.byRooms[0]?.pay
  if (!pay) return 'Pay at the hotel'
  if (plan.nonRefundable) return 'Non-refundable · paid now'
  return pay.kind === 'full' ? 'Paid now' : `${pay.nowText} now · rest at the hotel`
}

// The checkout's payment lines and button, redrawn when the number of rooms changes.
export function payLines(pay: SitePay | null, nonRefundable: boolean): string {
  if (!pay)
    return '<p class="text-[12px] text-text-2">Includes taxes and service charge. Pay at the hotel on arrival.</p>'
  if (pay.rail === 'transfer') return transferLines(pay, nonRefundable)
  const now =
    pay.kind === 'deposit'
      ? `Pay ${pay.nowText} now (deposit) · ${pay.laterText} at the hotel`
      : nonRefundable
        ? `Non-refundable · paid now · ${pay.nowText}`
        : `Pay ${pay.nowText} now · the whole stay`
  const fee =
    Number(pay.fee) > 0
      ? `<p class="num text-[14px] text-text-2">Paystack fee ${esc(pay.feeText)}</p>`
      : ''
  return `<p class="num font-semibold">${esc(now)}</p>${fee}
<p class="text-[12px] text-text-2">Includes taxes and service charge. Card, bank transfer or USSD on Paystack's secure page. Unpaid bookings are released after 30 minutes.</p>`
}

// Decision 0055: no Paystack, so the guest transfers to the hotel's account; no fee.
function transferLines(pay: SitePay, nonRefundable: boolean): string {
  const now =
    pay.kind === 'deposit'
      ? `Pay ${pay.nowText} now by bank transfer (deposit) · ${pay.laterText} at the hotel`
      : `${nonRefundable ? 'Non-refundable · ' : ''}Pay ${pay.nowText} now by bank transfer (full payment)`
  const hold = pay.holdText
    ? `<p class="text-[14px] text-text-2">We hold your booking for ${esc(pay.holdText)} while you transfer.</p>`
    : ''
  return `<p class="num font-semibold">${esc(now)}</p>${hold}
<p class="text-[12px] text-text-2">Includes taxes and service charge. You'll see the hotel's account details next.</p>`
}

export const confirmLabel = (pay: SitePay | null) =>
  !pay
    ? 'Confirm booking · Pay at the hotel'
    : pay.rail === 'transfer'
      ? 'Confirm booking · Pay by transfer'
      : `Confirm and pay ${pay.chargeText}`

function roomCard(type: SiteRoomType, nights: number, reserve: SiteReserve): string {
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
${type.unavailable === 'sold_out' ? '' : `<ul class="mx-4 mb-1 divide-y divide-border border-t border-border mt-3">${type.plans.map((plan) => planRow(type, plan, nights, reserve)).join('')}</ul>`}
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
<p class="mx-4 text-[14px] text-text-2">Totals for your whole stay, per room, with taxes and service charge.</p>
<ul class="mx-4 mt-4 flex flex-col gap-4">${rooms.roomTypes.map((type) => roomCard(type, rooms.nights, rooms.reserve)).join('')}</ul>`
}

// Step 3: the guest's details and the summary (BookingCheckout).
export function renderCheckout(
  hotel: SiteHotel,
  picked: Picked,
  search: Search,
  rooms: number,
  error = '',
  reserve: { view: SiteReserve; choice: Choice } | null = null,
): string {
  const nights = nightsOf(search)
  const total = picked.plan.byRooms.find((r) => r.rooms === rooms) ?? picked.plan.byRooms[0]
  const pay = payFor(total?.pay ?? null, reserve?.choice ?? 'guarantee')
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
${reserve ? renderChoice(reserve.view, picked.plan, reserve.choice, total?.pay ?? null) : ''}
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
<p class="mt-2">The hotel uses your name, phone and email only to hold and manage this booking and to contact you about it, under the Nigeria Data Protection Act 2023. They are kept with your booking, never sold or shared for marketing, and you can ask the hotel to see or correct them. If you message the hotel on WhatsApp or Instagram, its booking assistant (an AI) may answer from the hotel’s own information; the hotel’s team can read the chat, and it is kept for 12 months or deleted when you ask.</p></details>
<p id="confirm-error" role="alert" class="text-[14px] font-medium text-ro empty:hidden">${esc(error)}</p>
<button type="submit" class="${BUTTON} num" data-submit>${esc(confirmLabel(pay))}</button>
</form>
<aside aria-label="Your stay" class="${CARD} flex flex-col gap-2 p-4 sm:order-2">
<p class="font-semibold">${esc(picked.roomType.name)} · ${esc(picked.plan.name)}</p>
<p class="text-[14px] text-text-2">${esc(stayLine(search, nights))}</p>
<label class="flex flex-col gap-1"><span class="${LABEL}">Rooms</span><select class="${FIELD}" name="rooms" data-rooms>${roomOptions}</select></label>
${reserve && !picked.plan.nonRefundable ? '' : `<p class="text-[14px] text-text-2">${esc(picked.plan.cancellation)}</p>`}
<p class="flex items-baseline justify-between border-t border-border pt-2"><span class="font-semibold">Total</span><span class="num text-[20px] font-semibold" data-total>${esc(total?.totalText ?? picked.plan.totalText)}</span></p>
<div data-pay class="flex flex-col gap-1">${payLines(pay, picked.plan.nonRefundable)}</div>
</aside>
</div>`
}

export function bookingRows(booking: SiteBooking): string {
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

export function hotelContact(booking: SiteBooking): string {
  const { hotel } = booking
  return `<div class="flex flex-col gap-1 text-[14px] text-text-2">
<p class="font-semibold text-text">${esc(hotel.name)}</p>
${hotel.address ? `<p>${esc(hotel.address)}</p>` : ''}
<p class="flex flex-wrap gap-x-3">${hotel.phone ? `<a class="font-medium text-pri-ink underline-offset-2 hover:underline" href="${tel(hotel.phone)}">${esc(hotel.phone)}</a>` : ''}${hotel.whatsapp ? `<a class="font-medium text-pri-ink underline-offset-2 hover:underline" href="${whatsapp(hotel.whatsapp)}" rel="noopener" target="_blank">WhatsApp the hotel</a>` : ''}</p>
</div>`
}

// Any money in "₦81,000.00" (the server writes every amount; nothing here does money maths).
const some = (text: string) => /[1-9]/.test(text)

// "Paid ₦81,000 · ₦189,000 due at the hotel.", or pay at the hotel.
function paidWords(booking: SiteBooking): string {
  const transfer = booking.transfer
  if (transfer?.status === 'confirmed') {
    return some(transfer.laterText)
      ? `Paid ${transfer.amountText} by transfer · ${transfer.laterText} due at the hotel.`
      : `Paid ${transfer.amountText} by transfer. Nothing more to pay for the room.`
  }
  const pay = booking.payment
  if (pay?.status !== 'paid') return 'Pay at the hotel on arrival.'
  return pay.kind === 'full' || !some(pay.laterText)
    ? `Paid ${pay.paidText}. Nothing more to pay for the room.`
    : `Paid ${pay.paidText} · ${pay.laterText} due at the hotel.`
}

// What the manage link does for this booking: never "cancel" when it can't be cancelled there.
export const linkWords = (booking: SiteBooking) =>
  booking.canCancel
    ? 'Keep the link below to see or cancel your booking.'
    : 'Keep the link below to see your booking. To change or cancel it, call the hotel.'

// Step 4: booked (BookingDone).
export function renderDone(booking: SiteBooking, manageHref: string): string {
  return `<section class="mx-4 mt-8 flex flex-col gap-4">
<div class="flex flex-col items-center gap-2 text-center">
<span aria-hidden="true" class="grid size-14 place-items-center rounded-full bg-em-bg text-[28px] text-em">✓</span>
<h1 class="serif text-[30px] leading-9 font-medium">You're booked, ${esc(booking.firstName)}</h1>
<p class="num text-text-2">${esc(paidWords(booking))} Check-in from ${esc(booking.hotel.checkInTime)}. ${esc(heldWords(booking))}</p>
</div>
<div class="${CARD} p-4">${bookingRows(booking)}</div>
<p class="text-[14px] text-text-2">${esc(booking.cancellation)}. ${linkWords(booking)}</p>
<a href="${esc(manageHref)}" class="${BUTTON}">Manage booking</a>
<div class="${CARD} p-4">${hotelContact(booking)}</div>
</section>`
}

// Manage booking, from the private link.
export function renderManage(booking: SiteBooking, confirming = false, error = ''): string {
  const noShow = booking.status === 'no_show'
  const cancelled = booking.status === 'cancelled' || noShow
  const pay = booking.payment
  const released = cancelled && pay?.status === 'released'
  const awaiting = !cancelled && pay?.status === 'awaiting'
  const late = releasedAtCutOff(booking)
  const bookAgain = late ? booking.freeHold?.bookAgain : released ? pay?.bookAgain : null
  const title = late
    ? 'Room released'
    : released
      ? 'Booking released'
      : cancelled
        ? noShow
          ? 'We missed you'
          : 'Booking cancelled'
        : booking.transfer?.status === 'confirmed'
          ? `You're booked, ${esc(booking.firstName)}`
          : 'Your booking'
  const action = cancelled
    ? renderRefund(booking)
    : awaiting
      ? renderAwaiting(booking)
      : `${renderComing(booking)}${cancelAction(booking, confirming)}`
  return `<section class="mx-4 mt-8 flex flex-col gap-4">
<p class="text-[12px] font-semibold tracking-[0.16em] text-text-2 uppercase">${esc(booking.hotel.name)}</p>
<h1 class="serif text-[30px] leading-9 font-medium">${title}</h1>
<p class="num text-text-2">${esc(manageWords(booking))}</p>
${bookAgain ? `<a href="${esc(bookAgain)}" class="${BUTTON}">Book again</a>` : ''}
<div class="${CARD} p-4">${bookingRows(booking)}</div>
<p id="manage-error" role="alert" class="text-[14px] font-medium text-ro empty:hidden">${esc(error)}</p>
${action}
<div class="${CARD} p-4">${hotelContact(booking)}</div>
</section>`
}

// Cancel (asking first), or call the hotel when the booking can't be cancelled online.
export function cancelAction(booking: SiteBooking, confirming: boolean): string {
  if (!booking.canCancel) {
    return `<p class="rounded-md bg-surface-2 px-4 py-3 text-[14px]">Call the hotel to change or cancel${booking.hotel.phone ? ` on <a class="font-medium text-pri-ink underline" href="${tel(booking.hotel.phone)}">${esc(booking.hotel.phone)}</a>` : ''}.</p>`
  }
  return confirming
    ? `<div role="group" aria-labelledby="cancel-q" class="${CARD} flex flex-col gap-3 p-4">
<p id="cancel-q" class="font-semibold">${esc(cancelQuestion(booking))}</p>
<div class="flex flex-wrap gap-2"><button type="button" data-cancel-yes class="inline-flex min-h-11 items-center justify-center rounded-full border border-ro-dot bg-ro-bg px-5 font-semibold text-ro">Cancel booking</button><button type="button" data-cancel-no class="${QUIET_BUTTON}">Keep it</button></div>
</div>`
    : `<button type="button" data-cancel class="${QUIET_BUTTON}">Cancel booking</button>`
}

function manageWords(booking: SiteBooking): string {
  const pay = booking.payment
  if (booking.status === 'no_show') {
    return `You didn't arrive, so this booking has ended. ${refundWords(booking)}`
  }
  if (booking.status === 'cancelled') {
    if (releasedAtCutOff(booking)) {
      return `We held your room until ${booking.freeHold?.untilText}, and it's now back on sale. Nothing to pay.`
    }
    if (pay?.status === 'released') {
      return !some(pay.paidText)
        ? "This booking was released because payment wasn't completed. Its rooms are back on sale."
        : `Your payment of ${pay.paidText} arrived after the booking was released. The hotel will contact you to refund or rebook.`
    }
    return refundWords(booking) || 'Nothing to pay. We hope to see you another time.'
  }
  if (pay?.status === 'awaiting')
    return `Pay ${pay.chargeText} by ${pay.holdUntilText} to keep this booking.`
  return `${paidWords(booking)} ${heldWords(booking)} ${booking.cancellation}.`
}

// Waiting for the guest's payment: Paystack again, or (local servers) Demo Paystack's stand-in.
function renderAwaiting(booking: SiteBooking): string {
  const pay = booking.payment
  if (!pay) return ''
  const failed = pay.checkout === 'failed'
  const demo = pay.demo
    ? `<div role="group" aria-labelledby="demo-h" class="${CARD} flex flex-col gap-2 border-dashed p-4">
<p id="demo-h" class="font-semibold">Demo Paystack</p>
<p class="text-[14px] text-text-2">A stand-in for Paystack's page on a demo server. Nothing is charged.</p>
<button type="button" data-demo-pay class="${BUTTON} num">Pay ${esc(pay.chargeText)}</button>
</div>`
    : ''
  return `<div class="${CARD} flex flex-col gap-3 p-4">
<p class="font-semibold">${failed ? "The payment didn't go through." : "We're waiting for Paystack. Keep this page open, or check your booking link later."}</p>
<button type="button" data-pay-again class="${failed ? BUTTON : QUIET_BUTTON}">Try again</button>
</div>${demo}`
}

// Back from Paystack: checking before saying anything.
export function renderChecking(): string {
  return `<section aria-busy="true" class="flex grow flex-col items-center justify-center gap-2 px-6 py-16 text-center">
<h1 class="serif text-[28px] leading-9 font-medium">Checking your payment…</h1>
<p class="max-w-[34ch] text-text-2">This takes a few seconds.</p>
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
