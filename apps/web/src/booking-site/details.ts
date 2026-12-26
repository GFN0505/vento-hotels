// Who's coming, and how they'd like to book: Reserve free or Guarantee my room (decision 0056), each
// with a line of time showing what's paid when. Pure strings, every server value escaped.
import type { SitePay, SitePlan, SiteReserve, SiteRoomType } from '@vento/shared'
import type { Problem } from './api'
import type { Stay } from './calendar'
import { bar, esc, LEFT, nightsOf, partyWords, plural, rangeWords } from './html'
import { priceFor } from './rooms'

export type Choice = 'free' | 'guarantee'
export type Picked = { type: SiteRoomType; plan: SitePlan }
export type Field = 'name' | 'phone' | 'email'

// What this plan may be booked with: a non-refundable plan has its own terms, so no choice.
export function offered(reserve: SiteReserve, plan: SitePlan): Choice[] {
  if (plan.nonRefundable) return ['guarantee']
  const both: Choice[] = []
  if (reserve.free) both.push('free')
  if (reserve.guarantee) both.push('guarantee')
  return both
}

export const payFor = (pay: SitePay | null, choice: Choice) => (choice === 'free' ? null : pay)

type Step = [when: string, what: string]
type Option = { title: string; now: string; about: string; steps: Step[] }

const some = (amount: string) => Number(amount) > 0

function freeOption(reserve: SiteReserve, totalText: string): Option {
  return {
    title: 'Reserve free',
    now: 'Pay nothing now',
    about: 'Best if you know when you will arrive. Cancel any time at no cost.',
    steps: [
      ['Now', 'Nothing to pay'],
      [reserve.free?.heldUntilText ?? '', 'We hold your room until then'],
      ['At check-in', `Pay ${totalText}`],
    ],
  }
}

function paidOption(reserve: SiteReserve, plan: SitePlan, pay: SitePay | null): Option {
  const now = pay?.nowText ?? ''
  const transfer = pay?.rail === 'transfer'
  const how = transfer
    ? `Pay ${now} by bank transfer`
    : `Pay ${now} by card, bank transfer or USSD on Paystack's secure page`
  const until = reserve.guarantee?.refundUntilText
  const middle: Step = plan.nonRefundable
    ? ['If you cancel', 'Nothing is refunded']
    : until
      ? [`Until ${until}`, 'Cancel and get it all back']
      : ['If you cancel', pay?.kind === 'full' ? 'The first night is kept' : 'This payment is kept']
  return {
    title: plan.nonRefundable ? 'Non-refundable' : 'Guarantee my room',
    now: `${now} now`,
    about: `${how} and we hold your room all night, however late you arrive.${pay && some(pay.fee) ? ` Paystack fee ${pay.feeText}.` : ''}`,
    steps: [
      ['Now', `${transfer ? 'Transfer' : 'Pay'} ${pay?.chargeText ?? ''}`],
      middle,
      [
        'At check-in',
        pay && some(pay.later) ? `Pay the other ${pay.laterText}` : 'Nothing left to pay',
      ],
    ],
  }
}

export function renderOptions(
  reserve: SiteReserve,
  plan: SitePlan,
  choice: Choice,
  price: { totalText: string; pay: SitePay | null },
): string {
  const options = offered(reserve, plan)
  const why = plan.nonRefundable ? null : reserve.guarantee?.requiredText
  const rows = options.map((key) => {
    const option =
      key === 'free' ? freeOption(reserve, price.totalText) : paidOption(reserve, plan, price.pay)
    const steps = option.steps
      .map(([when, what]) => `<li><small>${esc(when)}</small><b>${esc(what)}</b></li>`)
      .join('')
    return `<label class="card option"><span class="pick"><input type="radio" name="reserve" value="${key}" data-k="${key}"${key === choice ? ' checked' : ''}><span><span class="line"><b>${option.title}</b><b>${esc(option.now)}</b></span><span class="mute">${esc(option.about)}</span></span></span><ol class="time">${steps}</ol></label>`
  })
  const title = why
    ? 'Keep your room'
    : options.length > 1
      ? 'How would you like to book?'
      : 'How it works'
  return `<fieldset id="options"><legend>${title}</legend>${why ? `<p class="sun">${esc(why)}${reserve.guarantee?.refundUntilText ? ' You get all of it back if you cancel in time.' : ''}</p>` : ''}${rows.join('')}</fieldset>`
}

export const submitLabel = (pay: SitePay | null) =>
  !pay
    ? 'Reserve my room'
    : pay.rail === 'transfer'
      ? 'Continue to transfer'
      : `Pay ${pay.chargeText}`

export function renderSummary(stay: Stay, { type, plan }: Picked): string {
  const { arrival, departure, rooms } = stay
  if (!arrival || !departure) return ''
  const nights = plural(nightsOf(arrival, departure), 'night')
  const price = priceFor(plan, rooms)
  const [photo] = type.photos
  const each = plan.nightText ? `${nights} at ${plan.nightText}` : nights
  return `<aside class="card sum" aria-label="Your stay">${photo ? `<img src="${esc(photo)}" alt="${esc(type.name)}">` : ''}<div class="body">
<div><h2>${esc(type.name)}</h2><p class="mute">${rangeWords(arrival, departure)} · ${nights}<br>${partyWords(stay)}${plan.meals ? `<br>${esc(plan.meals)}` : ''}</p></div>
<dl><div><dt>${esc(each)}${rooms > 1 ? ` · ${rooms} rooms` : ''}</dt><dd>${esc(price?.totalText ?? '')}</dd></div><div class="total"><dt>Total<small>Taxes included</small></dt><dd>${esc(price?.totalText ?? '')}</dd></div></dl></div></aside>`
}

// Already booked for these nights: open that booking, or say you want another room.
export function renderTwin({ message, booking }: Problem): string {
  const open = booking
    ? `<a class="main" href="/book/manage/${encodeURIComponent(booking.manageToken)}">Open my booking</a>`
    : ''
  return `<div class="sun twin"><p>${esc(message)}</p><div class="buttons">${open}<button type="button" class="quiet" data-act="another">Book another room</button></div></div>`
}

const PHONE = /^(0[789]\d{9}|\+?234[789]\d{9}|\+(?!234)\d{8,15})$/

// What's wrong with the form, field by field, in words that say how to fix it.
export function problems(values: Record<Field, string>): Partial<Record<Field, string>> {
  const found: Partial<Record<Field, string>> = {}
  const name = values.name.trim()
  const phone = values.phone.replace(/[\s()-]/g, '')
  const email = values.email.trim()
  if (!name) found.name = 'Enter your full name.'
  else if (!/\s/.test(name)) found.name = 'Enter your first name and your last name.'
  if (!phone) found.phone = 'Enter your phone number.'
  else if (!PHONE.test(phone)) {
    found.phone =
      "This number isn't valid. Check it, for example 0803 456 7890, or start with + and the country code."
  }
  if (email && !/^\S+@\S+\.\S+$/.test(email)) {
    found.email = "This email isn't valid. Check it, or leave it empty."
  }
  return found
}

// "Ada Ngozi Okafor" is Ada, Ngozi Okafor: the hotel greets by the first name.
export function splitName(name: string): { firstName: string; lastName: string } {
  const [firstName = '', ...rest] = name.trim().split(/\s+/)
  return { firstName, lastName: rest.join(' ') }
}

function field(key: Field, label: string, type: string, auto: string, hint = ''): string {
  return `<div class="field"><label for="${key}">${label}</label>${hint ? `<small id="${key}-h">${hint}</small>` : ''}<input id="${key}" name="${key}" type="${type}" autocomplete="${auto}" aria-describedby="${hint ? `${key}-h ` : ''}${key}-e"><span id="${key}-e" class="error"></span></div>`
}

export function renderDetails(
  hotel: string,
  stay: Stay,
  picked: Picked,
  reserve: SiteReserve,
  choice: Choice,
): string {
  const price = priceFor(picked.plan, stay.rooms)
  const pay = price?.pay ?? null
  return `${bar(hotel, `<button type="button" class="back" data-act="back">${LEFT}All rooms</button>`)}
<div class="page split in"><form data-confirm novalidate>
<h1>Who's coming?</h1>
${field('name', 'Full name', 'text', 'name')}
${field('phone', 'Phone number', 'tel', 'tel', 'We text your booking here. WhatsApp is fine.')}
${field('email', 'Email (optional)', 'email', 'email')}
<details><summary>Add a note for the hotel</summary><textarea name="note" rows="3" maxlength="300" aria-label="Note for the hotel" placeholder="High floor, extra pillows…"></textarea></details>
<div class="away" aria-hidden="true"><label>Website<input name="website" tabindex="-1" autocomplete="off"></label></div>
${renderOptions(reserve, picked.plan, choice, { totalText: price?.totalText ?? '', pay })}
<div id="confirm-error" role="alert" class="error"></div>
<button type="submit" class="main big" data-submit>${esc(submitLabel(payFor(pay, choice)))}</button>
<details class="note"><summary>We use your details only for this booking. <u>See how we handle your data.</u></summary>
<p>The hotel uses your name, phone and email only to hold and manage this booking and to contact you about it, under the Nigeria Data Protection Act 2023. They are kept with your booking, never sold or shared for marketing, and you can ask the hotel to see or correct them. If you message the hotel on WhatsApp or Instagram, its booking assistant (an AI) may answer from the hotel’s own information; the hotel’s team can read the chat, and it is kept for 12 months or deleted when you ask.</p></details>
</form>${renderSummary(stay, picked)}</div>`
}
