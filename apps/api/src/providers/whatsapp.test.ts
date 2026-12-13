// The Meta adapter's text reply (Stage 4 brick 6) against recorded Cloud API answers: the request
// it makes, the id it returns, and a refusal in words.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProviderRejected } from './messaging.ts'
import { MetaWhatsAppProvider } from './whatsapp.ts'

const credentials = { phoneNumberId: '106540352242922', businessAccountId: '1022', token: 'tok' }

describe('MetaWhatsAppProvider.sendText', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('posts a plain text message to the number and returns Meta’s id', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            messaging_product: 'whatsapp',
            contacts: [{ input: '2348035550101', wa_id: '2348035550101' }],
            messages: [{ id: 'wamid.HBgLMjM0ODAzNTU1MDEwMRUCABEYEjQ' }],
          }),
          { status: 200 },
        ),
    )
    vi.stubGlobal('fetch', fetch)
    const sent = await new MetaWhatsAppProvider().sendText(credentials, {
      to: '+2348035550101',
      text: 'Yes, we have Deluxe rooms.',
    })
    expect(sent.id).toBe('wamid.HBgLMjM0ODAzNTU1MDEwMRUCABEYEjQ')
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://graph.facebook.com/v23.0/106540352242922/messages')
    expect(JSON.parse(String(init.body))).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '2348035550101',
      type: 'text',
      text: { preview_url: false, body: 'Yes, we have Deluxe rooms.' },
    })
  })

  it('turns Meta’s refusal into a reason in words', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: { code: 131047, message: 'Re-engagement message', type: 'OAuthException' },
            }),
            { status: 400 },
          ),
      ),
    )
    const send = new MetaWhatsAppProvider().sendText(credentials, {
      to: '+2348035550101',
      text: 'Hi',
    })
    await expect(send).rejects.toBeInstanceOf(ProviderRejected)
    await expect(send).rejects.toThrow('Over 24 hours since the guest last wrote.')
  })
})
