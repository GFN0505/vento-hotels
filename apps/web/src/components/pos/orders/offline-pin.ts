// A manager's PIN checked on the tablet while offline (Stage 3 brick 4, offline-sync skill). The
// tablet holds each manager's offline salt and sha256 of their offline approval key
// (`pos.approvers`), never the sign-in PIN hash and never the key: it derives the key from the PIN
// typed (scrypt, the server's parameters), checks it against the hash, and proves the PIN to the
// server with HMAC-SHA256(key, this change's binding), which the server recomputes at sync. The PIN
// and the key are never stored. Wrong tries count here: five lock that manager on this tablet for
// 15 minutes, as on the lock screen.
import { PIN_LENGTH } from '@vento/shared'

const TRIES = 5
const LOCK_MS = 15 * 60 * 1000
const tries = new Map<string, { wrong: number; lockedUntil: number }>()

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')

export type OfflinePinCheck =
  | { ok: true; proof: string }
  | { ok: false; triesLeft: number; locked: boolean }

export async function checkPinOffline(
  approver: { memberId: string; offlineSalt: string; verifier: string },
  pin: string,
  binding: string,
  now = Date.now(),
): Promise<OfflinePinCheck> {
  const state = tries.get(approver.memberId) ?? { wrong: 0, lockedUntil: 0 }
  if (state.lockedUntil > now) return { ok: false, triesLeft: 0, locked: true }
  if (pin.length === PIN_LENGTH && approver.offlineSalt) {
    // Loaded only when a PIN is checked offline, so it never weighs on the first page.
    const [{ scryptAsync }, { sha256 }, { hmac }] = await Promise.all([
      import('@noble/hashes/scrypt.js'),
      import('@noble/hashes/sha2.js'),
      import('@noble/hashes/hmac.js'),
    ])
    const key = await scryptAsync(pin.normalize('NFKC'), approver.offlineSalt, {
      N: 16384,
      r: 16,
      p: 1,
      dkLen: 32,
      maxmem: 256 * 16384 * 16,
    })
    if (hex(sha256(key)) === approver.verifier) {
      tries.delete(approver.memberId)
      return { ok: true, proof: hex(hmac(sha256, key, new TextEncoder().encode(binding))) }
    }
  }
  const wrong = state.wrong + 1
  const locked = wrong >= TRIES
  tries.set(approver.memberId, {
    wrong: locked ? 0 : wrong,
    lockedUntil: locked ? now + LOCK_MS : 0,
  })
  return { ok: false, triesLeft: locked ? 0 : TRIES - wrong, locked }
}
