// The Meta Instagram adapter (Stage 4 brick 7) against answers shaped as in Meta's Instagram
// messaging docs: the request a reply makes (with the HUMAN_AGENT tag after 24 hours), the id it
// returns, refusals in words, the profile call and the connection check.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MetaInstagramProvider } from './instagram.ts'
import { ProviderRejected } from './messaging.ts'

const credentials = { accountId: '17841400000000001', token: 'tok' }

const answer = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }))

function lastCall(fetch: ReturnType<typeof answer>) {
  const [url, init] = fetch.mock.calls.at(-1) as unknown as [string, RequestInit]
  return { url, body: init.body ? JSON.parse(String(init.body)) : undefined, init }
}

describe('MetaInstagramProvider', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('posts a text reply to the guest and returns Meta’s message id', async () => {
    const fetch = answer({ recipient_id: '9100000000000001', message_id: 'aWdfZAG1fake' })
    vi.stubGlobal('fetch', fetch)
    const sent = await new MetaInstagramProvider().sendText(credentials, {
      to: '9100000000000001',
      text: 'A Deluxe is ₦185,000 a night this weekend.',
      humanAgent: false,
    })
    expect(sent.id).toBe('aWdfZAG1fake')
    const { url, body, init } = lastCall(fetch)
    expect(url).toBe('https://graph.instagram.com/v23.0/17841400000000001/messages')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok')
    expect(body).toEqual({
      recipient: { id: '9100000000000001' },
      message: { text: 'A Deluxe is ₦185,000 a night this weekend.' },
    })
  })

  it('tags a reply after 24 hours as a person’s (HUMAN_AGENT)', async () => {
    const fetch = answer({ recipient_id: '9100000000000001', message_id: 'aWdfZAG1tag' })
    vi.stubGlobal('fetch', fetch)
    await new MetaInstagramProvider().sendText(credentials, {
      to: '9100000000000001',
      text: 'Following up on your question.',
      humanAgent: true,
    })
    expect(lastCall(fetch).body).toMatchObject({
      messaging_type: 'MESSAGE_TAG',
      tag: 'HUMAN_AGENT',
    })
  })

  it('says a refused token in words', async () => {
    vi.stubGlobal(
      'fetch',
      answer({ error: { message: 'Invalid OAuth access token', code: 190 } }, 400),
    )
    const check = new MetaInstagramProvider().check(credentials)
    await expect(check).rejects.toBeInstanceOf(ProviderRejected)
    await expect(check).rejects.toThrow('The access token was refused. Paste a new one.')
  })

  it('keeps Meta’s reason when a guest can’t get the message', async () => {
    vi.stubGlobal(
      'fetch',
      answer(
        {
          error: {
            message: "This person isn't available right now.",
            code: 551,
            error_subcode: 1545041,
          },
        },
        400,
      ),
    )
    const send = new MetaInstagramProvider().sendText(credentials, {
      to: '9100000000000001',
      text: 'Hi',
      humanAgent: false,
    })
    await expect(send).rejects.toThrow("This person isn't available right now.")
  })

  it('treats a server error as a hiccup, not a refusal', async () => {
    vi.stubGlobal('fetch', answer({}, 503))
    const send = new MetaInstagramProvider().sendText(credentials, {
      to: '9100000000000001',
      text: 'Hi',
      humanAgent: false,
    })
    await expect(send).rejects.not.toBeInstanceOf(ProviderRejected)
  })

  it('reads a guest’s name and @username', async () => {
    const fetch = answer({ name: 'Tolu Adeyemi', username: 'tolu.travels', id: '9100000000000001' })
    vi.stubGlobal('fetch', fetch)
    const profile = await new MetaInstagramProvider().profile(credentials, '9100000000000001')
    expect(profile).toEqual({ name: 'Tolu Adeyemi', username: 'tolu.travels' })
    expect(lastCall(fetch).url).toBe(
      'https://graph.instagram.com/v23.0/9100000000000001?fields=name,username',
    )
  })

  it('checks the token belongs to the account typed in', async () => {
    vi.stubGlobal('fetch', answer({ user_id: '17841400000000001', username: 'korahotels_vi' }))
    expect(await new MetaInstagramProvider().check(credentials)).toEqual({
      username: 'korahotels_vi',
    })
    vi.stubGlobal('fetch', answer({ user_id: '17841499999999999', username: 'someone_else' }))
    await expect(new MetaInstagramProvider().check(credentials)).rejects.toThrow(
      'This token is for another Instagram account.',
    )
  })

  it('refuses an answer that doesn’t say whose account it is', async () => {
    vi.stubGlobal('fetch', answer({ username: 'korahotels_vi' }))
    await expect(new MetaInstagramProvider().check(credentials)).rejects.toBeInstanceOf(
      ProviderRejected,
    )
  })
})
