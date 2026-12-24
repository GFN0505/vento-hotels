// The local SMS allow list (owner, 23 Dec 2026): a Termii key on a local server texts only the
// numbers listed, compared as E.164.
import { describe, expect, it } from 'vitest'
import { LocalAllowListSmsProvider, MemorySmsProvider, smsAllowListOf } from './sms.ts'

const sms = (to: string) => ({ to, from: 'Vento', text: 'Your booking is confirmed' })

function guard(allow: string | undefined) {
  const real = new MemorySmsProvider()
  const local = new MemorySmsProvider()
  return {
    real,
    local,
    provider: new LocalAllowListSmsProvider(real, local, smsAllowListOf(allow)),
  }
}

describe('local SMS allow list', () => {
  it('reads numbers in any common form as E.164 and drops unreadable ones', () => {
    expect([...smsAllowListOf(' 0803 456 4567, +44 7700 900123 ,nonsense,')]).toEqual([
      '+2348034564567',
      '+447700900123',
    ])
  })

  it('texts a listed number for real, however it is written', async () => {
    const { real, local, provider } = guard('0803 456 4567')
    await provider.send(sms('+2348034564567'))
    await provider.send(sms('234 803 456 4567'))
    expect(real.sent).toHaveLength(2)
    expect(local.sent).toHaveLength(0)
  })

  it('holds every other number locally', async () => {
    const { real, local, provider } = guard('+2348034564567')
    await provider.send(sms('+2348034564568'))
    expect(real.sent).toHaveLength(0)
    expect(local.sent.map((m) => m.to)).toEqual(['+2348034564568'])
  })

  it('texts nothing for real with an empty list', async () => {
    for (const allow of [undefined, '', ' , ']) {
      const { real, local, provider } = guard(allow)
      await provider.send(sms('+2348034564567'))
      expect(real.sent).toHaveLength(0)
      expect(local.sent).toHaveLength(1)
    }
  })
})
