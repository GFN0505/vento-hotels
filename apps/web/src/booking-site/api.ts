// Talking to /api/book, and putting a page on the screen.
import { renderFailed } from './html'

declare global {
  interface Window {
    // Started in book.html, before this script arrived.
    __booking?: Promise<Response | null>[]
  }
}

export const root = document.getElementById('book') as HTMLElement

export type Problem = {
  message: string
  code?: string
  // ALREADY_BOOKED: the booking this browser made for the same nights.
  booking?: { number: string; manageToken: string }
}
export class Offline extends Error {}

export async function json<T>(response: Response | null): Promise<T> {
  if (!response) throw new Offline()
  const body = (await response.json().catch(() => null)) as (T & Problem) | null
  if (!response.ok) {
    if (response.status >= 500 || !body) throw new Offline()
    throw body
  }
  return body as T
}

export const call = <T>(path: string, body?: object) =>
  fetch(
    `/api/book/${path}`,
    body && {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
  )
    .catch(() => null)
    .then((response) => json<T>(response))

// What book.html started downloading, once; asked again after that.
export function early<T>(index: number, path: string): Promise<T> {
  const started = window.__booking?.[index]
  if (!started) return call<T>(path)
  delete window.__booking?.[index]
  return started.then((response) => json<T>(response))
}

export const REACH = "Couldn't reach the hotel. Check your connection and try again."
export const reachMessage = (problem: unknown) =>
  problem instanceof Offline ? REACH : (problem as Problem).message

export function show(html: string, title: string, top = true) {
  root.innerHTML = html
  document.title = title
  root.removeAttribute('aria-busy')
  if (!top) return
  // The new page's heading takes focus, so a screen reader hears where the guest is.
  focusOn(root.querySelector('h1'))
  window.scrollTo({ top: 0, behavior: 'instant' })
}

export function focusOn(el: HTMLElement | null) {
  if (!el) return
  if (!el.matches('a,button,input')) el.tabIndex = -1
  el.focus({ preventScroll: true })
}

// Draws one part again, keeping the keyboard where it was.
export function swap(id: string, html: string) {
  const key = (document.activeElement as HTMLElement | null)?.dataset?.k
  const old = document.getElementById(id)
  if (!old) return
  old.outerHTML = html
  if (key && !document.activeElement?.closest(`#${id}`)) {
    document.querySelector<HTMLElement>(`[data-k="${CSS.escape(key)}"]`)?.focus({
      preventScroll: true,
    })
  }
}

export function scrollToPart(id: string, focus: string) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  document.getElementById(id)?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth' })
  document.getElementById(focus)?.focus({ preventScroll: true })
}

export function failed(retry: () => void) {
  show(renderFailed(), "Couldn't load")
  root.querySelector('[data-retry]')?.addEventListener('click', retry)
}

export async function copy(button: HTMLElement, value: string) {
  // Secure pages only (the site is always https); else the guest copies it by hand.
  const copied = await navigator.clipboard?.writeText(value).then(
    () => true,
    () => false,
  )
  const said = root.querySelector('[data-copied]')
  if (said) said.textContent = copied ? `${button.dataset.what} copied` : "Couldn't copy"
  if (!copied) return
  const words = button.textContent
  button.textContent = 'Copied'
  window.setTimeout(() => {
    button.textContent = words
  }, 2000)
}

// The bookings made in this browser, by their links, so a repeat can open the first one.
const MINE = 'vento-bookings'
export function mine(add?: string): string[] {
  try {
    const had: string[] = JSON.parse(localStorage.getItem(MINE) ?? '[]')
    if (!add) return had
    const all = [add, ...had.filter((token) => token !== add)].slice(0, 10)
    localStorage.setItem(MINE, JSON.stringify(all))
    return all
  } catch {
    // Storage can be blocked: the repeat is still caught, only without its link.
    return []
  }
}

// A UUID v7 (time-ordered), as the server's idempotency keys are.
export function uuidv7(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  const now = Date.now()
  for (let i = 0; i < 6; i++) bytes[i] = Math.floor(now / 2 ** (8 * (5 - i))) & 0xff
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
