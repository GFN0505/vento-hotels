// Test helpers: a real app on the test database, driven over HTTP the way the web app will drive
// it (sign up, verify email, sign in, cookies, /rpc). Used by tests that need sign-in.
import { newId } from '@vento/shared'
import { createAdminAuth } from '../admin/auth.ts'
import { createApp } from '../app.ts'
import { createAuth } from '../auth/auth.ts'
import type { ChannelSettings } from '../channels/context.ts'
import { createDatabase } from '../db/client.ts'
import type { MessagingSettings } from '../guest-messages/context.ts'
import { MockAskVentoModel } from '../integrations/ask-vento/mock.ts'
import { MockAssistantModel } from '../integrations/assistant/mock.ts'
import { ChannexProvider } from '../integrations/channels/channex/client.ts'
import { DemoChannelsProvider } from '../integrations/channels/mock/provider.ts'
import type { PaymentSettings } from '../paystack/context.ts'
import { DemoProvider } from '../providers/demo-payments.ts'
import { MemoryEmailProvider } from '../providers/email.ts'
import { MemoryInstagramProvider } from '../providers/instagram.ts'
import { MemoryPaystack } from '../providers/memory-payments.ts'
import { MemorySmsProvider } from '../providers/sms.ts'
import { MemoryStorageProvider } from '../providers/storage.ts'
import { MemoryWhatsAppProvider } from '../providers/whatsapp.ts'
import { RateLimiter } from '../rate-limit.ts'
import type { HealthCheck } from '../system/health.ts'

export const WEB_ORIGIN = 'http://localhost:5180'
export const ADMIN_ORIGIN = 'http://localhost:5181'
export const PASSWORD = 'Correct-horse-42!'

const healthy: HealthCheck = async () => ({
  status: 'ok',
  checks: { database: { ok: true, detail: 'test' }, storage: { ok: true, detail: 'test' } },
  checkedAt: new Date().toISOString(),
})

export function createTestApp(
  databaseUrl: string,
  options: { rateLimit?: boolean; max?: number; adminSkipTwoStep?: boolean } = {},
) {
  // Concurrency tests ask for more connections, so racing requests really run side by side.
  const database = createDatabase(databaseUrl, { max: options.max ?? 4 })
  const email = new MemoryEmailProvider()
  const limiter = new RateLimiter(options.rateLimit ?? false)
  // Files live in memory; `storage.put(key, bytes)` stands in for the browser's upload.
  const storage = new MemoryStorageProvider()
  const privateStorage = new MemoryStorageProvider()
  // Paystack in memory (keys the test adds are accepted); Demo Paystack as on a local server.
  const paystack = new MemoryPaystack()
  const payments: PaymentSettings = {
    providers: (target) =>
      target.kind === 'demo'
        ? new DemoProvider(database.db, target.connectionId)
        : paystack.provider(target.secretKey),
    publicBaseUrl: 'http://localhost:5180',
    demoAllowed: true,
    customerEmailDomain: 'guests.vento.invalid',
  }
  // Guest messages (Stage 4 brick 3): every provider in memory; webhooks signed with test secrets.
  const sms = new MemorySmsProvider()
  const whatsapp = new MemoryWhatsAppProvider()
  const demoWhatsApp = new MemoryWhatsAppProvider()
  const instagram = new MemoryInstagramProvider()
  const demoInstagram = new MemoryInstagramProvider()
  // Stage 4 brick 8: the scripted assistant, never Anthropic's API.
  const assistant = new MockAssistantModel()
  // Stage 6 brick 1c: the scripted Ask Vento model, never Anthropic's API.
  const askVento = new MockAskVentoModel()
  const messages: MessagingSettings = {
    email,
    sms,
    whatsapp,
    demoWhatsApp,
    instagram,
    demoInstagram,
    demoAllowed: true,
    emailFromAddress: 'bookings@mail.vento.test',
    publicBaseUrl: 'http://localhost:5180',
    linkSecret: 'test-only-secret-that-is-at-least-32-characters',
    webhooks: {
      resendSecret: `whsec_${Buffer.from('test-resend-secret').toString('base64')}`,
      zeptomailKey: 'test-zeptomail-key',
      termiiSecret: 'test-termii-secret',
      metaAppSecret: 'test-meta-app-secret',
      metaVerifyToken: 'test-meta-verify',
    },
    assistant,
  }
  // Channel manager (Stage 4 brick 4): Demo channels in memory; Channex never called from tests
  // (its adapter is tested with recorded payloads, channex.test.ts).
  const demoChannels = new DemoChannelsProvider()
  const channels: ChannelSettings = {
    channex: new ChannexProvider({
      baseUrl: 'https://channex.invalid/api/v1',
      fetch: async () => {
        throw new Error('No live Channex calls in tests')
      },
    }),
    demo: demoChannels,
    demoAllowed: true,
    publicBaseUrl: 'http://localhost:5180',
  }
  const auth = createAuth({
    db: database.db,
    settings: {
      secret: 'test-only-secret-that-is-at-least-32-characters',
      baseURL: 'http://localhost:5180',
      webOrigin: WEB_ORIGIN,
      rateLimit: options.rateLimit ?? false,
    },
    email,
    limiter,
  })
  const adminAuth = createAdminAuth({
    db: database.db,
    settings: {
      secret: 'test-only-secret-that-is-at-least-32-characters',
      origin: ADMIN_ORIGIN,
      rateLimit: false,
      skipTwoStep: options.adminSkipTwoStep ?? false,
    },
  })
  const app = createApp({
    admin: {
      db: database.db,
      auth: adminAuth,
      email,
      origin: ADMIN_ORIGIN,
      allFeatures: false,
      skipTwoStep: options.adminSkipTwoStep ?? false,
      hotelAuth: auth,
      webOrigin: 'http://localhost:5180',
      usdNgnRate: '1500',
    },
    db: database.db,
    auth,
    checkHealth: healthy,
    email,
    storage,
    privateStorage,
    cardSecret: 'test-only-secret-that-is-at-least-32-characters',
    webOrigin: WEB_ORIGIN,
    limiter,
    payments,
    messages,
    channels,
    askVento,
    // Night audit opens at any hour here; its tests pass their own clock for the 23:00 rule.
    nightAuditAnyTime: true,
  })

  async function call(
    path: string,
    init: { method?: string; body?: unknown; cookie?: string; ip?: string; origin?: string },
  ) {
    const headers: Record<string, string> = { origin: init.origin ?? WEB_ORIGIN }
    if (init.ip) headers['x-forwarded-for'] = init.ip
    if (init.body !== undefined) headers['content-type'] = 'application/json'
    if (init.cookie) headers.cookie = init.cookie
    return app.request(path, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers,
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    })
  }

  function cookieFrom(response: Response): string {
    return response.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ')
  }

  // Signs up, verifies the email from the captured message, signs in. Returns the session cookie.
  async function signUp(name: string): Promise<{ cookie: string; userId: string; email: string }> {
    const email_ = `${name.toLowerCase().replace(/\W+/g, '.')}.${newId().slice(-8)}@example.test`
    const signUpResponse = await call('/api/auth/sign-up/email', {
      body: { name, email: email_, password: PASSWORD },
    })
    if (!signUpResponse.ok) throw new Error(`sign-up failed: ${signUpResponse.status}`)
    const userId = ((await signUpResponse.json()) as { user: { id: string } }).user.id

    const link = email.lastTo(email_)?.text.match(/https?:\/\/\S+/)?.[0]
    if (!link) throw new Error('no verification email captured')
    const url = new URL(link)
    await call(`${url.pathname}${url.search}`, {})

    const signIn = await call('/api/auth/sign-in/email', {
      body: { email: email_, password: PASSWORD },
    })
    if (!signIn.ok) throw new Error(`sign-in failed: ${signIn.status}`)
    return { cookie: cookieFrom(signIn), userId, email: email_ }
  }

  async function createOrganization(cookie: string, name: string): Promise<string> {
    const response = await call('/api/auth/organization/create', {
      cookie,
      body: { name, slug: `${name.toLowerCase().replace(/\W+/g, '-')}-${newId().slice(-8)}` },
    })
    if (!response.ok) throw new Error(`organization create failed: ${response.status}`)
    return ((await response.json()) as { id: string }).id
  }

  // Adds an existing user to an organization (what accepting an invitation does) and makes it their
  // active organization.
  async function addMember(
    organizationId: string,
    user: { userId: string; cookie: string },
    role: string,
  ) {
    await auth.api.addMember({
      body: { organizationId, userId: user.userId, role: role as 'owner' },
    })
    const response = await call('/api/auth/organization/set-active', {
      cookie: user.cookie,
      body: { organizationId },
    })
    if (!response.ok) throw new Error(`set-active failed: ${response.status}`)
  }

  // Calls an oRPC procedure over HTTP (e.g. 'properties/list') and returns status and data.
  async function rpc<T = unknown>(cookie: string | undefined, path: string, input?: unknown) {
    const response = await call(`/rpc/${path}`, {
      ...(cookie ? { cookie } : {}),
      body: input === undefined ? {} : { json: input },
    })
    const body = (await response.json()) as { json?: T & { message?: string } }
    return { status: response.status, data: body.json as T & { message?: string } }
  }

  // The Vento admin's procedures (decision 0050), at /admin-rpc from the admin origin.
  async function adminRpc<T = unknown>(cookie: string | undefined, path: string, input?: unknown) {
    const response = await call(`/admin-rpc/${path}`, {
      origin: ADMIN_ORIGIN,
      ...(cookie ? { cookie } : {}),
      body: input === undefined ? {} : { json: input },
    })
    const body = (await response.json()) as { json?: T & { message?: string } }
    return { status: response.status, data: body.json as T & { message?: string } }
  }

  return {
    app,
    auth,
    adminAuth,
    adminRpc,
    cookieFrom,
    email,
    storage,
    privateStorage,
    db: database.db,
    paystack,
    payments,
    messages,
    channels,
    demoChannels,
    sms,
    whatsapp,
    demoWhatsApp,
    instagram,
    demoInstagram,
    assistant,
    askVento,
    close: database.close,
    call,
    signUp,
    createOrganization,
    addMember,
    rpc,
  }
}
