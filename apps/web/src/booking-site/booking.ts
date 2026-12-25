// A booking's own page, from the moment it's made to the day of arrival: booked, awaiting a
// transfer (decision 0055) or Paystack, "I'm still coming", cancelling and its refund. The same page
// opens from the private link. Pure strings, every server value escaped.
import type { SiteBooking, SiteTransfer } from '@vento/shared'
import {
  bar,
  contactButton,
  cover,
  dayWords,
  esc,
  partyWords,
  plural,
  rangeWords,
  tel,
  waLink,
} from './html'

// Any money in "₦81,000" (the server writes every amount; nothing here does money maths).
const some = (text: string) => /[1-9]/.test(text)

// The transfer that changes the page: awaiting or released. Confirmed and ended show as usual.
export function liveTransfer(booking: SiteBooking): SiteTransfer | null {
  const transfer = booking.transfer
  return transfer && (transfer.status === 'awaiting' || transfer.status === 'released')
    ? transfer
    : null
}

const held = (b: SiteBooking) =>
  b.status === 'confirmed' && b.freeHold?.status === 'holding' ? b.freeHold : null
const releasedAtCutOff = (b: SiteBooking) =>
  b.status === 'cancelled' && b.freeHold?.status === 'released'
const over = (b: SiteBooking) => b.status === 'cancelled' || b.status === 'no_show'

// The guest pressed "I've paid" and the hotel hadn't confirmed: their money may be on its way.
const maybeSent = (b: SiteBooking) =>
  Boolean(b.transfer?.saidPaidAt) && b.transfer?.status !== 'confirmed' && !b.refund

// What becomes of a transfer the hotel hasn't confirmed, by the terms the guest booked on.
function sentWords(t: SiteTransfer): string {
  const { keptText, backText } = t.ifSent
  const sent = `If you already sent ${t.amountText},`
  if (!keptText) return `${sent} you get it all back. Message the hotel with your booking number.`
  return backText
    ? `${sent} the hotel keeps ${keptText} and sends you ${backText} back, as agreed when you booked. Message them with your booking number.`
    : `${sent} the hotel keeps it, as agreed when you booked.`
}

function titleOf(b: SiteBooking, today: string): string {
  if (b.status === 'no_show') return 'We missed you'
  if (releasedAtCutOff(b)) return 'Room released'
  if (over(b)) {
    const released = b.payment?.status === 'released' || b.transfer?.status === 'released'
    return released ? 'Booking released' : 'Booking cancelled'
  }
  if (b.payment?.status === 'awaiting') return `Almost done, ${b.firstName}`
  if (b.status === 'checked_out') return `Thank you for staying, ${b.firstName}`
  if (b.status === 'checked_in') return `Welcome, ${b.firstName}`
  return b.arrival === today ? `See you today, ${b.firstName}` : `You're booked, ${b.firstName}`
}

// "We have your ₦81,000.", or nothing to pay now.
function paidWords(b: SiteBooking): string {
  const paid =
    b.transfer?.status === 'confirmed'
      ? b.transfer.amountText
      : b.payment?.status === 'paid'
        ? b.payment.paidText
        : null
  return paid ? `We have your ${paid}.` : 'Nothing to pay now.'
}

// What's left for the hotel, for the facts.
function dueWords(b: SiteBooking): string {
  const later =
    b.transfer?.status === 'confirmed'
      ? b.transfer.laterText
      : b.payment?.status === 'paid'
        ? b.payment.laterText
        : b.totalText
  return some(later) ? later : 'Nothing'
}

function refundWords(b: SiteBooking): string {
  if (!b.refund) return ''
  return b.refund.status === 'sent'
    ? `The hotel has refunded ${b.refund.amountText}.`
    : `The hotel owes you ${b.refund.amountText} back and aims to send it within 24 hours.`
}

function subOf(b: SiteBooking): string {
  const pay = b.payment
  if (b.status === 'no_show') {
    return `You didn't arrive, so this booking has ended. ${refundWords(b)}`
  }
  if (b.status === 'cancelled') {
    if (releasedAtCutOff(b)) {
      return `We held your room until ${b.freeHold?.untilText}, and it's now back on sale. Nothing to pay.`
    }
    if (b.transfer?.status === 'released') {
      return "Your transfer wasn't confirmed in time, so the rooms are back on sale."
    }
    if (pay?.status === 'released') {
      return some(pay.paidText)
        ? `Your payment of ${pay.paidText} arrived after the booking was released. The hotel will contact you to refund or rebook.`
        : "This booking was released because payment wasn't completed. Its rooms are back on sale."
    }
    if (b.transfer && maybeSent(b)) return sentWords(b.transfer)
    return refundWords(b) || 'Nothing to pay. We hope to see you another time.'
  }
  if (pay?.status === 'awaiting') {
    return `Pay ${pay.chargeText} by ${pay.holdUntilText} to keep this booking.`
  }
  if (b.status !== 'confirmed') return ''
  const hold = held(b)
  if (hold) return `${paidWords(b)} We hold your room until ${hold.untilText}.`
  const guaranteed = b.transfer?.status === 'confirmed' || pay?.status === 'paid'
  return `${paidWords(b)}${guaranteed ? ' Your room is held all night, however late you arrive.' : ''}`
}

function facts(b: SiteBooking, later = dueWords(b)): string {
  const rows: [string, string][] = [
    ['Booking number', b.number],
    ['Stay', `${rangeWords(b.arrival, b.departure)} · ${plural(b.nights, 'night')}`],
    ['Room', `${b.rooms > 1 ? `${b.rooms} × ` : ''}${b.roomTypeName}`],
    ['Guests', partyWords(b)],
  ]
  if (!over(b)) {
    rows.push(['Check in', `${dayWords(b.arrival)}, from ${b.hotel.checkInTime}`])
    if (b.status === 'confirmed')
      rows.push(
        ['Total, taxes included', b.totalText],
        ['To pay at check-in', some(later) ? later : 'Nothing'],
      )
    if (b.hotel.address) rows.push(['Where', b.hotel.address])
  }
  return `<dl class="facts">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`
}

// "I'm still coming", on the arrival day.
function coming(b: SiteBooking): string {
  const times = held(b)?.lateChoices ?? []
  if (times.length === 0) return ''
  return `<section class="part" aria-labelledby="late"><h2 id="late">Running late? Tell us you're still coming</h2><p class="mute">Pick when you expect to arrive and we hold your room for you.</p><div class="times">${times
    .map((t) => `<button type="button" data-act="coming" data-time="${esc(t)}">${esc(t)}</button>`)
    .join('')}</div></section>`
}

// The question before cancelling, with what it costs.
export function cancelQuestion(b: SiteBooking): string {
  const charge = b.cancelCharge
  if (charge) {
    return `The hotel keeps ${charge.amountText}${charge.refundText ? ` and refunds ${charge.refundText}` : ''}.`
  }
  if (b.transfer?.status === 'awaiting') {
    const unsent = maybeSent(b) ? '' : "Cancelling costs nothing if you haven't sent the transfer. "
    return `${unsent}${sentWords(b.transfer)} Your room goes back on sale.`
  }
  const paid = b.transfer?.status === 'confirmed' ? b.transfer.amountText : b.payment?.paidText
  return paid && some(paid)
    ? `You get your ${paid} back. Your room goes back on sale.`
    : 'It costs nothing. Your room goes back on sale.'
}

const COPY_LINK =
  '<button type="button" class="quiet" data-act="copy" data-copy="link" data-what="Link">Copy link to this page</button>'

function actions(b: SiteBooking, asking: boolean): string {
  if (b.canCancel && asking) {
    return `<section class="part in" role="group" aria-labelledby="cancel-q"><h2 id="cancel-q" tabindex="-1">Cancel this booking?</h2><p>${esc(cancelQuestion(b))}</p><div class="buttons"><button type="button" class="main" data-act="keep">Keep my booking</button><button type="button" class="quiet bad" data-act="cancel-yes">Yes, cancel it</button></div></section>`
  }
  const cancel = b.canCancel
    ? '<button type="button" class="quiet bad" data-act="cancel">Cancel booking</button>'
    : ''
  const phone = b.hotel.phone
  const call =
    !b.canCancel && b.status === 'confirmed' && phone
      ? `<p class="mute">To change or cancel, call the hotel on <a href="${tel(phone)}">${esc(phone)}</a>.</p>`
      : ''
  return `<div class="part buttons">${contactButton(b.hotel)}${COPY_LINK}${cancel}${call}</div>`
}

function refund(b: SiteBooking): string {
  if (b.refund?.status !== 'due') return ''
  const url = waLink(b.refund.whatsAppUrl)
  return `<ol class="part time" aria-label="Your refund"><li><b>${b.status === 'no_show' ? 'Booking ended' : 'Booking cancelled'}</b></li><li class="now"><b>Send the hotel your account details</b>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">Open WhatsApp</a>` : ''}</li><li class="next"><b>${esc(b.refund.amountText)} back to you within 24 hours</b></li></ol>`
}

// Waiting for the guest's payment: Paystack again, or (local servers) Demo Paystack's stand-in.
function awaiting(b: SiteBooking): string {
  const pay = b.payment
  if (over(b) || pay?.status !== 'awaiting') return ''
  const failed = pay.checkout === 'failed'
  const demo = pay.demo
    ? `<div class="part" role="group" aria-labelledby="demo-h"><h2 id="demo-h">Demo Paystack</h2><p class="mute">A stand-in for Paystack's page on a demo server. Nothing is charged.</p><button type="button" class="main" data-act="demo-pay">Pay ${esc(pay.chargeText)}</button></div>`
    : ''
  return `<div class="part"><p>${failed ? "The payment didn't go through." : "We're waiting for Paystack. Keep this page open, or check your booking link later."}</p><button type="button" class="${failed ? 'main' : 'quiet'}" data-act="pay-again">Try again</button></div>${demo}`
}

export type PageOptions = { asking?: boolean; error?: string; today: string }

export function renderBooking(b: SiteBooking, options: PageOptions): string {
  const again = b.freeHold?.bookAgain ?? b.transfer?.bookAgain ?? b.payment?.bookAgain ?? null
  const waiting = b.payment?.status === 'awaiting' && !over(b)
  const paidLate = b.transfer?.status === 'released' && over(b)
  return `<div class="hero small"><div class="heroimg">${cover(b.hotel.coverPhoto)}</div><div class="page"><p class="brand">${esc(b.hotel.name)}</p><div><h1>${esc(titleOf(b, options.today))}</h1><p role="status">${esc(subOf(b))}</p></div></div></div>
<div class="page lift in"><div class="card">
<p id="page-error" role="alert" class="error">${esc(options.error ?? '')}</p>
${awaiting(b)}${options.asking ? '' : coming(b)}${facts(b)}${refund(b)}
${waiting || over(b) ? `<div class="part buttons">${contactButton(b.hotel)}${waiting ? COPY_LINK : ''}</div>` : actions(b, options.asking ?? false)}
</div>
${paidLate ? '<p class="mute">Paid already? Contact the hotel with your booking number.</p>' : ''}
${over(b) && again ? `<a class="main" href="${esc(again)}">Choose new dates</a>` : ''}
<p class="sr" data-copied role="status"></p></div>`
}

// --- Pay by transfer (decision 0055) ----------------------------------------------------------------

const copyRow = (label: string, value: string, copied: string) =>
  `<div class="copy"><div><small>${label}</small><b>${esc(value)}</b></div><button type="button" class="quiet" data-act="copy" data-copy="${esc(copied)}" data-what="${label}" aria-label="Copy ${label.toLowerCase()}">Copy</button></div>`

export function renderTransfer(b: SiteBooking, t: SiteTransfer, options: PageOptions): string {
  if (t.status === 'released') return renderBooking(b, options)
  const said = Boolean(t.saidPaidAt)
  const receipt = waLink(t.whatsAppUrl)
  const head = said
    ? `<h1>The hotel is checking for your transfer</h1><p role="status" class="lead"><span class="pulse" aria-hidden="true"></span><span>We hold your room until ${esc(t.holdUntilText)} while they check. This page changes by itself when they confirm, and you can close it and come back.</span></p><p class="mute">If they haven't confirmed by then, the room goes back on sale.${receipt ? ' Send your receipt to help them find it.' : ''}</p>`
    : `<h1>Transfer ${esc(t.amountText)} to keep your room</h1><p class="lead">Send it by ${esc(t.holdUntilText)}. We hold your room until then.</p>`
  const next = said
    ? receipt
      ? `<a class="quiet" href="${esc(receipt)}" target="_blank" rel="noopener">Send your receipt on WhatsApp</a>`
      : ''
    : `<button type="button" class="main big" data-act="paid">I've paid</button>`
  return `${bar(b.hotel.name, '')}
<div class="page split in"><div class="stack">${head}
<section class="card body" aria-label="Pay by bank transfer"><p class="bank">${esc(t.account.bankName)}<small>${esc(t.account.accountName)}</small></p>
${copyRow('Account number', t.account.accountNumber, t.account.accountNumber)}${copyRow('Amount', t.amountText, t.amount)}${copyRow('Transfer description', t.reference, t.reference)}</section>
<p id="page-error" role="alert" class="error">${esc(options.error ?? '')}</p>
${next}<p class="sr" data-copied role="status"></p></div>
<div class="stack"><div class="card">${b.roomPhoto ? `<img class="wide-pic" src="${esc(b.roomPhoto)}" alt="${esc(b.roomTypeName)}">` : ''}${facts(b, t.laterText)}${actions(b, options.asking ?? false)}</div></div></div>`
}
