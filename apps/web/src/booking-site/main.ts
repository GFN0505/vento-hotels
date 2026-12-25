// The booking site (Stage 4 brick 1): the page at /book/<slug> (book.html) and the manage link at
// /book/manage/<token>. Four steps on one page (dates → rooms → details → done), each kept in the
// address so the phone's Back button works. No sign-in, no app, no service worker; the server
// prices everything, so nothing here does money maths.
import type { SiteBooking, SiteConfirmed, SiteHotel, SiteRooms } from '@vento/shared'
import './book.css'
import {
  addDays,
  confirmLabel,
  type Picked,
  payLines,
  renderChecking,
  renderCheckout,
  renderDone,
  renderFailed,
  renderManage,
  renderOff,
  renderRooms,
  renderSearch,
  type Search,
} from './render'
import { type Choice, offered, payFor } from './reserve'
import { liveTransfer, renderSaidPaid, renderTransfer } from './transfer'

declare global {
  interface Window {
    __booking?: Promise<Response | null>
  }
}

const root = document.getElementById('book') as HTMLElement
const [, , first = '', second = ''] = window.location.pathname.split('/')
const managing = first === 'manage'
const slug = first

type Problem = { message: string; code?: string }
class Offline extends Error {}

async function json<T>(response: Response | null): Promise<T> {
  if (!response) throw new Offline()
  const body = (await response.json().catch(() => null)) as (T & Problem) | null
  if (!response.ok) {
    if (response.status >= 500 || !body) throw new Offline()
    throw body
  }
  return body as T
}

const call = <T>(path: string, init?: RequestInit) =>
  fetch(`/api/book/${path}`, init)
    .catch(() => null)
    .then((response) => json<T>(response))

function show(html: string, title: string) {
  root.innerHTML = html
  document.title = title
  root.removeAttribute('aria-busy')
  // The new step's heading takes focus, so a screen reader hears where the guest is.
  const heading = root.querySelector<HTMLElement>('h1')
  if (heading) {
    heading.tabIndex = -1
    heading.focus({ preventScroll: true })
  }
  window.scrollTo({ top: 0 })
}

function failed(retry: () => void) {
  show(renderFailed(), "Couldn't load")
  root.querySelector('[data-retry]')?.addEventListener('click', retry)
}

// --- The booking flow -------------------------------------------------------------------------------

let hotel: SiteHotel
let rooms: SiteRooms | null = null
let picked: Picked | null = null
let roomsWanted = 1
let choice: Choice = 'free'
let idempotencyKey = ''

// Stage 4 brick 8: the booking assistant's link says which chat it came from (kept for the whole
// visit, so the booking counts for WhatsApp or Instagram) and may name a room and plan to open on.
const opened = new URLSearchParams(window.location.search)
const fromChat = {
  ...(opened.get('channel') === 'whatsapp' || opened.get('channel') === 'instagram'
    ? { channel: opened.get('channel') }
    : {}),
  ...(/^[A-Za-z0-9_-]{12}$/.test(opened.get('chat') ?? '') ? { chat: opened.get('chat') } : {}),
}
let chosenInLink: { room: string; plan: string } | null =
  opened.get('room') && opened.get('plan')
    ? { room: opened.get('room') ?? '', plan: opened.get('plan') ?? '' }
    : null

function searchFromAddress(): Search {
  const query = new URLSearchParams(window.location.search)
  const arrival = query.get('in') ?? hotel.firstArrival
  const number = (key: string, fallback: number) => {
    const value = Number(query.get(key))
    return Number.isInteger(value) && value >= 0 ? value : fallback
  }
  return {
    arrival,
    departure: query.get('out') ?? addDays(arrival, 1),
    adults: Math.max(1, number('adults', 2)),
    children: number('children', 0),
  }
}

function addressFor(search: Search, step: string) {
  const query = new URLSearchParams({
    in: search.arrival,
    out: search.departure,
    adults: String(search.adults),
    children: String(search.children),
    step,
  })
  return `${window.location.pathname}?${query}`
}

function go(step: 'dates' | 'rooms' | 'details', search: Search, replace = false) {
  const url = addressFor(search, step)
  if (replace) history.replaceState({ step }, '', url)
  else history.pushState({ step }, '', url)
  void route()
}

function showSearch(search: Search, error = '') {
  show(renderSearch(hotel, search, error), `${hotel.name} · Book a room`)
  root.querySelector<HTMLFormElement>('[data-search]')?.addEventListener('submit', (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget as HTMLFormElement)
    const next: Search = {
      arrival: String(form.get('arrival') ?? ''),
      departure: String(form.get('departure') ?? ''),
      adults: Number(form.get('adults') ?? 1),
      children: Number(form.get('children') ?? 0),
    }
    if (!next.arrival || !next.departure) {
      showSearch(next, 'Pick your check-in and check-out dates.')
      return
    }
    go('rooms', next)
  })
}

function pick(next: Picked) {
  picked = next
  roomsWanted = 1
  choice = (rooms && offered(rooms.reserve, next.plan)[0]) || 'guarantee'
  // One key per details form: a double tap or a retry returns the same booking.
  idempotencyKey = uuidv7()
}

async function showRooms(search: Search, notice = '') {
  root.setAttribute('aria-busy', 'true')
  const query = new URLSearchParams({
    arrival: search.arrival,
    departure: search.departure,
    adults: String(search.adults),
    children: String(search.children),
  })
  try {
    rooms = await call<SiteRooms>(`${encodeURIComponent(slug)}/rooms?${query}`)
  } catch (error) {
    if (error instanceof Offline) return failed(() => void showRooms(search, notice))
    // Dates the site doesn't take: back to the dates, saying why.
    showSearch(search, (error as Problem).message)
    return
  }
  // The link's room and plan, once: straight to the details when it can still be booked.
  const inLink = chosenInLink
  chosenInLink = null
  const linkType = rooms.roomTypes.find((t) => t.roomTypeId === inLink?.room && !t.unavailable)
  const linkPlan = linkType?.plans.find((p) => p.ratePlanId === inLink?.plan && !p.blocked)
  if (linkType && linkPlan && linkType.left > 0) {
    pick({ roomType: linkType, plan: linkPlan })
    go('details', search, true)
    return
  }
  show(renderRooms(hotel, rooms, search, notice), `Rooms · ${hotel.name}`)
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-change]')) {
    button.addEventListener('click', () => go('dates', search))
  }
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-book]')) {
    button.addEventListener('click', () => {
      const roomType = rooms?.roomTypes.find((t) => t.roomTypeId === button.dataset.book)
      const plan = roomType?.plans.find((p) => p.ratePlanId === button.dataset.plan)
      if (!roomType || !plan) return
      pick({ roomType, plan })
      go('details', search)
    })
  }
}

function showCheckout(search: Search, error = '', values?: FormData) {
  if (!picked || !rooms) return go('rooms', search, true)
  const chosen = picked
  const view = rooms.reserve
  show(
    renderCheckout(hotel, chosen, search, roomsWanted, error, { view, choice }),
    `Your details · ${hotel.name}`,
  )
  const form = root.querySelector<HTMLFormElement>('[data-confirm]')
  if (!form) return
  if (values) {
    for (const [key, value] of values) {
      if (key === 'reserve') continue
      const field = form.elements.namedItem(key)
      if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
        field.value = String(value)
      }
    }
  }
  root.querySelector('[data-back]')?.addEventListener('click', () => history.back())
  const roomsField = root.querySelector<HTMLSelectElement>('[data-rooms]')
  const redraw = () => {
    const total = chosen.plan.byRooms.find((r) => r.rooms === roomsWanted)
    const shown = root.querySelector('[data-total]')
    if (shown && total) shown.textContent = total.totalText
    // What's paid now follows the rooms (Stage 4 brick 2) and the choice (decision 0056).
    const now = payFor(total?.pay ?? null, choice)
    const pay = root.querySelector('[data-pay]')
    if (pay) pay.innerHTML = payLines(now, chosen.plan.nonRefundable)
    const submit = root.querySelector('[data-submit]')
    if (submit) submit.textContent = confirmLabel(now)
    const price = root.querySelector('[data-price=guarantee]')
    if (price && total?.pay) price.textContent = `${total.pay.nowText} now`
  }
  roomsField?.addEventListener('change', () => {
    roomsWanted = Number(roomsField.value)
    redraw()
  })
  for (const radio of root.querySelectorAll<HTMLInputElement>('[name=reserve]')) {
    radio.addEventListener('change', () => {
      choice = radio.value === 'free' ? 'free' : 'guarantee'
      redraw()
    })
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    void confirm(search, form)
  })
}

async function confirm(search: Search, form: HTMLFormElement) {
  if (!picked) return
  const values = new FormData(form)
  const text = (key: string) => String(values.get(key) ?? '').trim()
  const missing = !text('firstName')
    ? 'Enter your first name'
    : !text('lastName')
      ? 'Enter your last name'
      : text('phone').replace(/\D/g, '').length < 7
        ? 'Enter your phone number'
        : ''
  const errorLine = root.querySelector('#confirm-error')
  if (missing) {
    if (errorLine) errorLine.textContent = missing
    return
  }
  const button = form.querySelector<HTMLButtonElement>('button[type=submit]')
  if (button) {
    button.disabled = true
    button.textContent = 'Booking…'
  }
  try {
    const booking = await call<SiteConfirmed>(`${encodeURIComponent(slug)}/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        idempotencyKey,
        roomTypeId: picked.roomType.roomTypeId,
        ratePlanId: picked.plan.ratePlanId,
        ...search,
        rooms: roomsWanted,
        reserve: choice,
        firstName: text('firstName'),
        lastName: text('lastName'),
        phone: text('phone'),
        email: text('email'),
        arrivalTime: text('arrivalTime'),
        note: text('note'),
        website: text('website'),
        ...fromChat,
      }),
    })
    const manage = `/book/manage/${booking.manageToken}`
    // Paid now: on to Paystack's page, which sends the guest back to the booking's own page.
    if (booking.checkoutUrl) {
      if (button) button.textContent = 'Opening Paystack…'
      window.location.assign(booking.checkoutUrl)
      return
    }
    history.replaceState({ step: 'done' }, '', `${window.location.pathname}?step=done`)
    showDone(booking, manage)
  } catch (error) {
    if (error instanceof Offline) {
      // Same key on the next try: if it did book, the same booking comes back.
      showCheckout(search, "Couldn't reach the hotel. Check your connection and try again.", values)
      return
    }
    const problem = error as Problem
    if (['SOLD_OUT', 'RATE_GONE', 'GUARANTEE_NEEDED'].includes(problem.code ?? '')) {
      picked = null
      history.replaceState({ step: 'rooms' }, '', addressFor(search, 'rooms'))
      await showRooms(search, problem.message)
      return
    }
    showCheckout(search, problem.message, values)
  }
}

// Step 4: booked, or (decision 0055) almost done while the hotel waits for the guest's transfer.
function showDone(booking: SiteBooking, manage: string) {
  const transfer = liveTransfer(booking)
  show(
    transfer
      ? renderTransfer(booking, transfer, { manageHref: manage })
      : renderDone(booking, manage),
    `${transfer?.status === 'awaiting' ? 'Almost done' : 'Booked'} · ${booking.number}`,
  )
  bindTransfer(booking, (next) => showDone(next, manage))
}

async function route() {
  const search = searchFromAddress()
  const step = new URLSearchParams(window.location.search).get('step')
  if (step === 'rooms') return showRooms(search)
  if (step === 'details' && picked) return showCheckout(search)
  if (step === 'details' || step === 'done') return go('rooms', search, true)
  showSearch(search)
}

async function startBooking(firstTry: boolean) {
  root.setAttribute('aria-busy', 'true')
  try {
    const started = firstTry ? window.__booking : undefined
    hotel = await json<SiteHotel>(
      (await started) ?? (await fetch(`/api/book/${encodeURIComponent(slug)}`).catch(() => null)),
    )
  } catch (error) {
    if (error instanceof Offline) return failed(() => void startBooking(false))
    show(renderOff((error as Problem).message), (error as Problem).message)
    return
  }
  window.addEventListener('popstate', () => void route())
  await route()
}

// --- Manage booking -----------------------------------------------------------------------------------

async function showManage(
  firstTry: boolean,
  booking?: SiteBooking,
  confirming = false,
  error = '',
) {
  let shown = booking
  if (!shown) {
    root.setAttribute('aria-busy', 'true')
    try {
      const started = firstTry ? window.__booking : undefined
      shown = await json<SiteBooking>(
        (await started) ??
          (await fetch(`/api/book/manage/${encodeURIComponent(second)}`).catch(() => null)),
      )
    } catch (problem) {
      if (problem instanceof Offline) return failed(() => void showManage(false))
      show(renderOff((problem as Problem).message), "Booking isn't available")
      return
    }
  }
  const current = shown
  if (current.payment?.status === 'paid' && returning) {
    // Back from Paystack and paid: the done page, once (a refresh shows the booking).
    returning = false
    history.replaceState(null, '', window.location.pathname)
    show(renderDone(current, window.location.pathname), `Booked · ${current.number}`)
    return
  }
  const transfer = liveTransfer(current)
  show(
    transfer
      ? renderTransfer(current, transfer, { confirming, error })
      : renderManage(current, confirming, error),
    `Booking ${current.number}`,
  )
  bindTransfer(current, (next) => void showManage(false, next))
  root.querySelector('[data-pay-again]')?.addEventListener('click', (event) => {
    void payAgain(current, event.currentTarget as HTMLButtonElement)
  })
  root.querySelector('[data-demo-pay]')?.addEventListener('click', (event) => {
    void demoPay(current, event.currentTarget as HTMLButtonElement)
  })
  root.querySelector<HTMLFormElement>('[data-coming]')?.addEventListener('submit', (event) => {
    event.preventDefault()
    void coming(current, event.currentTarget as HTMLFormElement)
  })
  root
    .querySelector('[data-cancel]')
    ?.addEventListener('click', () => void showManage(false, current, true))
  root
    .querySelector('[data-cancel-no]')
    ?.addEventListener('click', () => void showManage(false, current, false))
  root.querySelector('[data-cancel-yes]')?.addEventListener('click', async (event) => {
    ;(event.currentTarget as HTMLButtonElement).disabled = true
    try {
      const cancelled = await call<SiteBooking>(`manage/${encodeURIComponent(second)}/cancel`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        // The charge the guest just read: the server refuses if it's no longer that.
        body: JSON.stringify({ charge: current.cancelCharge?.amount }),
      })
      await showManage(false, cancelled)
    } catch (problem) {
      const changed = (problem as Problem).code === 'CHARGE_CHANGED'
      await showManage(false, changed ? undefined : current, false, reachMessage(problem))
    }
  })
}

// "I'm still coming" (decision 0056): the room is held past the time picked.
async function coming(current: SiteBooking, form: HTMLFormElement) {
  const time = String(new FormData(form).get('time') ?? '')
  form.querySelector('button')?.setAttribute('disabled', '')
  try {
    await showManage(false, await manageCall('coming', { time }))
  } catch (problem) {
    await showManage(
      false,
      problem instanceof Offline ? current : undefined,
      false,
      reachMessage(problem),
    )
  }
}

const manageCall = (action: string, body: Record<string, string> = {}) =>
  call<SiteConfirmed>(`manage/${encodeURIComponent(second)}/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

const reachMessage = (problem: unknown) =>
  problem instanceof Offline
    ? "Couldn't reach the hotel. Check your connection and try again."
    : (problem as Problem).message

// Paystack's callback brings the guest back with ?paying=1 (Stage 4 brick 2).
let returning = new URLSearchParams(window.location.search).has('paying')

// Back from Paystack: Verify now, then every few seconds for a while; the server's job and the
// webhook record the payment anyway, so a guest who leaves loses nothing.
async function checkPayment() {
  show(renderChecking(), 'Checking your payment…')
  let booking: SiteBooking | undefined
  for (let tries = 0; tries < 10; tries++) {
    try {
      booking = await manageCall('check')
    } catch (problem) {
      if (problem instanceof Offline) return failed(() => void checkPayment())
      show(renderOff((problem as Problem).message), "Booking isn't available")
      return
    }
    const pay = booking.payment
    if (pay?.status !== 'awaiting' || pay.checkout !== 'waiting' || pay.demo) break
    await new Promise((done) => setTimeout(done, 3000))
  }
  await showManage(false, booking)
}

async function payAgain(current: SiteBooking, button: HTMLButtonElement) {
  button.disabled = true
  try {
    const again = await manageCall('pay')
    if (again.checkoutUrl) window.location.assign(again.checkoutUrl)
    else await showManage(false, again)
  } catch (problem) {
    await showManage(
      false,
      (problem as Problem).code === 'HOLD_OVER' ? undefined : current,
      false,
      reachMessage(problem),
    )
  }
}

async function demoPay(current: SiteBooking, button: HTMLButtonElement) {
  button.disabled = true
  try {
    returning = true
    await showManage(false, await manageCall('demo-pay'))
  } catch (problem) {
    await showManage(false, current, false, reachMessage(problem))
  }
}

// --- Pay by transfer (decision 0055) ------------------------------------------------------------------

let watch = 0
let recheck: (() => void) | null = null

// Copy buttons, "I've paid", and while awaiting a re-read every 30 seconds the page is visible, so
// the guest sees the hotel confirm (or the hold end) without reloading. Redraws only on a change.
function bindTransfer(booking: SiteBooking, redraw: (next: SiteBooking) => void) {
  window.clearTimeout(watch)
  recheck = null
  const transfer = booking.transfer
  if (transfer?.status !== 'awaiting') return
  const token = encodeURIComponent(booking.manageToken)
  let shown = booking
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
    button.addEventListener('click', () => void copy(button))
  }
  root.querySelector<HTMLElement>('[data-paid]')?.addEventListener('click', (event) => {
    const action = event.currentTarget as HTMLElement
    if (action.getAttribute('aria-disabled')) return
    // A link opens the hotel's WhatsApp in a new tab as usual; the desk is told either way.
    action.setAttribute('aria-disabled', 'true')
    if (action instanceof HTMLButtonElement) action.disabled = true
    void call<SiteBooking>(`manage/${token}/paid`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
      .then((next) => {
        shown = next
        const box = root.querySelector('[data-paid-box]')
        if (box && next.transfer) box.innerHTML = renderSaidPaid(next.transfer)
      })
      .catch((problem) => {
        action.removeAttribute('aria-disabled')
        if (action instanceof HTMLButtonElement) action.disabled = false
        const line = root.querySelector('#transfer-error')
        if (line) line.textContent = reachMessage(problem)
      })
  })
  const tick = async () => {
    if (document.visibilityState === 'visible') {
      const next = await call<SiteBooking>(`manage/${token}`).catch(() => null)
      if (next && (next.status !== shown.status || next.transfer?.status !== transfer.status)) {
        redraw(next)
        return
      }
    }
    window.clearTimeout(watch)
    watch = window.setTimeout(() => void tick(), 30_000)
  }
  recheck = () => void tick()
  watch = window.setTimeout(() => void tick(), 30_000)
}

// Back on the page (from the bank app or WhatsApp): check at once.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') recheck?.()
})

async function copy(button: HTMLButtonElement) {
  const said = root.querySelector('[data-copied]')
  // Secure pages only (the site is always https); else the guest copies it by hand.
  const copied = await navigator.clipboard?.writeText(button.dataset.copy ?? '').then(
    () => true,
    () => false,
  )
  if (said) said.textContent = copied ? `${button.dataset.copyWhat} copied` : "Couldn't copy"
  if (!copied) return
  button.textContent = 'Copied'
  window.setTimeout(() => {
    button.textContent = 'Copy'
  }, 2000)
}

// A UUID v7 (time-ordered), as the server's idempotency keys are.
function uuidv7(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  const now = Date.now()
  for (let i = 0; i < 6; i++) bytes[i] = Math.floor(now / 2 ** (8 * (5 - i))) & 0xff
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

if (managing && returning) void checkPayment()
else if (managing) void showManage(true)
else void startBooking(true)
