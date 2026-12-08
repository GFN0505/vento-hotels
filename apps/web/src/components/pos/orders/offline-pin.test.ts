// The tablet's offline PIN check against the server's own offline key (api devices/offline-key.ts
// uses node:crypto with the same parameters): a right PIN gives the proof the server recomputes; five
// wrong ones lock that manager on the tablet for 15 minutes.
import { createHash, createHmac, scryptSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { checkPinOffline } from './offline-pin'

const salt = '0123456789abcdef0123456789abcdef'
const key = scryptSync('7430', salt, 32, { N: 16384, r: 16, p: 1, maxmem: 256 * 16384 * 16 })
const femi = {
  memberId: 'femi',
  offlineSalt: salt,
  verifier: createHash('sha256').update(key).digest('hex'),
}

describe('checkPinOffline', () => {
  it('proves a right PIN as the server would, and locks after five wrong tries', async () => {
    const binding = 'check|line|pos_comp|service_delay|6000.00|key'
    expect(await checkPinOffline(femi, '7430', binding)).toEqual({
      ok: true,
      proof: createHmac('sha256', key).update(binding).digest('hex'),
    })
    const now = Date.now()
    for (let left = 4; left >= 1; left--) {
      expect(await checkPinOffline(femi, '0000', binding, now)).toEqual({
        ok: false,
        triesLeft: left,
        locked: false,
      })
    }
    expect(await checkPinOffline(femi, '0000', binding, now)).toMatchObject({ locked: true })
    expect(await checkPinOffline(femi, '7430', binding, now + 1000)).toMatchObject({ locked: true })
    expect(await checkPinOffline(femi, '7430', binding, now + 16 * 60_000)).toMatchObject({
      ok: true,
    })
  }, 30_000)
})
