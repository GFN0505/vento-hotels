// ZeptoMail's producer-signature (https://www.zoho.com/zeptomail/help/webhooks.html, Securing
// Webhooks): HMAC-SHA256 of the raw body with the Agent's Authentication Key, base64 then
// URL-encoded, with the timestamp in milliseconds. Fake key only.
import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { zeptoSignatureValid } from './webhooks.ts'

const KEY = 'fake-zeptomail-auth-key'
const BODY = '{"event_name":["email_delivered"],"event_message":[{"request_id":"zm-1"}]}'
const NOW = 1_766_500_000_000
const sign = (body: string, key = KEY) =>
  encodeURIComponent(createHmac('sha256', key).update(body).digest('base64'))

describe('ZeptoMail webhook signature', () => {
  it('passes a good signature, with or without spaces around the parts', () => {
    expect(
      zeptoSignatureValid(KEY, `ts=${NOW};s=${sign(BODY)};s-algorithm=HmacSHA256`, BODY, NOW),
    ).toBe(true)
    expect(
      zeptoSignatureValid(KEY, `ts =${NOW}; s =${sign(BODY)}; s-algorithm =HmacSHA256`, BODY, NOW),
    ).toBe(true)
  })

  it('fails a wrong key, a changed body, another algorithm, an old timestamp or no header', () => {
    const header = (s: string, ts = NOW, alg = 'HmacSHA256') =>
      `ts=${ts}; s=${s}; s-algorithm=${alg}`
    expect(zeptoSignatureValid(KEY, header(sign(BODY, 'other-key')), BODY, NOW)).toBe(false)
    expect(zeptoSignatureValid(KEY, header(sign(BODY)), `${BODY} `, NOW)).toBe(false)
    expect(zeptoSignatureValid(KEY, header(sign(BODY), NOW, 'HmacSHA1'), BODY, NOW)).toBe(false)
    expect(zeptoSignatureValid(KEY, header(sign(BODY), NOW - 6 * 60_000), BODY, NOW)).toBe(false)
    expect(zeptoSignatureValid(KEY, header(sign(BODY), NOW + 6 * 60_000), BODY, NOW)).toBe(false)
    expect(zeptoSignatureValid(KEY, '', BODY, NOW)).toBe(false)
  })
})
