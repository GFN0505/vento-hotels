// ID, passport and visa numbers are encrypted before they reach the database (decision 0031):
// AES-256-GCM with a fresh IV each time, stored as `v1.<key id>.<iv>.<tag>.<ciphertext>` (base64url).
// The key is GUEST_DATA_KEY (32 bytes, base64); older keys stay readable from
// GUEST_DATA_PREVIOUS_KEYS (comma-separated) while rows are re-encrypted. A fixed development key
// is used only when asked for (ALLOW_DEV_GUEST_DATA_KEY=true, which the dev, seed, test and
// browser-test scripts set) on a local, non-production server; anywhere else a missing key stops
// the API at start (env.ts reads the same rule) and here.
import { createHash, createHmac } from 'node:crypto'
import { makeSealer } from '../../crypto/sealed.ts'

// One rule for env.ts and for this module: the development key never where real guests can be.
export function devGuestKeyAllowed(source: Record<string, string | undefined>): boolean {
  return (
    source.ALLOW_DEV_GUEST_DATA_KEY === 'true' &&
    source.NODE_ENV !== 'production' &&
    (source.DEPLOY_ENV ?? 'local') === 'local'
  )
}

// Development and tests only, never where real guests are: one fixed key, so the demo seed, the
// dev API and the browser tests' API all read the same rows.
const sealer = makeSealer({
  name: 'GUEST_DATA_KEY',
  previousName: 'GUEST_DATA_PREVIOUS_KEYS',
  devAllowed: devGuestKeyAllowed,
  devSeed: 'vento-development-guest-data',
  what: 'ID number',
})

export const currentKeyId = () => sealer.currentKeyId()

export const encryptId = (plain: string): string => sealer.seal(plain)

export const decryptId = (stored: string): string => sealer.open(stored)

// A keyed fingerprint of a number, for telling two sends of the same check-in apart (the stored
// request hash): the full number counts, yet nothing in the database can be tried against a list of
// likely numbers without the key. A separate key derived from the current one, never used to encrypt.
export function idFingerprint(plain: string): string {
  const derived = createHash('sha256')
    .update('vento-id-fingerprint')
    .update(sealer.currentKey())
    .digest()
  return createHmac('sha256', derived).update(plain).digest('base64url')
}

// For tests: forget the loaded keys so a changed environment is read again.
export function resetKeysForTests() {
  sealer.reset()
}
