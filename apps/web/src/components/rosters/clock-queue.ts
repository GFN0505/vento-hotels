// The clock-in screen's own outbox (spec: stage-5-rosters.md, "Offline"). Every clock-in and out is
// saved on the device first and sent from here, online too, oldest first, with the device's time and
// a fresh idempotency key, so a resend never makes a second one. It sits beside the app's outbox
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

// Sends the waiting clock times one at a time; stops at the first that can't reach Vento.
export async function flushPunches() {
  if (flushing || !isOnline()) return
  flushing = true
  try {
    await load()
    for (;;) {
      const next = items.find((item) => item.state === 'waiting')
      if (!next) break
      const key = next.input.idempotencyKey
      try {
        await api.clock.punch(next.input)
        markReachable()
        items = items.filter((item) => item.input.idempotencyKey !== key)
      } catch (error) {
        if (isConnectionProblem(error as { status?: number })) {
          markUnreachable()
          break
        }
        // The device was removed or the switch turned off: keep it waiting for when it's back.
        if (errorCode(error) === 'NOT_A_CLOCK_DEVICE' || errorCode(error) === 'FEATURE_OFF') break
        items = items.map((item) =>
          item.input.idempotencyKey === key
            ? { ...item, state: 'refused' as const, message: problemMessage(error) }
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
