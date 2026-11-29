// Payment providers' secret keys and webhook tokens, sealed with PROVIDER_SECRETS_KEY (decision
// 0031's envelope, its own key so a guest-data key leak can't open them, and the other way round).
// A key is opened only for the one provider call that needs it and never logged or returned.
import { createHash, randomBytes } from 'node:crypto'
import { makeSealer } from '../crypto/sealed.ts'
import { devGuestKeyAllowed } from '../guests/registration/crypto.ts'

const sealer = makeSealer({
  name: 'PROVIDER_SECRETS_KEY',
  previousName: 'PROVIDER_SECRETS_PREVIOUS_KEYS',
  // The development key under the same rule as guest data: local, non-production, asked for.
  devAllowed: devGuestKeyAllowed,
  devSeed: 'vento-development-provider-secrets',
  what: 'provider secret',
})

export const sealSecret = (plain: string) => sealer.seal(plain)
export const openSecret = (stored: string) => sealer.open(stored)
export const resetSecretsForTests = () => sealer.reset()

// A webhook URL's token: 32 random bytes, base64url; looked up by its SHA-256.
export function newWebhookToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url')
  return { token, hash: tokenHash(token) }
}

export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex')
