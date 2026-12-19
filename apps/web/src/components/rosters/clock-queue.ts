// The clock-in screen's own outbox (spec: stage-5-rosters.md, "Offline"). A clock-in or out made with
// no connection is saved here with the device's time, its idempotency key and the device's proof of
// the PIN (never the PIN), and sent oldest first when the connection is back, so a resend never makes
// a second one. It sits beside the app's outbox
// (offline/outbox.ts) rather than in it: that one sends a signed-in person's changes, and the clock
// screen has no one signed in (the device sends for whoever typed their PIN, the PIN proven per
// clock time). Same store, same reachability signal. A clock time Vento refuses stays listed on the
// screen until someone dismisses it, never silently dropped.
import type { ClockPunchInput } from '@vento/shared'
import { useSyncExternalStore } from 'react'
import { api } from '@/lib/api'
import { errorCode, isConnectionProblem, problemMessage } from '@/lib/errors'
import {
  isOnline,
  markReachable,
  markUnreachable,
  onReachabilityChange,
} from '@/offline/connection'
import { getOutboxItem, setOutboxItem } from '@/offline/store'

export type QueuedPunch = {
  input: ClockPunchInput
  name: string
  state: 'waiting' | 'refused'
  message?: string
}

const KEY = 'clock-punches'
const PERMANENT = new Set([
  'WRONG_PIN',
  'EMPLOYEE_NOT_FOUND',
  'IDEMPOTENCY_CONFLICT',
  'CLOCK_PIN_NOT_SET',
  'CLOCK_TIME_TOO_OLD',
])

// The PIN was right on the device, so Vento refusing it means HR changed it before this was sent.
const refusedWords = (code: string, error: unknown) =>
  code === 'WRONG_PIN' ? 'the clock-in PIN was changed before it was sent.' : problemMessage(error)
let items: QueuedPunch[] = []
let loaded: Promise<void> | undefined
let flushing = false
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

function load() {
  loaded ??= getOutboxItem<QueuedPunch[]>(KEY).then((saved) => {
    if (saved?.length) {
      items = [
        ...saved,
        ...items.filter(
          (i) => !saved.some((s) => s.input.idempotencyKey === i.input.idempotencyKey),
        ),
      ]
    }
    emit()
  })
  return loaded
}

async function save() {
  await setOutboxItem(KEY, items)
  emit()
}

export async function enqueuePunch(punch: Omit<QueuedPunch, 'state'>) {
  await load()
  items = [...items, { ...punch, state: 'waiting' }]
  await save()
  void flushPunches()
}

// Sends the waiting clock times oldest first; stops at the first that can't reach Vento. One that
// waits on something else (a locked PIN, a removed device) stays and the rest still go.
export async function flushPunches() {
  if (flushing || !isOnline()) return
  flushing = true
  try {
    await load()
    for (const next of items.filter((item) => item.state === 'waiting')) {
      const key = next.input.idempotencyKey
      try {
        await api.clock.punch(next.input)
        markReachable()
        items = items.filter((item) => item.input.idempotencyKey !== key)
      } catch (error) {
        const status = (error as { status?: number }).status
        // No connection, or Vento asking to slow down: keep it waiting and try again later.
        if (isConnectionProblem(error as { status?: number }) || status === 429) {
          if (status !== 429) markUnreachable()
          break
        }
        const code = errorCode(error)
        // Only a clock time Vento will never take is refused; anything else waits.
        if (!code || !PERMANENT.has(code)) continue
        items = items.map((item) =>
          item.input.idempotencyKey === key
            ? { ...item, state: 'refused' as const, message: refusedWords(code, error) }
            : item,
        )
      }
      await save()
    }
  } finally {
    flushing = false
  }
}

export async function dismissPunch(key: string) {
  await load()
  items = items.filter((item) => item.input.idempotencyKey !== key || item.state !== 'refused')
  await save()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useQueuedPunches(): readonly QueuedPunch[] {
  return useSyncExternalStore(subscribe, () => items)
}

if (typeof window !== 'undefined') {
  onReachabilityChange(() => {
    if (isOnline()) void flushPunches()
  })
  void load().then(flushPunches)
}

// The last screen Vento sent, for opening the clock screen with no connection.
const SCREEN_KEY = 'clock-screen'
export const savedScreen = <T>() => getOutboxItem<T>(SCREEN_KEY)
export const saveScreen = (screen: unknown) => setOutboxItem(SCREEN_KEY, screen)
