// PIN sessions on shared devices (decision 0022): lock after the device's idle time, or at once
// from the Lock button. Locking signs the person out and returns to the lock screen.
import { useEffect } from 'react'
import { toast } from 'sonner'
import { clearSavedData } from '@/offline/saved-data'
import { authClient } from './auth'

// A sign-out that couldn't reach the server (Better Auth's client rejects when the request fails),
// remembered so the lock screen ends that session once it can, before the next person signs in.
const SIGN_OUT_PENDING = 'vento.signOutPending'

function setSignOutPending(pending: boolean) {
  try {
    if (pending) localStorage.setItem(SIGN_OUT_PENDING, '1')
    else localStorage.removeItem(SIGN_OUT_PENDING)
  } catch {
    // Storage blocked: the server still ends the session on its own idle clock.
  }
}

function signOutPending(): boolean {
  try {
    return localStorage.getItem(SIGN_OUT_PENDING) === '1'
  } catch {
    return false
  }
}

async function signOut() {
  try {
    await authClient.signOut()
    setSignOutPending(false)
  } catch {
    setSignOutPending(true)
  }
}

// The lock screen: finish a sign-out left over from a lock with no connection, now and whenever the
// connection comes back. Resolves once it has been tried, so a PIN sign-in can wait for it.
let retrying: Promise<void> | undefined
export function finishPendingSignOut(): Promise<void> {
  if (!signOutPending()) return Promise.resolve()
  retrying ??= signOut().finally(() => {
    retrying = undefined
  })
  return retrying
}

// `next`: the person who tapped their name on Switch (POS, Stage 3 brick 2), whose PIN pad opens;
// `idle`: locked for want of a touch, which the lock screen says.
export async function lockDevice(
  firstName?: string,
  options: { next?: string; idle?: boolean } = {},
) {
  // With no connection the sign-out can't reach the server; the device still locks (or an idle
  // phone would stay open on this person) and the lock screen finishes the sign-out later.
  await signOut()
  // The next person must not open the app as this one, even offline. The front desk lists stay on
  // the desk PC (decision 0029).
  await clearSavedData(undefined, { keepDeskLists: true })
  // A full page load, so nothing from this person stays in memory for the next one.
  const search = new URLSearchParams({
    ...(firstName ? { signedOut: firstName } : {}),
    ...(options.next ? { person: options.next } : {}),
    ...(options.idle ? { idle: '1' } : {}),
  }).toString()
  window.location.assign(search ? `/lock?${search}` : '/lock')
}

const WARNING_SECONDS = 10
const PING_EVERY_MS = 30_000
const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const

// Signs out after `idleSeconds` without a touch, with a 10-second warning and a way to stay.
export function useIdleLock(idleSeconds: number | undefined, firstName: string) {
  useEffect(() => {
    if (!idleSeconds) return
    const warnAfter = Math.max(idleSeconds - WARNING_SECONDS, 0) * 1000
    let warnTimer: ReturnType<typeof setTimeout>
    let lockTimer: ReturnType<typeof setTimeout>
    const start = () => {
      warnTimer = setTimeout(() => {
        toast.warning(`Signing you out in ${WARNING_SECONDS} seconds`, {
          id: 'idle-lock',
          duration: WARNING_SECONDS * 1000,
          action: { label: 'Stay signed in', onClick: reset },
        })
      }, warnAfter)
      lockTimer = setTimeout(() => void lockDevice(firstName, { idle: true }), idleSeconds * 1000)
    }
    // The server keeps its own idle clock (it signs out even if this page can't); a light ping
    // while someone is busy keeps the two in step, and an ended session returns to the lock screen.
    let lastPing = Date.now()
    function reset() {
      clearTimeout(warnTimer)
      clearTimeout(lockTimer)
      toast.dismiss('idle-lock')
      start()
      if (Date.now() - lastPing > PING_EVERY_MS) {
        lastPing = Date.now()
        void import('./api').then(({ api }) =>
          api.organization.current().catch((error: unknown) => {
            if ((error as { status?: number }).status === 401) void lockDevice(firstName)
          }),
        )
      }
    }
    start()
    for (const event of ACTIVITY) window.addEventListener(event, reset, { passive: true })
    return () => {
      clearTimeout(warnTimer)
      clearTimeout(lockTimer)
      for (const event of ACTIVITY) window.removeEventListener(event, reset)
    }
  }, [idleSeconds, firstName])
}
