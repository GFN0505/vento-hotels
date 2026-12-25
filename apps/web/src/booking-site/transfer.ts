// A booking held for a bank transfer (decision 0053), on the done page and Manage booking: the
// hotel's account with copy buttons, the booking number as the description, and "I've paid", which
// opens the hotel's WhatsApp and tells the desk. Released: Book again. Confirmed and ended bookings
// use the usual pages. Pure strings, every server value escaped, like render.ts.
import type { SiteBooking, SiteTransfer } from '@vento/shared'
import {
  BUTTON,
  bookingRows,
  CARD,
  cancelAction,
  esc,
  hotelContact,
  QUIET_BUTTON,
  tel,
} from './render'

// The transfer that changes the page: awaiting or released. Confirmed and ended show as usual.
export function liveTransfer(booking: SiteBooking): SiteTransfer | null {
  const transfer = booking.transfer
  return transfer && (transfer.status === 'awaiting' || transfer.status === 'released')
    ? transfer
    : null
}

// Only the hotel's own wa.me link, built by the server, ever becomes a link here.
const waLink = (url: string | null) => (url?.startsWith('https://wa.me/') ? url : null)

function copyButton(value: string, what: string): string {
  return `<button type="button" class="${QUIET_BUTTON} flex-none" data-copy="${esc(value)}" data-copy-what="${esc(what)}" aria-label="Copy ${esc(what.toLowerCase())}">Copy</button>`
}

function detail(label: string, value: string, copy = ''): string {
  return `<div class="flex items-center justify-between gap-3 py-2.5"><dt class="text-[14px] text-text-2">${label}</dt><dd class="flex min-w-0 items-center gap-3 text-right">${value}${copy}</dd></div>`
}

export const SAID_PAID =
  'Thanks. The hotel will check its account and confirm your booking. Keep this page: it updates when they do.'

// After "I've paid" (or when the guest already pressed it).
export function renderSaidPaid(transfer: SiteTransfer): string {
  const wa = waLink(transfer.whatsAppUrl)
  return `<p class="rounded-md bg-em-bg px-4 py-3 font-medium text-em">${SAID_PAID}</p>${
    wa
      ? `<a href="${esc(wa)}" target="_blank" rel="noopener" class="${QUIET_BUTTON} mt-3 w-full">Message the hotel on WhatsApp</a>`
      : ''
  }`
}

function paidAction(transfer: SiteTransfer): string {
  const wa = waLink(transfer.whatsAppUrl)
  if (!wa) return `<button type="button" data-paid class="${BUTTON} w-full">I've paid</button>`
  return `<a href="${esc(wa)}" target="_blank" rel="noopener" data-paid class="${BUTTON} w-full">I've paid</a>
<p class="mt-2 text-center text-[14px] text-text-2">Opens WhatsApp, so you can send the hotel your receipt.</p>`
}

const eyebrow = (booking: SiteBooking) =>
  `<p class="text-[12px] font-semibold tracking-[0.16em] text-text-2 uppercase">${esc(booking.hotel.name)}</p>`

type Options = { manageHref?: string; confirming?: boolean; error?: string }

export function renderTransfer(
  booking: SiteBooking,
  transfer: SiteTransfer,
  options: Options = {},
): string {
  if (transfer.status === 'released') return renderReleased(booking, transfer)
  const { account } = transfer
  const after = options.manageHref
    ? `<p class="text-[14px] text-text-2">${esc(booking.cancellation)}. Keep the link below to see or cancel your booking.</p>
<a href="${esc(options.manageHref)}" class="${QUIET_BUTTON}">Manage booking</a>`
    : cancelAction(booking, options.confirming ?? false)
  return `<section class="mx-4 mt-8 flex flex-col gap-4">
${eyebrow(booking)}
<h1 class="serif text-[30px] leading-9 font-medium">Almost done, ${esc(booking.firstName)}</h1>
<p class="num text-text-2">Transfer ${esc(transfer.amountText)} by ${esc(transfer.holdUntilText)} to keep your booking. It's confirmed once the hotel sees your transfer.</p>
<section aria-labelledby="transfer-h" class="${CARD} p-4">
<h2 id="transfer-h" class="font-semibold">Pay by bank transfer</h2>
<dl class="mt-1 divide-y divide-border">
${detail('Amount', `<span class="num text-[18px] font-semibold">${esc(transfer.amountText)}</span>`, copyButton(transfer.amount, 'Amount'))}
${detail('Bank', `<span class="font-medium">${esc(account.bankName)}</span>`)}
${detail('Account number', `<span class="num text-[22px] font-semibold tracking-[0.04em] text-text">${esc(account.accountNumber)}</span>`, copyButton(account.accountNumber, 'Account number'))}
${detail('Account name', `<span class="font-medium break-words">${esc(account.accountName)}</span>`)}
</dl>
<div class="mt-2 flex items-center justify-between gap-3 rounded-md bg-pri-soft px-3 py-2">
<p class="text-[15px]">Use <span class="num font-semibold text-pri-ink">${esc(transfer.reference)}</span> as your transfer description</p>
${copyButton(transfer.reference, 'Description')}
</div>
</section>
<p data-copied role="status" class="sr-only"></p>
<p id="transfer-error" role="alert" class="text-[14px] font-medium text-ro empty:hidden">${esc(options.error ?? '')}</p>
<div data-paid-box aria-live="polite">${transfer.saidPaidAt ? renderSaidPaid(transfer) : paidAction(transfer)}</div>
<div class="${CARD} p-4">${bookingRows(booking)}</div>
${after}
<div class="${CARD} p-4">${hotelContact(booking)}</div>
</section>`
}

function renderReleased(booking: SiteBooking, transfer: SiteTransfer): string {
  const phone = booking.hotel.phone
  const call = phone
    ? `Paid already? Call the hotel on <a class="font-medium text-pri-ink underline" href="${tel(phone)}">${esc(phone)}</a>.`
    : 'Paid already? Contact the hotel below.'
  return `<section class="mx-4 mt-8 flex flex-col gap-4">
${eyebrow(booking)}
<h1 class="serif text-[30px] leading-9 font-medium">Booking released</h1>
<p class="text-text-2">This booking was released because the transfer wasn't confirmed in time. Its rooms are back on sale.</p>
${transfer.bookAgain ? `<a href="${esc(transfer.bookAgain)}" class="${BUTTON}">Book again</a>` : ''}
<p class="text-[14px] text-text-2">${call}</p>
<div class="${CARD} p-4">${bookingRows(booking)}</div>
<div class="${CARD} p-4">${hotelContact(booking)}</div>
</section>`
}
