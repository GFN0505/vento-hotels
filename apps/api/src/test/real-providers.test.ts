import { describe, expect, it } from 'vitest'
import { REAL_PROVIDER_KEYS, stripRealProviderKeys } from './real-providers.ts'

describe('real provider keys in tests', () => {
  it('are gone from the environment every test runs in, whatever .env holds', () => {
    for (const key of REAL_PROVIDER_KEYS) expect(process.env[key]).toBeUndefined()
  })

  it('are removed while every other setting stays', () => {
    const env: Record<string, string | undefined> = {
      ZEPTOMAIL_API_KEY: 'Zoho-enczapikey real',
      RESEND_API_KEY: 're_real',
      TERMII_API_KEY: 'TL-real',
      ANTHROPIC_API_KEY: 'sk-ant-real',
      ZEPTOMAIL_FROM_ADDRESS: 'no-reply@example.test',
    }
    stripRealProviderKeys(env)
    expect(env).toEqual({ ZEPTOMAIL_FROM_ADDRESS: 'no-reply@example.test' })
  })
})
