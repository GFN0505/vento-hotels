// A member's offline approval key (Stage 3 brick 4): scrypt(pin, its own salt), kept beside the PIN
// hash as "salt:key" and set whenever a PIN is set or checked right. It never signs anyone in. A POS
// tablet gets only its salt and sha256(key) (`pos.approvers`), so it can check a manager's PIN with
// no connection; it then proves the PIN with HMAC-SHA256(key, the action's binding), which the server
// recomputes here when the void or comp syncs. The scrypt parameters match the tablet's.
import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

const N = 16384
const R = 16
const P = 1
const LENGTH = 32

function derive(pin: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(
      pin.normalize('NFKC'),
      salt,
      LENGTH,
      { N, r: R, p: P, maxmem: 256 * N * R },
      (error, key) => (error ? reject(error) : resolve(key)),
    ),
  )
}

export async function makeOfflineKey(pin: string): Promise<string> {
  const salt = randomBytes(16).toString('hex')
  return `${salt}:${(await derive(pin, salt)).toString('hex')}`
}

const split = (stored: string) => {
  const [salt = '', key = ''] = stored.split(':')
  return { salt, key: Buffer.from(key, 'hex') }
}

// What a tablet may hold: the salt and a hash of the key, never the key.
export function offlineVerifier(stored: string): { offlineSalt: string; verifier: string } {
  const { salt, key } = split(stored)
  return { offlineSalt: salt, verifier: createHash('sha256').update(key).digest('hex') }
}

export function proofMatches(stored: string, binding: string, proof: string): boolean {
  const expected = createHmac('sha256', split(stored).key).update(binding).digest()
  const given = Buffer.from(proof, 'hex')
  return given.length === expected.length && timingSafeEqual(given, expected)
}
