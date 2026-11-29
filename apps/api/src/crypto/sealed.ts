// Decision 0031's envelope, shared by guest ID numbers (GUEST_DATA_KEY) and payment providers'
// secret keys (PROVIDER_SECRETS_KEY): AES-256-GCM with a fresh IV each time, stored as
// `v1.<key id>.<iv>.<tag>.<ciphertext>` (base64url). Each sealer has its own current key, older
// keys readable from its previous-keys variable (comma-separated), and a fixed development key only when
// its rule allows it (never where real data can be).
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

type Key = { id: string; bytes: Buffer }

const keyIdOf = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex').slice(0, 8)

function parseKey(name: string, base64: string): Key {
  const bytes = Buffer.from(base64.trim(), 'base64')
  if (bytes.length !== 32) throw new Error(`${name} must be 32 bytes, base64`)
  return { id: keyIdOf(bytes), bytes }
}

export type Sealer = {
  seal: (plain: string) => string
  open: (stored: string) => string
  currentKey: () => Buffer
  currentKeyId: () => string
  reset: () => void
}

export function makeSealer(options: {
  // The environment variable holding the current key.
  name: string
  // Older keys still readable, comma-separated.
  previousName: string
  // Whether the fixed development key may be used when the variable is unset.
  devAllowed: (source: Record<string, string | undefined>) => boolean
  // What the development key is derived from (one per sealer).
  devSeed: string
  what: string
}): Sealer {
  let keys: { current: Key; all: Map<string, Key> } | undefined
  const load = () => {
    if (keys) return keys
    const given = process.env[options.name]
    const current = given
      ? parseKey(options.name, given)
      : (() => {
          if (!options.devAllowed(process.env)) throw new Error(`${options.name} is not set`)
          const bytes = createHash('sha256').update(options.devSeed).digest()
          return { id: keyIdOf(bytes), bytes }
        })()
    const previous = (process.env[options.previousName] ?? '')
      .split(',')
      .filter((value) => value.trim())
      .map((value) => parseKey(options.name, value))
    keys = { current, all: new Map([current, ...previous].map((key) => [key.id, key])) }
    return keys
  }
  return {
    seal(plain) {
      const { current } = load()
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', current.bytes, iv)
      const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
      const tag = cipher.getAuthTag()
      return [
        'v1',
        current.id,
        iv.toString('base64url'),
        tag.toString('base64url'),
        body.toString('base64url'),
      ].join('.')
    },
    open(stored) {
      const [version, keyId, iv, tag, body] = stored.split('.')
      if (version !== 'v1' || !keyId || !iv || !tag || body === undefined) {
        throw new Error(`Unreadable ${options.what}`)
      }
      const key = load().all.get(keyId)
      if (!key) throw new Error(`The key for this ${options.what} is not loaded`)
      const decipher = createDecipheriv('aes-256-gcm', key.bytes, Buffer.from(iv, 'base64url'))
      decipher.setAuthTag(Buffer.from(tag, 'base64url'))
      return Buffer.concat([
        decipher.update(Buffer.from(body, 'base64url')),
        decipher.final(),
      ]).toString('utf8')
    },
    currentKey: () => load().current.bytes,
    currentKeyId: () => load().current.id,
    reset: () => {
      keys = undefined
    },
  }
}
