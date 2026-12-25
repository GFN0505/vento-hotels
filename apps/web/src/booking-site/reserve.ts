// Reserve free or Guarantee my room (decision 0056): the choice on the details step, and a room
// reserved free on Manage booking ("I'm still coming", or released at the cut-off). Pure strings,
// every server value escaped, like render.ts.
import type { SiteBooking, SitePay, SitePlan, SiteReserve } from '@vento/shared'
import { BUTTON, CARD, esc } from './render'

export type Choice = 'free' | 'guarantee'

// What this plan may be booked with: a non-refundable plan has its own terms, so no choice.
export function offered(reserve: SiteReserve, plan: SitePlan): Choice[] {
  if (plan.nonRefundable) return ['guarantee']
  const both: Choice[] = []
  if (reserve.free) both.push('free')
  if (reserve.guarantee) both.push('guarantee')
  return both
}

export const payFor = (pay: SitePay | null, choice: Choice) => (choice === 'free' ? null : pay)

const TITLES: Record<Choice, string> = { free: 'Reserve free', guarantee: 'Guarantee my room' }

export function renderChoice(
  reserve: SiteReserve,
  plan: SitePlan,
  choice: Choice,
  pay: SitePay | null,
): string {
  if (plan.nonRefundable) return ''
  const options = offered(reserve, plan)
  const price = (option: Choice) =>
    option === 'free' ? 'Nothing now' : pay ? `${pay.nowText} now` : ''
  const rows = options.map(
    (
      option,
    ) => `<label class="flex cursor-pointer items-start gap-3 rounded-md border border-border-strong p-3 has-checked:border-pri has-checked:bg-pri-soft">
<input type="radio" name="reserve" value="${option}"${option === choice ? ' checked' : ''} class="mt-1 size-4 flex-none accent-pri" />
<span class="min-w-0 grow"><span class="flex flex-wrap justify-between gap-x-3 font-semibold"><span>${TITLES[option]}</span><span class="num" data-price="${option}">${esc(price(option))}</span></span>
<span class="block text-[14px] text-text-2">${esc(reserve[option]?.words ?? '')}</span></span></label>`,
  )
  const why = reserve.guarantee?.requiredText
  return `<fieldset class="flex flex-col gap-2"><legend class="mb-2 font-semibold">How would you like to book?</legend>${rows.join('')}${
    why ? `<p class="text-[14px] text-text-2">${esc(why)}</p>` : ''
  }</fieldset>`
}

// The line under a plan's price.
export function planPayWords(reserve: SiteReserve, plan: SitePlan): string | null {
  const pay = plan.byRooms[0]?.pay
  if (plan.nonRefundable || !reserve.free) return null
  return pay
    ? `Reserve free, or pay ${pay.nowText} to guarantee it`
    : 'Reserve free · pay at the hotel'
}

const held = (booking: SiteBooking) =>
  booking.status === 'confirmed' && booking.freeHold?.status === 'holding' ? booking.freeHold : null

export function heldWords(booking: SiteBooking): string {
  const hold = held(booking)
  return hold ? `Your room is held until ${hold.untilText}.` : ''
}

export const releasedAtCutOff = (booking: SiteBooking) =>
  booking.status === 'cancelled' && booking.freeHold?.status === 'released'

// "I'm still coming", on the arrival day.
export function renderComing(booking: SiteBooking): string {
  const times = held(booking)?.lateChoices ?? []
  if (times.length === 0) return ''
  return `<form data-coming class="${CARD} flex flex-col gap-3 p-4">
<p class="font-semibold">Running late? Tell us and we'll hold your room.</p>
<label class="flex flex-col gap-1 text-[14px] font-medium text-text-2">I'll arrive around
<select name="time" class="num min-h-11 w-full rounded-md border border-border-strong bg-surface px-3 text-[16px] text-text">${times.map((t) => `<option>${esc(t)}</option>`).join('')}</select></label>
<button type="submit" class="${BUTTON}">I'm still coming</button>
</form>`
}

// Where the money stands after a booking ended.
export function refundWords(booking: SiteBooking): string {
  const refund = booking.refund
  if (!refund) return ''
  return refund.status === 'sent'
    ? `The hotel has refunded ${refund.amountText}.`
    : `The hotel owes you ${refund.amountText} back and aims to send it within 24 hours. Send your account details so it can.`
}

export function renderRefund(booking: SiteBooking): string {
  const url = booking.refund?.whatsAppUrl
  return url?.startsWith('https://wa.me/')
    ? `<a href="${esc(url)}" target="_blank" rel="noopener" class="${BUTTON}">Send my account details on WhatsApp</a>`
    : ''
}

// The question before cancelling, with what it costs.
export function cancelQuestion(booking: SiteBooking): string {
  const charge = booking.cancelCharge
  if (!charge) return 'Cancel this booking? Your room goes back on sale.'
  return `Cancel this booking? The hotel keeps ${charge.amountText}${
    charge.refundText ? ` and refunds ${charge.refundText}` : ''
  }.`
}
