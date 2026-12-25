// The rooms under the calendar: what each costs "from" before the guest picks dates, then the full
// price of their stay. One photo at a time with arrows; the button always says the next useful
// thing (Choose, Other dates, Make it 2 nights). Pure strings, every server value escaped.
import type { SiteCalendar, SitePlan, SiteRooms, SiteRoomType } from '@vento/shared'
import type { Stay } from './calendar'
import { esc, LEFT, partyWords, plural, RIGHT, rangeWords } from './html'

export type RoomsView = {
  stay: Stay
  types: SiteCalendar['roomTypes']
  // The rooms for the dates picked; null until both are.
  rooms: SiteRooms | null
  loading: boolean
  // The meals asked for ("" is room only), and the rate picked on a room with several.
  meal: string
  plans: Record<string, string>
  shots: Record<string, number>
  notice: string
}

const mealOf = (plan: SitePlan) => plan.meals ?? ''

// The meals the site sells for these dates, room only first.
export function mealsIn(rooms: SiteRooms): string[] {
  return [...new Set(rooms.roomTypes.flatMap((type) => type.plans.map(mealOf)))].sort((a, b) =>
    a === '' ? -1 : b === '' ? 1 : 0,
  )
}

// The rates a room sells with these meals (all of them when it has none like that).
export function ratesOf(type: SiteRoomType, meal: string): SitePlan[] {
  const same = type.plans.filter((plan) => mealOf(plan) === meal)
  return same.length > 0 ? same : type.plans
}

// The rate shown: the guest's pick, else the first that can be booked and cancelled.
export function planOf(type: SiteRoomType, meal: string, picked?: string): SitePlan | undefined {
  const rates = ratesOf(type, meal)
  return (
    rates.find((plan) => plan.ratePlanId === picked) ??
    rates.find((plan) => !plan.blocked && !plan.nonRefundable) ??
    rates.find((plan) => !plan.blocked) ??
    rates[0]
  )
}

export const priceFor = (plan: SitePlan, rooms: number) =>
  plan.byRooms.find((row) => row.rooms === rooms)

// The cheapest bookable room for the stay, in the server's words.
export function cheapestText(view: Pick<RoomsView, 'rooms' | 'meal' | 'plans' | 'stay'>) {
  let low: { total: string; totalText: string } | null = null
  for (const type of view.rooms?.roomTypes ?? []) {
    const plan = planOf(type, view.meal, view.plans[type.roomTypeId])
    if (type.unavailable || !plan || plan.blocked) continue
    const price = priceFor(plan, view.stay.rooms)
    if (price && (!low || Number(price.total) < Number(low.total))) low = price
  }
  return low?.totalText ?? null
}

function gallery(id: string, name: string, photos: readonly string[], shot: number, tag: string) {
  const at = photos[shot % Math.max(1, photos.length)]
  const image = at
    ? `<img src="${esc(at)}" alt="${esc(photos.length > 1 ? `${name}, photo ${shot + 1} of ${photos.length}` : name)}" loading="lazy" decoding="async">`
    : '<div class="nophoto"></div>'
  const turn = (by: number, word: string, icon: string) =>
    `<button type="button" class="round" data-act="shot" data-type="${esc(id)}" data-by="${by}" data-k="shot${by}${esc(id)}" aria-label="${word} photo of ${esc(name)}">${icon}</button>`
  const arrows =
    photos.length > 1
      ? `<div class="arrows"><span aria-live="polite">${shot + 1} of ${photos.length}</span>${turn(-1, 'Previous', LEFT)}${turn(1, 'Next', RIGHT)}</div>`
      : ''
  return `<div class="pic" id="pic-${esc(id)}">${image}${tag ? `<span class="tag">${esc(tag)}</span>` : ''}${arrows}</div>`
}

type Action = { big: string; small: string; act: string; label: string; data?: string }

// What a room says for the stay, and the one thing to do next.
export function actionOf(type: SiteRoomType, plan: SitePlan | undefined, view: RoomsView): Action {
  const { rooms: wanted } = view.stay
  const nights = view.rooms?.nights ?? 1
  const dates = { act: 'in', label: 'Other dates' }
  if (type.unavailable === 'sold_out') {
    return { big: 'Full', small: 'No rooms left on these dates', ...dates }
  }
  if (type.unavailable === 'too_many_guests') {
    return { big: 'Too small', small: type.sleeps, act: 'change-guests', label: 'Change guests' }
  }
  if (type.left < wanted) {
    return {
      big: 'Not enough rooms',
      small: `Only ${type.left} left on these dates`,
      act: 'set-rooms',
      label: type.left === 1 ? 'Make it 1 room' : `Make it ${type.left} rooms`,
      data: ` data-rooms="${type.left}"`,
    }
  }
  const price = plan && priceFor(plan, wanted)
  if (!plan || !price) return { big: 'Not available', small: 'Try other dates', ...dates }
  if (plan.needsNights) {
    return {
      big: price.totalText,
      small: `Minimum ${plan.needsNights} nights`,
      act: 'nights',
      label: `Make it ${plan.needsNights} nights`,
      data: ` data-nights="${plan.needsNights}"`,
    }
  }
  if (plan.blocked) return { big: 'Not available', small: plan.blocked, ...dates }
  return {
    big: price.totalText,
    small: [
      `for ${plural(nights, 'night')}`,
      wanted > 1 ? `${wanted} rooms` : '',
      plan.meals?.toLowerCase() ?? '',
    ]
      .filter(Boolean)
      .join(', '),
    act: 'choose',
    label: 'Choose',
    data: ` data-type="${esc(type.roomTypeId)}"`,
  }
}

// A room with several rates for the same meals (say Best available and Non-refundable).
function rates(type: SiteRoomType, view: RoomsView, shown: SitePlan | undefined): string {
  const list = ratesOf(type, view.meal)
  if (list.length < 2 || type.unavailable || type.left < view.stay.rooms) return ''
  const rows = list.map((plan) => {
    const price = priceFor(plan, view.stay.rooms)?.totalText ?? ''
    return `<label><input type="radio" name="rate-${esc(type.roomTypeId)}" data-rate="${esc(type.roomTypeId)}" data-k="${esc(type.roomTypeId + plan.ratePlanId)}" value="${esc(plan.ratePlanId)}"${plan === shown ? ' checked' : ''}><span>${esc(plan.name)}<small>${esc(plan.blocked ?? plan.cancellation)}</small></span><b>${esc(price)}</b></label>`
  })
  return `<fieldset class="rates"><legend class="sr">Rates for ${esc(type.name)}</legend>${rows.join('')}</fieldset>`
}

const CHECKING: Action = {
  big: 'Checking…',
  small: 'Getting the price for your stay',
  act: '',
  label: 'Choose',
}

function card(
  type: Pick<SiteRoomType, 'roomTypeId' | 'name' | 'description' | 'photos' | 'sleeps'>,
  shot: number,
  tag: string,
  action: Action,
  extra = '',
): string {
  return `<li class="card room">${gallery(type.roomTypeId, type.name, type.photos, shot, tag)}
<div class="body"><div><h3>${esc(type.name)}</h3><p class="mute">${esc(type.description || type.sleeps)}</p></div>${extra}
<div class="buy"><p><b>${esc(action.big)}</b><small>${esc(action.small)}</small></p><button type="button" class="main" data-act="${action.act}"${action.data ?? ''}${action.act ? '' : ' disabled'} aria-label="${esc(`${action.label}, ${type.name}`)}">${esc(action.label)}</button></div></div></li>`
}

function mealSwitch(view: RoomsView): string {
  const meals = view.rooms ? mealsIn(view.rooms) : []
  if (meals.length < 2) return ''
  const [none, other = ''] = meals
  if (meals.length === 2 && none === '') {
    const label = other.startsWith('Breakfast included') ? 'Add breakfast' : other
    return `<label class="meal"><input type="checkbox" data-meal="${esc(other)}" data-k="meal"${view.meal === other ? ' checked' : ''}><span>${esc(label)}</span></label>`
  }
  const options = meals.map(
    (meal) =>
      `<option value="${esc(meal)}"${meal === view.meal ? ' selected' : ''}>${esc(meal || 'Room only')}</option>`,
  )
  return `<label class="meal"><span>Meals</span><select data-meals data-k="meal">${options.join('')}</select></label>`
}

const WAYS = ['', 'Our room', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight']

export function renderRooms(view: RoomsView): string {
  const { stay, rooms } = view
  const dated = stay.arrival && stay.departure
  const count = view.types.length
  const title = dated
    ? `Rooms for <span class="nb">${rangeWords(stay.arrival ?? '', stay.departure ?? '')}</span>`
    : count === 1
      ? 'Our room'
      : `${WAYS[count] ?? count} ways to stay`
  const nights = rooms ? `${plural(rooms.nights, 'night')} · ` : ''
  const sub = dated
    ? `${nights}${partyWords(stay)}. Prices are for your whole stay, taxes included.`
    : 'Choose your dates to see the full price of your stay.'
  // Rooms that can be booked first; the hotel's own order otherwise.
  const bookable = (type: SiteRoomType) => !type.unavailable && type.left >= stay.rooms
  const list = rooms
    ? [...rooms.roomTypes].sort((a, b) => Number(bookable(b)) - Number(bookable(a)))
    : []
  const cards = rooms
    ? list.map((type) => {
        const plan = planOf(type, view.meal, view.plans[type.roomTypeId])
        const tag = bookable(type) && type.left <= 3 ? `Only ${type.left} left` : ''
        return card(
          type,
          view.shots[type.roomTypeId] ?? 0,
          tag,
          actionOf(type, plan, view),
          rates(type, view, plan),
        )
      })
    : view.types.map((type) =>
        card(
          type,
          view.shots[type.roomTypeId] ?? 0,
          '',
          view.loading
            ? CHECKING
            : {
                big: type.fromText ? `From ${type.fromText}` : 'Full',
                small: type.fromText ? 'a night, taxes included' : 'No rooms left this month',
                act: 'in',
                label: 'Choose dates',
              },
        ),
      )
  return `<section id="rooms" class="wide rooms" aria-labelledby="rooms-h"${view.loading ? ' aria-busy="true"' : ''}>
<div class="head2"><div><h2 id="rooms-h" tabindex="-1">${title}</h2><p class="mute">${esc(sub)}</p></div>${mealSwitch(view)}</div>
${view.notice ? `<p role="alert" class="sun">${esc(view.notice)}</p>` : ''}
<ul class="cards">${cards.join('')}</ul></section>`
}
