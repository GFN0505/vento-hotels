// The first page at work: the calendar, the rooms and the guest's details. Every pick redraws only
// its own part, so nothing jumps; the address follows, so Back and a shared link work.
import type { SiteCalendar, SiteConfirmed, SiteHotel, SiteRooms } from '@vento/shared'
import {
  call,
  early,
  failed,
  focusOn,
  mine,
  Offline,
  type Problem,
  REACH,
  root,
  scrollToPart,
  show,
  swap,
  uuidv7,
} from './api'
import { showBooked } from './booking-page'
import {
  type CalendarView,
  type Dates,
  LIMITS,
  type Lookup,
  pick,
  renderCalendar,
  type Stay,
  shortBy,
} from './calendar'
import {
  type Choice,
  type Field,
  offered,
  type Picked,
  payFor,
  problems,
  renderDetails,
  renderOptions,
  renderTwin,
  splitName,
  submitLabel,
} from './details'
import {
  addDays,
  addMonths,
  cover,
  esc,
  monthWords,
  renderNotOpen,
  renderOff,
  tel,
  whatsapp,
} from './html'
import { cheapestText, mealsIn, planOf, priceFor, type RoomsView, renderRooms } from './rooms'

let slug = ''
let hotel: SiteHotel
let stay: Stay
let side: Dates['side'] = 'in'
let month = ''
const months = new Map<string, SiteCalendar>()
let types: SiteCalendar['roomTypes'] = []
let rooms: SiteRooms | null = null
let loading = false
let monthLoading = false
let guestsOpen = false
let error = ''
let notice = ''
let meal = ''
let plans: Record<string, string> = {}
const shots: Record<string, number> = {}
let picked: Picked | null = null
let choice: Choice = 'free'
let idempotencyKey = ''
let sending = false

// Stage 4 brick 8: the booking assistant's link says which chat it came from (kept for the whole
// visit, so the booking counts for WhatsApp or Instagram) and may name a room and plan to open on.
const opened = new URLSearchParams(window.location.search)
const fromChat = {
  ...(opened.get('channel') === 'whatsapp' || opened.get('channel') === 'instagram'
    ? { channel: opened.get('channel') }
    : {}),
  ...(/^[A-Za-z0-9_-]{12}$/.test(opened.get('chat') ?? '') ? { chat: opened.get('chat') } : {}),
}
let inLink = { room: opened.get('room'), plan: opened.get('plan') }

const site = (rest = '') => `${encodeURIComponent(slug)}${rest}`
const party = () => `adults=${stay.adults}&children=${stay.children}`
const keyOf = (m: string) => `${m}|${party()}`
const dates = (): Dates => ({ arrival: stay.arrival, departure: stay.departure, side })

const look: Lookup = (date) => {
  const loaded = months.get(keyOf(date.slice(0, 7)))
  if (date < hotel.firstArrival || date > hotel.lastArrival) return null
  return loaded?.days.find((day) => day.date === date)
}

// --- The address ------------------------------------------------------------------------------------

function readAddress() {
  const query = new URLSearchParams(window.location.search)
  const date = (key: string) => {
    const value = query.get(key) ?? ''
    return /^\d{4}-\d\d-\d\d$/.test(value) ? value : null
  }
  const count = (key: keyof typeof LIMITS, fallback: number) => {
    const [low, high] = LIMITS[key]
    const value = Number(query.get(key) ?? fallback)
    return Number.isInteger(value) ? Math.min(high, Math.max(low, value)) : fallback
  }
  const arrival = date('in')
  const departure = date('out')
  stay = {
    arrival,
    departure: arrival && departure && departure > arrival ? departure : null,
    adults: count('adults', 2),
    children: count('children', 0),
    rooms: count('rooms', 1),
  }
  side = stay.arrival && !stay.departure ? 'out' : 'in'
}

function address(step?: string) {
  const query = new URLSearchParams({
    ...(stay.arrival ? { in: stay.arrival } : {}),
    ...(stay.departure ? { out: stay.departure } : {}),
    adults: String(stay.adults),
    children: String(stay.children),
    rooms: String(stay.rooms),
    ...(step ? { step } : {}),
  })
  return `${window.location.pathname}?${query}`
}

const keepAddress = () => history.replaceState(history.state, '', address())

// --- Drawing ----------------------------------------------------------------------------------------

const roomsView = (): RoomsView => ({
  stay,
  types,
  rooms,
  loading,
  meal,
  plans,
  shots,
  notice,
})

const calendarView = (): CalendarView => ({
  dates: dates(),
  stay,
  month,
  first: hotel.firstArrival,
  last: hotel.lastArrival,
  look,
  guestsOpen,
  loading: monthLoading,
  error,
  tooMany: months.get(keyOf(month))?.roomForParty === false,
  fromText: cheapestText(roomsView()),
  showsPrices: Boolean(months.get(keyOf(month))?.fromText),
  hasLowest: Boolean(months.get(keyOf(month))?.days.some((day) => day.lowest)),
})

const drawCalendar = () => {
  swap('cal', renderCalendar(calendarView()))
  oneTabStop()
}
const drawRooms = () => swap('rooms', renderRooms(roomsView()))

// One day in the tab order (the arrows move between the rest), as a date grid should be.
function oneTabStop() {
  const days = [...root.querySelectorAll<HTMLButtonElement>('#days button')]
  const first =
    days.find((day) => day === document.activeElement) ??
    days.find((day) => day.ariaPressed === 'true') ??
    days.find((day) => !day.disabled)
  if (first) first.tabIndex = 0
}

function line(): string {
  const now = months.get(keyOf(hotel.firstArrival.slice(0, 7))) ?? months.get(keyOf(month))
  const [name] = monthWords(now?.month ?? month).split(' ')
  const from = now?.fromText ? `Rooms from ${now.fromText} a night in ${name}, taxes included.` : ''
  return `${from}${now?.payOnArrival ? ' Reserve today and pay when you arrive.' : ''}`
}

function facts(): string {
  const contact = [
    hotel.phone ? `<a href="${tel(hotel.phone)}">${esc(hotel.phone)}</a>` : '',
    hotel.whatsapp
      ? `<a href="${whatsapp(hotel.whatsapp)}" target="_blank" rel="noopener">WhatsApp</a>`
      : '',
  ].filter(Boolean)
  const rows: [string, string][] = [
    ['Check-in', `From ${esc(hotel.checkInTime)}, check-out by ${esc(hotel.checkOutTime)}`],
    ['Cancelling', esc(hotel.cancellationText)],
    ['Where', esc(hotel.address ?? '')],
    ['Questions?', contact.join(' · ')],
  ]
  return `<footer class="wide"><dl class="facts">${rows
    .filter(([, words]) => words)
    .map(([title, words]) => `<div><dt>${title}</dt><dd>${words}</dd></div>`)
    .join('')}</dl></footer>`
}

function drawHome(top = true) {
  const call_ = hotel.phone ? `<a href="${tel(hotel.phone)}">Call the hotel</a>` : ''
  show(
    `<div class="hero"><div class="heroimg">${cover(hotel.coverPhoto)}</div>
<header class="wide top"><span class="brand">Book direct</span>${call_}</header>
<div class="wide herorow"><div class="herotext"><h1>${esc(hotel.name)}</h1><p>${esc(line())}</p></div>${renderCalendar(calendarView())}</div></div>
${renderRooms(roomsView())}${facts()}`,
    `${hotel.name} · Book a room`,
    top,
  )
  oneTabStop()
}

// --- Loading ----------------------------------------------------------------------------------------

async function loadMonth(m: string): Promise<void> {
  const key = keyOf(m)
  if (months.has(key) || m < hotel.firstArrival.slice(0, 7) || m > hotel.lastArrival.slice(0, 7)) {
    return
  }
  const loaded = await call<SiteCalendar>(site(`/calendar?month=${m}&${party()}`))
  months.set(key, loaded)
}

async function showMonth(m: string) {
  month = m
  monthLoading = !months.has(keyOf(m))
  drawCalendar()
  if (!monthLoading) return showTypes()
  try {
    await loadMonth(m)
    error = ''
  } catch (problem) {
    error = problem instanceof Offline ? REACH : (problem as Problem).message
  }
  if (month !== m) return
  monthLoading = false
  drawCalendar()
  showTypes()
}

// Before dates are picked, the rooms' "from" prices are the month's on screen.
function showTypes() {
  types = months.get(keyOf(month))?.roomTypes ?? types
  if (!rooms && !loading) drawRooms()
}

let asked = 0
// The rooms for the dates picked. A later pick wins over a slower earlier answer.
async function loadRooms(): Promise<void> {
  const mine = ++asked
  if (!stay.arrival || !stay.departure) {
    rooms = null
    loading = false
    return
  }
  // The last answer is for another stay: its prices can't be chosen while the new ones load.
  rooms = null
  loading = true
  try {
    const found = await call<SiteRooms>(
      site(`/rooms?arrival=${stay.arrival}&departure=${stay.departure}&${party()}`),
    )
    if (mine !== asked) return
    rooms = found
    const meals = mealsIn(found)
    if (!meals.includes(meal)) meal = meals[0] ?? ''
    error = ''
  } catch (problem) {
    if (mine !== asked) return
    rooms = null
    // Dates the site doesn't take: back to picking, saying why.
    if (!(problem instanceof Offline)) stay = { ...stay, departure: null }
    side = stay.departure ? 'in' : 'out'
    error = problem instanceof Offline ? REACH : (problem as Problem).message
  }
  loading = false
}

// After any change to the stay: the parts already known at once, then the prices.
async function changed() {
  keepAddress()
  notice = ''
  const mine = loadRooms()
  drawCalendar()
  drawRooms()
  await mine
  if (loading || !document.getElementById('cal')) return
  drawCalendar()
  drawRooms()
}

function setStay(next: Partial<Stay>) {
  stay = { ...stay, ...next }
  void changed()
}

// --- What the guest does ------------------------------------------------------------------------------

function step(key: keyof typeof LIMITS, by: number) {
  const [low, high] = LIMITS[key]
  const value = Math.min(high, Math.max(low, stay[key] + by))
  if (value === stay[key]) return
  if (key === 'rooms') {
    // Every room's price for one to four rooms is already here.
    stay = { ...stay, rooms: value }
    keepAddress()
    drawCalendar()
    drawRooms()
    return
  }
  setStay({ [key]: value })
  // Another party may cost another price each night.
  void showMonth(month)
}

function toCalendar(next: Dates['side']) {
  side = next
  drawCalendar()
  scrollToPart('cal', '')
  focusOn(root.querySelector<HTMLElement>(`[data-act=${next}]`))
}

const ACTIONS: Record<string, (el: HTMLElement) => void> = {
  day: (el) => {
    const next = pick(dates(), el.dataset.k ?? '', look)
    side = next.side
    guestsOpen = false
    setStay({ arrival: next.arrival, departure: next.departure })
  },
  in: () => toCalendar(stay.arrival && !stay.departure ? 'out' : 'in'),
  out: () => toCalendar(stay.arrival ? 'out' : 'in'),
  month: (el) => void showMonth(addMonths(month, Number(el.dataset.by))),
  guests: () => {
    guestsOpen = !guestsOpen
    drawCalendar()
  },
  'change-guests': () => {
    guestsOpen = true
    drawCalendar()
    scrollToPart('cal', '')
    focusOn(root.querySelector<HTMLElement>('[data-act=guests]'))
  },
  step: (el) => step(el.dataset.key as keyof typeof LIMITS, Number(el.dataset.by)),
  nights: (el) => {
    if (!stay.arrival) return
    side = 'in'
    setStay({ departure: addDays(stay.arrival, Number(el.dataset.nights)) })
  },
  'set-rooms': (el) => setStay({ rooms: Number(el.dataset.rooms) }),
  rooms: () => {
    // The last try didn't reach the hotel: ask again.
    if (!rooms && !loading) void changed()
    scrollToPart('rooms', 'rooms-h')
  },
  shot: (el) => {
    const id = el.dataset.type ?? ''
    const all = [...(rooms?.roomTypes ?? []), ...types].find((t) => t.roomTypeId === id)?.photos
    if (!all?.length) return
    shots[id] = ((shots[id] ?? 0) + Number(el.dataset.by) + all.length) % all.length
    drawRooms()
  },
  choose: (el) => {
    const type = rooms?.roomTypes.find((t) => t.roomTypeId === el.dataset.type)
    const plan = type && planOf(type, meal, plans[type.roomTypeId])
    if (type && plan) goDetails({ type, plan })
  },
  back: () => history.back(),
  another: (el) => {
    const form = el.closest('form')
    if (form) void confirm(form, true)
  },
}

function goDetails(next: Picked, replace = false) {
  picked = next
  choice = (rooms && offered(rooms.reserve, next.plan)[0]) || 'guarantee'
  // One key per details form: a double tap or a retry returns the same booking.
  idempotencyKey = uuidv7()
  if (replace) history.replaceState(null, '', address('details'))
  else history.pushState(null, '', address('details'))
  drawDetails()
}

function drawDetails() {
  if (!picked || !rooms) return
  show(
    renderDetails(hotel.name, stay, picked, rooms.reserve, choice),
    `Your details · ${hotel.name}`,
  )
}

const price = () => (picked ? priceFor(picked.plan, stay.rooms) : undefined)

function choose(next: Choice) {
  choice = next
  if (!picked || !rooms) return
  const pay = price()?.pay ?? null
  swap(
    'options',
    renderOptions(rooms.reserve, picked.plan, choice, {
      totalText: price()?.totalText ?? '',
      pay,
    }),
  )
  const submit = root.querySelector('[data-submit]')
  if (submit) submit.textContent = submitLabel(payFor(pay, choice))
}

const FIELDS: Field[] = ['name', 'phone', 'email']

// Marks what's wrong beside each field; true when nothing is.
function check(form: HTMLFormElement, focus: boolean): boolean {
  const values = new FormData(form)
  const of = (key: Field) => String(values.get(key) ?? '')
  const found = problems({ name: of('name'), phone: of('phone'), email: of('email') })
  for (const key of FIELDS) {
    const input = document.getElementById(key)
    const words = document.getElementById(`${key}-e`)
    if (found[key]) input?.setAttribute('aria-invalid', 'true')
    else input?.removeAttribute('aria-invalid')
    if (words) words.textContent = found[key] ?? ''
  }
  const first = FIELDS.find((key) => found[key])
  if (first && focus) document.getElementById(first)?.focus()
  return !first
}

async function confirm(form: HTMLFormElement, another = false) {
  // Enter pressed twice, or a tap while the first is on its way: one booking.
  if (sending) return
  if (!picked || !check(form, true)) {
    // From here on each message clears as soon as it's fixed.
    form.dataset.tried = '1'
    return
  }
  const values = new FormData(form)
  const text = (key: string) => String(values.get(key) ?? '').trim()
  const button = form.querySelector<HTMLButtonElement>('[data-submit]')
  const words = button?.textContent ?? ''
  const say = (message: string) => {
    const place = root.querySelector('#confirm-error')
    if (place) place.textContent = message
  }
  say('')
  sending = true
  if (button) {
    button.disabled = true
    button.textContent = 'One moment…'
  }
  try {
    const { roomTypeId } = picked.type
    const booking = await call<SiteConfirmed>(site('/confirm'), {
      idempotencyKey,
      roomTypeId,
      ratePlanId: picked.plan.ratePlanId,
      ...stay,
      reserve: choice,
      ...splitName(text('name')),
      phone: text('phone'),
      email: text('email'),
      note: text('note'),
      website: text('website'),
      ...fromChat,
      another,
      mine: mine(),
    })
    mine(booking.manageToken)
    // Paid now: on to Paystack's page, which sends the guest back to the booking's own page.
    if (booking.checkoutUrl) {
      window.location.assign(booking.checkoutUrl)
      return
    }
    booked = true
    showBooked(booking)
  } catch (problem) {
    const { code = '', message } = problem as Problem
    if (['SOLD_OUT', 'RATE_GONE', 'GUARANTEE_NEEDED'].includes(code)) {
      picked = null
      history.replaceState(null, '', address())
      // What was free may not be any more: every price again.
      months.clear()
      await Promise.all([loadMonth(month).catch(() => undefined), loadRooms()])
      notice = message
      drawHome()
      scrollToPart('rooms', 'rooms-h')
      return
    }
    // Same key on the next try: if it did book, the same booking comes back.
    say(problem instanceof Offline ? REACH : message)
    const place = document.getElementById('confirm-error')
    if (code === 'ALREADY_BOOKED' && place) {
      place.innerHTML = renderTwin(problem as Problem)
      place.scrollIntoView({ block: 'center' })
    }
    if (button) {
      button.disabled = false
      button.textContent = words
    }
  } finally {
    sending = false
  }
}

// Once booked, the page belongs to the booking (booking-page.ts).
let booked = false

function listen() {
  root.addEventListener('click', (event) => {
    if (booked) return
    const el = (event.target as Element).closest<HTMLElement>('[data-act]')
    if (el && !(el as HTMLButtonElement).disabled) ACTIONS[el.dataset.act ?? '']?.(el)
  })
  root.addEventListener('change', (event) => {
    const el = event.target as HTMLInputElement
    if (el.name === 'reserve') choose(el.value === 'free' ? 'free' : 'guarantee')
    else if (el.dataset.meal !== undefined) meal = el.checked ? el.dataset.meal : ''
    else if (el.dataset.meals !== undefined) meal = el.value
    else if (el.dataset.rate) plans = { ...plans, [el.dataset.rate]: el.value }
    else return
    if (el.name === 'reserve') return
    drawRooms()
    drawCalendar()
  })
  root.addEventListener('input', (event) => {
    const form = (event.target as HTMLInputElement).form
    if (form?.dataset.tried) check(form, false)
  })
  root.addEventListener('submit', (event) => {
    event.preventDefault()
    void confirm(event.target as HTMLFormElement)
  })
  root.addEventListener('keydown', (event) => void moveDay(event))
  root.addEventListener('mouseover', previewStay)
  window.addEventListener('popstate', () => {
    if (booked) window.location.reload()
    else void route()
  })
}

const MOVES: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
}

// The arrow keys move between days, skipping the ones that can't be picked, and on into the next or
// previous month.
async function moveDay(event: KeyboardEvent) {
  const from = (event.target as HTMLElement).closest<HTMLElement>('#days button')
  const by = MOVES[event.key]
  if (!from || !by) return
  event.preventDefault()
  let turned = false
  for (let date = addDays(from.dataset.k ?? '', by); ; date = addDays(date, by)) {
    if (date < hotel.firstArrival || date > hotel.lastArrival) return
    if (!date.startsWith(month)) {
      // One month on per press, however full it is.
      if (turned) return
      turned = true
      await showMonth(date.slice(0, 7))
    }
    const next = root.querySelector<HTMLButtonElement>(`#days [data-k="${date}"]`)
    if (!next) return
    if (next.disabled) continue
    for (const day of root.querySelectorAll<HTMLElement>('#days button')) day.tabIndex = -1
    next.tabIndex = 0
    next.focus()
    return
  }
}

// Before the leaving day is picked, the nights up to the pointer are shaded.
function previewStay(event: Event) {
  if (!stay.arrival || stay.departure) return
  const over = (event.target as Element).closest<HTMLElement>('#days button')?.dataset.k ?? ''
  for (const day of root.querySelectorAll<HTMLElement>('#days button')) {
    const date = day.dataset.k ?? ''
    day.parentElement?.classList.toggle('band', date > stay.arrival && date <= over)
  }
}

// --- Opening ------------------------------------------------------------------------------------------

async function route() {
  readAddress()
  const at = new URLSearchParams(window.location.search).get('step')
  if (at === 'details' && picked && rooms) return drawDetails()
  // An old link's dates may be gone: open where the guest can still book.
  const wanted = stay.arrival ?? ''
  month = (
    wanted >= hotel.firstArrival && wanted <= hotel.lastArrival ? wanted : hotel.firstArrival
  ).slice(0, 7)
  await Promise.all([loadMonth(month).catch(() => undefined), loadRooms()])
  types = months.get(keyOf(month))?.roomTypes ?? types
  if (at === 'details') history.replaceState(null, '', address())
  // The chat link's room and plan, once: straight to the details when it can still be booked.
  const type = rooms?.roomTypes.find((t) => t.roomTypeId === inLink.room && !t.unavailable)
  const plan = type?.plans.find((p) => p.ratePlanId === inLink.plan && !p.blocked)
  inLink = { room: null, plan: null }
  if (type && plan && type.left > 0) return goDetails({ type, plan }, true)
  drawHome()
  if (rooms && !shortBy(dates(), look)) scrollToPart('rooms', 'rooms-h')
}

export async function openHome(name: string): Promise<void> {
  slug = name
  root.setAttribute('aria-busy', 'true')
  try {
    const [loaded, calendar] = await Promise.all([
      early<SiteHotel>(0, site()),
      early<SiteCalendar>(1, site('/calendar')).catch((problem) => {
        if ((problem as Problem).code === 'SITE_NOT_OPEN') return null
        throw problem
      }),
    ])
    hotel = loaded
    if (!calendar) return show(renderNotOpen(hotel), hotel.name)
    readAddress()
    // Asked for two adults, the page's own start; another party asks again.
    months.set(`${calendar.month}|adults=2&children=0`, calendar)
    types = calendar.roomTypes
  } catch (problem) {
    if (problem instanceof Offline) return failed(() => void openHome(name))
    const { message } = problem as Problem
    show(renderOff(message), message)
    return
  }
  listen()
  await route()
}
