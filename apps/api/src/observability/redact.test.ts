import { describe, expect, it } from 'vitest'
import { redactPath, redactUrl } from './redact.ts'

describe('redacting secrets in paths', () => {
  it("replaces Paystack's webhook token and leaves other paths alone", () => {
    expect(redactPath('/webhooks/paystack/abcDEF_123-x')).toBe('/webhooks/paystack/:token')
    expect(redactPath('/webhooks/channels/abcDEF_123-x')).toBe('/webhooks/channels/:token')
    expect(redactUrl('https://app.example/webhooks/paystack/abc?x=1')).toBe(
      'https://app.example/webhooks/paystack/:token',
    )
    expect(redactPath('/rpc/folios/get')).toBe('/rpc/folios/get')
  })
})
