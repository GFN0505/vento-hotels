// A booking's page at work: "I've paid", "I'm still coming", cancelling, Paystack again. Whatever
// the guest does, the server's answer is drawn; nothing is assumed.
import type { SiteBooking, SiteConfirmed } from '@vento/shared'
import {
  call,
  copy,
  early,
  failed,
  focusOn,
  Offline,
  type Problem,
  reachMessage,
  root,
  show,
} from './api'
import { liveTransfer, renderBooking, renderTransfer } from './booking'
import { renderChecking, renderOff } from './html'

let current: SiteBooking
let watch = 0

const today = () => new Intl.DateTimeFormat('en-CA').format(new Date())
const path = (action = '') =>
  `manage/${encodeURIComponent(current.manageToken)}${action && `/${action}`}`

function draw(
  booking: SiteBooking,
  options: { asking?: boolean; error?: string } = {},
  top = true,
) {
  current = booking
  const transfer = liveTransfer(booking)
  const page = { ...options, today: today() }
  const title = transfer?.status === 'awaiting' ? 'Almost done' : 'Your booking'
  show(
    transfer ? renderTransfer(booking, transfer, page) : renderBooking(booking, page),
    `${title} · ${booking.number}`,
    top,
  )
  keepWatch()
}

// While a transfer is awaited, a re-read every 30 seconds the page is visible: the guest sees the
// hotel confirm (or the hold end) without reloading. Redraws only on a change.
function keepWatch() {
  window.clearTimeout(watch)
  if (current.transfer?.status === 'awaiting') watch = window.setTimeout(() => void look(), 30_000)
}

async function look() {
  if (current?.transfer?.status !== 'awaiting') return
  if (document.visibilityState === 'visible') {
    const asked = current
    const next = await call<SiteBooking>(path()).catch(() => null)
    // The guest did something meanwhile (cancelled, say): that answer is newer than this one.
    if (current !== asked) return
    if (
      next &&
      (next.status !== current.status || next.transfer?.status !== current.transfer.status)
    ) {
      draw(next)
      return
    }
  }
  keepWatch()
}

// Asks the server and draws its answer. A booking that changed meanwhile is read again, with why.
async function ask(button: HTMLElement, action: string, body: object = {}) {
  button.setAttribute('disabled', '')
  try {
    const next = await call<SiteConfirmed>(path(action), body)
    if (next.checkoutUrl) window.location.assign(next.checkoutUrl)
    else draw(next)
  } catch (problem) {
    const again =
      problem instanceof Offline ? null : await call<SiteBooking>(path()).catch(() => null)
    draw(again ?? current, { error: reachMessage(problem) }, false)
    focusOn(document.getElementById('page-error'))
  }
}

const ACTIONS: Record<string, (el: HTMLElement) => void> = {
  copy: (el) =>
    void copy(
      el,
      el.dataset.copy === 'link'
        ? `${window.location.origin}/book/manage/${current.manageToken}`
        : (el.dataset.copy ?? ''),
    ),
  paid: (el) => void ask(el, 'paid'),
  coming: (el) => void ask(el, 'coming', { time: el.dataset.time }),
  'pay-again': (el) => void ask(el, 'pay'),
  'demo-pay': (el) => void ask(el, 'demo-pay'),
  cancel: () => {
    draw(current, { asking: true }, false)
    focusOn(document.getElementById('cancel-q'))
  },
  keep: () => {
    draw(current, {}, false)
    focusOn(root.querySelector('[data-act=cancel]'))
  },
  // The charge the guest just read: the server refuses if it's no longer that.
  'cancel-yes': (el) =>
    void ask(el, 'cancel', {
      charge: current.cancelCharge?.amount,
      keeps: current.transfer?.ifSent.kept,
    }),
}

let listening = false
function listen() {
  if (listening) return
  listening = true
  root.addEventListener('click', (event) => {
    const el = (event.target as Element).closest<HTMLElement>('[data-act]')
    if (el) ACTIONS[el.dataset.act ?? '']?.(el)
  })
  // Back on the page (from the bank app or WhatsApp): check at once.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void look()
  })
}

// Just booked: the address becomes the booking's own, so a refresh or a bookmark opens it.
export function showBooked(booking: SiteBooking) {
  history.replaceState(null, '', `/book/manage/${booking.manageToken}`)
  listen()
  draw(booking)
}

export async function openBooking(token: string) {
  root.setAttribute('aria-busy', 'true')
  const at = `manage/${encodeURIComponent(token)}`
  try {
    // Paystack's callback brings the guest back with ?paying=1 (Stage 4 brick 2).
    const paying = new URLSearchParams(window.location.search).has('paying')
    const booking = paying ? await checkPayment(at) : await early<SiteBooking>(0, at)
    if (paying) history.replaceState(null, '', window.location.pathname)
    listen()
    draw(booking)
  } catch (problem) {
    if (problem instanceof Offline) return failed(() => void openBooking(token))
    show(renderOff((problem as Problem).message), "Booking isn't available")
  }
}

// Verify now, then every few seconds for a while; the server's job and the webhook record the
// payment anyway, so a guest who leaves loses nothing.
async function checkPayment(at: string): Promise<SiteBooking> {
  show(renderChecking(), 'Checking your payment…')
  for (let tries = 1; ; tries++) {
    const booking = await call<SiteBooking>(`${at}/check`, {})
    const pay = booking.payment
    if (tries === 10 || pay?.status !== 'awaiting' || pay.checkout !== 'waiting' || pay.demo) {
      return booking
    }
    await new Promise((done) => setTimeout(done, 3000))
  }
}
