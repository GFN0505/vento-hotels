// The ZeptoMail adapter against a stubbed fetch (decision 0049): the request shape from ZeptoMail's
// send-email docs, the request_id read back, errors mapped as Resend's are, and the key's prefix.
import { describe, expect, it } from 'vitest'
import {
  allowListOf,
  DeliveryUnknown,
  fromAddressFor,
  LocalAllowListEmailProvider,
  MemoryEmailProvider,
  ResendEmailProvider,
  ZEPTOMAIL_API_URL,
  ZeptoMailEmailProvider,
  zeptoAuthorization,
} from './email.ts'
import { ProviderRejected } from './messaging.ts'

const FAKE_KEY = 'Zoho-enczapikey fake-test-key-123'

type Call = { url: string; init: RequestInit }

function stub(status: number, body: unknown) {
  const calls: Call[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return new Response(JSON.stringify(body), { status })
  }) as unknown as typeof globalThis.fetch
  return { calls, fetch }
}

const provider = (fetch: typeof globalThis.fetch, apiKey = FAKE_KEY, apiUrl?: string) =>
  new ZeptoMailEmailProvider({
    apiKey,
    fromAddress: 'bookings@mail.example.test',
    fromName: 'Vento Hotels',
    apiUrl,
    fetch,
  })

const accepted = { data: [{ code: 'EM_104', message: 'OK' }], message: 'OK', request_id: 'zm-42' }

describe('ZeptoMail email provider', () => {
  it('posts the documented shape: key as given, from, reply-to, text and base64 attachments', async () => {
    const { calls, fetch } = stub(201, accepted)
    await provider(fetch).send({
      to: 'ada.guest@example.test',
      subject: 'Your statement',
      text: 'Hello Ada',
      fromName: 'Kora "Victoria" Island',
      replyTo: 'vi@kora.example.test',
      idempotencyKey: 'msg-1',
      attachments: [{ filename: 'statement.pdf', content: new Uint8Array([1, 2, 3]) }],
    })
    const call = calls[0]
    expect(call?.url).toBe(ZEPTOMAIL_API_URL)
    expect(new Headers(call?.init.headers).get('authorization')).toBe(FAKE_KEY)
    expect(JSON.parse(String(call?.init.body))).toEqual({
      from: { address: 'bookings@mail.example.test', name: 'Kora Victoria Island' },
      to: [{ email_address: { address: 'ada.guest@example.test' } }],
      subject: 'Your statement',
      textbody: 'Hello Ada',
      reply_to: [{ address: 'vi@kora.example.test' }],
      client_reference: 'msg-1',
      attachments: [{ name: 'statement.pdf', mime_type: 'application/pdf', content: 'AQID' }],
    })
  })

  it('sends the HTML beside the text, and the logo as an inline image', async () => {
    const { calls, fetch } = stub(201, accepted)
    await provider(fetch).send({
      to: 'a@example.test',
      subject: 'Hi',
      text: 'Hi',
      html: '<p>Hi</p><img src="cid:logo">',
      inlineImages: [{ cid: 'logo', contentType: 'image/png', content: new Uint8Array([1, 2, 3]) }],
    })
    const body = JSON.parse(String(calls[0]?.init.body))
    expect(body.textbody).toBe('Hi')
    expect(body.htmlbody).toBe('<p>Hi</p><img src="cid:logo">')
    expect(body.inline_images).toEqual([{ mime_type: 'image/png', content: 'AQID', cid: 'logo' }])
  })

  it('sends from the hotel’s own address on the configured domain', async () => {
    const { calls, fetch } = stub(201, accepted)
    await provider(fetch).send({
      to: 'a@example.test',
      subject: 'Hi',
      text: 'Hi',
      fromName: 'Kora Victoria Island',
      fromLocalPart: 'kora-victoria-island',
    })
    expect(JSON.parse(String(calls[0]?.init.body)).from).toEqual({
      address: 'kora-victoria-island@mail.example.test',
      name: 'Kora Victoria Island',
    })
  })

  it('sends from the hotel’s own domain when it has one (white-label)', async () => {
    const { calls, fetch } = stub(201, accepted)
    await provider(fetch).send({
      to: 'a@example.test',
      subject: 'Hi',
      text: 'Hi',
      fromName: 'Kora Victoria Island',
      fromLocalPart: 'kora-victoria-island',
      fromAddress: 'reservations@korahotels.example.test',
      replyTo: 'vi@kora.example.test',
    })
    const body = JSON.parse(String(calls[0]?.init.body))
    expect(body.from).toEqual({
      address: 'reservations@korahotels.example.test',
      name: 'Kora Victoria Island',
    })
    expect(body.reply_to).toEqual([{ address: 'vi@kora.example.test' }])
  })

  it('fails with ZeptoMail’s reason when the hotel’s domain isn’t verified', async () => {
    const { fetch } = stub(400, {
      error: { details: [{ message: 'Sender address not verified' }] },
    })
    await expect(
      provider(fetch).send({
        to: 'a@example.test',
        subject: 'Hi',
        text: 'Hi',
        fromLocalPart: 'kora-victoria-island',
        fromAddress: 'reservations@korahotels.example.test',
      }),
    ).rejects.toThrow(new ProviderRejected('Sender address not verified'))
  })

  it('keeps the configured address when the local part is malformed', async () => {
    const { calls, fetch } = stub(201, accepted)
    await provider(fetch).send({
      to: 'a@example.test',
      subject: 'Hi',
      text: 'Hi',
      fromLocalPart: 'evil@other.test',
    })
    expect(JSON.parse(String(calls[0]?.init.body)).from.address).toBe('bookings@mail.example.test')
  })

  it('falls back to its own sender name and the env URL', async () => {
    const { calls, fetch } = stub(201, accepted)
    await provider(fetch, FAKE_KEY, 'https://zeptomail.example.test/v1.1/email').send({
      to: 'a@example.test',
      subject: 'Hi',
      text: 'Hi',
    })
    expect(calls[0]?.url).toBe('https://zeptomail.example.test/v1.1/email')
    expect(JSON.parse(String(calls[0]?.init.body)).from.name).toBe('Vento Hotels')
  })

  it('reads back the request id for the delivery webhooks', async () => {
    const { fetch } = stub(201, accepted)
    await expect(
      provider(fetch).send({ to: 'a@example.test', subject: 'S', text: 'T' }),
    ).resolves.toEqual({ id: 'zm-42' })
  })

  it('refuses on a 4xx with ZeptoMail’s words, and throws a 5xx or 429 to be retried', async () => {
    const bad = stub(400, { data: { error_code: 'TM_3004', message: 'Invalid request' } })
    await expect(
      provider(bad.fetch).send({ to: 'a@x.test', subject: 'S', text: 'T' }),
    ).rejects.toThrow(new ProviderRejected('Invalid request'))
    const legacy = stub(422, { error: { details: [{ message: 'Invalid to address' }] } })
    await expect(
      provider(legacy.fetch).send({ to: 'a@x.test', subject: 'S', text: 'T' }),
    ).rejects.toBeInstanceOf(ProviderRejected)
    for (const status of [429, 500]) {
      const down = stub(status, {})
      const error = await provider(down.fetch)
        .send({ to: 'a@x.test', subject: 'S', text: 'T' })
        .catch((e: unknown) => e)
      expect(error).toBeInstanceOf(Error)
      expect(error).not.toBeInstanceOf(ProviderRejected)
      expect(error).not.toBeInstanceOf(DeliveryUnknown)
    }
  })

  it('reports an unknown outcome when no answer comes back, or a success without an id', async () => {
    const timeout = (async () => {
      throw new DOMException('timed out', 'TimeoutError')
    }) as unknown as typeof globalThis.fetch
    await expect(
      provider(timeout).send({ to: 'a@x.test', subject: 'S', text: 'T' }),
    ).rejects.toBeInstanceOf(DeliveryUnknown)
    const noId = stub(201, { message: 'OK' })
    await expect(
      provider(noId.fetch).send({ to: 'a@x.test', subject: 'S', text: 'T' }),
    ).rejects.toBeInstanceOf(DeliveryUnknown)
  })

  it('treats a 502, 503 or 504 from a gateway as an unknown outcome, never retried', async () => {
    for (const status of [502, 503, 504]) {
      const gateway = stub(status, {})
      await expect(
        provider(gateway.fetch).send({ to: 'a@x.test', subject: 'S', text: 'T' }),
      ).rejects.toBeInstanceOf(DeliveryUnknown)
    }
  })

  it('adds the Zoho-enczapikey prefix to a bare key, and keeps one already there', () => {
    expect(zeptoAuthorization('fake-bare-key')).toBe('Zoho-enczapikey fake-bare-key')
    expect(zeptoAuthorization(' Zoho-enczapikey fake-bare-key ')).toBe(
      'Zoho-enczapikey fake-bare-key',
    )
  })

  it('says it has no idempotency key, so callers guard retries', () => {
    expect(provider(stub(201, accepted).fetch).idempotent).toBe(false)
  })
})

describe('sending address', () => {
  it('puts a valid local part on the configured domain', () => {
    expect(fromAddressFor('bookings@ventohotels.com', 'kora-ikeja')).toBe(
      'kora-ikeja@ventohotels.com',
    )
    expect(fromAddressFor('bookings@ventohotels.com', 'k01')).toBe('k01@ventohotels.com')
  })

  it.each([
    undefined,
    '',
    'ab',
    '-kora',
    'kora-',
    'Kora',
    'kora.vi',
    'kora vi',
    'kora\r\nbcc',
    'a'.repeat(61),
  ])('keeps the configured address for %j', (localPart) => {
    expect(fromAddressFor('bookings@ventohotels.com', localPart)).toBe('bookings@ventohotels.com')
  })

  it('prefers a valid own-domain address and ignores a malformed one', () => {
    const shared = 'no-reply@ventohotels.com'
    expect(fromAddressFor(shared, 'kora-vi', 'reservations@korahotels.com')).toBe(
      'reservations@korahotels.com',
    )
    expect(fromAddressFor(shared, 'kora-vi', 'a@b.com\r\nBcc: x@y.com')).toBe(
      'kora-vi@ventohotels.com',
    )
    expect(fromAddressFor(shared, 'kora-vi', 'Kora <a@b.com>')).toBe('kora-vi@ventohotels.com')
  })

  it('sends Resend email from the hotel’s own address', async () => {
    const bodies: unknown[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify({ id: 're-1' }), { status: 200 })
    }) as unknown as typeof globalThis.fetch
    try {
      const resend = new ResendEmailProvider({
        apiKey: 'fake-resend-key',
        fromAddress: 'bookings@mail.example.test',
        apiBase: 'https://resend.example.test',
      })
      await resend.send({
        to: 'a@example.test',
        subject: 'Hi',
        text: 'Hi',
        fromName: 'Kora Ikeja',
        fromLocalPart: 'kora-ikeja',
      })
      await resend.send({
        to: 'a@example.test',
        subject: 'Hi',
        text: 'Hi',
        fromName: 'Kora Ikeja',
        fromLocalPart: 'kora-ikeja',
        fromAddress: 'ikeja@korahotels.example.test',
      })
    } finally {
      globalThis.fetch = original
    }
    expect(bodies[0]).toMatchObject({ from: 'Kora Ikeja <kora-ikeja@mail.example.test>' })
    expect(bodies[1]).toMatchObject({ from: 'Kora Ikeja <ikeja@korahotels.example.test>' })
  })
})

describe('local allow list', () => {
  const message = (to: string) => ({ to, subject: 'Your booking is confirmed', text: 'Hi' })
  const guard = (allow: string | undefined) => {
    const real = new MemoryEmailProvider()
    const local = new MemoryEmailProvider()
    return {
      real,
      local,
      provider: new LocalAllowListEmailProvider(real, local, allowListOf(allow)),
    }
  }

  it('sends an allowed address for real, whatever its capitals', async () => {
    const { real, local, provider } = guard(' owner@example.test , Second@Example.test')
    await provider.send(message('Owner@Example.TEST'))
    await provider.send(message('second@example.test'))
    expect(real.sent.map((m) => m.to)).toEqual(['Owner@Example.TEST', 'second@example.test'])
    expect(local.sent).toHaveLength(0)
  })

  it('holds every other address locally, matching exact addresses only', async () => {
    const { real, local, provider } = guard('owner@example.test')
    await provider.send(message('guest@example.test'))
    await provider.send(message('xowner@example.test'))
    expect(real.sent).toHaveLength(0)
    expect(local.sent.map((m) => m.to)).toEqual(['guest@example.test', 'xowner@example.test'])
  })

  it('sends every variation of an allowed Gmail address for real', async () => {
    const same = [
      'jane.owner@gmail.com',
      'janeowner+guest1@gmail.com',
      'J.ane.Owner+kora-vi@googlemail.com',
    ]
    for (const allow of ['janeowner@gmail.com', 'Jane.Owner+x@googlemail.com']) {
      const { real, local, provider } = guard(allow)
      for (const to of same) await provider.send(message(to))
      expect(real.sent.map((m) => m.to)).toEqual(same)
      expect(local.sent).toHaveLength(0)
    }
  })

  it('holds other Gmail inboxes, malformed addresses and variations outside Gmail', async () => {
    const { real, local, provider } = guard('janeowner@gmail.com, owner@example.test')
    const others = [
      'janeowner2@gmail.com',
      'janeowner@gmail.com.example.test',
      'janeowner+a,guest@example.test@gmail.com',
      'owner+guest@example.test',
      'o.wner@example.test',
    ]
    for (const to of others) await provider.send(message(to))
    expect(real.sent).toHaveLength(0)
    expect(local.sent.map((m) => m.to)).toEqual(others)
  })

  it('sends nothing for real with an empty list', async () => {
    for (const allow of [undefined, '', ' , ']) {
      const { real, local, provider } = guard(allow)
      await provider.send(message('owner@example.test'))
      expect(real.sent).toHaveLength(0)
      expect(local.sent).toHaveLength(1)
    }
  })
})
