// Starts the API: `pnpm dev` (watch mode) or `pnpm --filter @vento/api start`.

import { serve } from '@hono/node-server'
import { emailDomain, parseDomains } from '@vento/shared'
import { createAdminAuth } from './admin/auth.ts'
import { createApp } from './app.ts'
import { HELP_DIR, helpArticles } from './ask-vento/help/articles.ts'
import { createAuth } from './auth/auth.ts'
import type { ChannelSettings } from './channels/context.ts'
import { createDatabase } from './db/client.ts'
import { InlineLogoEmailProvider } from './email/inline-logo.ts'
import {
  demoPaymentsAllowed,
  loadEnv,
  privateStorageSettings,
  storageSettings,
  zeptoMailWarnings,
} from './env.ts'
import type { MessagingSettings } from './guest-messages/context.ts'
import { AnthropicAskVentoModel } from './integrations/ask-vento/anthropic.ts'
import { MockAskVentoModel } from './integrations/ask-vento/mock.ts'
import { AnthropicAssistantModel, sdkCreate } from './integrations/assistant/anthropic.ts'
import { MockAssistantModel } from './integrations/assistant/mock.ts'
import { ChannexProvider } from './integrations/channels/channex/client.ts'
import { DemoChannelsProvider } from './integrations/channels/mock/provider.ts'
import { type Jobs, QueuedEmailProvider, startJobs } from './jobs/queue.ts'
import { flushErrorTracking, reportError, startErrorTracking } from './observability/errors.ts'
import { logger } from './observability/log.ts'
import { refuseDemoConnections } from './paystack/startup.ts'
import { setPaystackOn } from './paystack/switch.ts'
import {
  allowListOf,
  ConsoleEmailProvider,
  type EmailProvider,
  FileEmailProvider,
  LocalAllowListEmailProvider,
  NoEmailProvider,
  ResendEmailProvider,
  ZeptoMailEmailProvider,
} from './providers/email.ts'
import { MemoryInstagramProvider, MetaInstagramProvider } from './providers/instagram.ts'
import { createPaymentProviders } from './providers/payment-providers.ts'
import {
  LocalAllowListSmsProvider,
  MemorySmsProvider,
  NoSmsProvider,
  type SmsProvider,
  smsAllowListOf,
  TermiiSmsProvider,
} from './providers/sms.ts'
import { S3StorageProvider } from './providers/storage.ts'
import { MemoryWhatsAppProvider, MetaWhatsAppProvider } from './providers/whatsapp.ts'
import { RateLimiter } from './rate-limit.ts'
import { healthCheck } from './system/health.ts'
import { checkMigrations } from './system/migrations.ts'

const env = loadEnv()
if (env.LOG_LEVEL) logger.level = env.LOG_LEVEL
startErrorTracking({ dsn: env.SENTRY_DSN, environment: env.DEPLOY_ENV })
process.on('unhandledRejection', (error) => reportError(error, 'unhandled'))

const database = createDatabase(env.DATABASE_URL)
setPaystackOn(env.PAYSTACK_ENABLED)
// Demo Paystack never runs where real guests pay (decision 0034).
const demoAllowed = demoPaymentsAllowed(env)
if (!demoAllowed) await refuseDemoConnections(database.db)
const payments = {
  providers: createPaymentProviders({ db: database.db, apiBase: env.PAYSTACK_API_BASE }),
  publicBaseUrl: env.PUBLIC_BASE_URL,
  demoAllowed,
  customerEmailDomain: env.PAYSTACK_CUSTOMER_EMAIL_DOMAIN,
  webhookIps: env.PAYSTACK_WEBHOOK_IPS,
}
const s3 = storageSettings(env)
const storage = s3 ? new S3StorageProvider(s3) : undefined
const privateS3 = privateStorageSettings(env)
const privateStorage = privateS3 ? new S3StorageProvider(privateS3) : undefined
if (!storage) logger.warn('No storage settings (S3_*): uploads are switched off')
// Ask Vento's how-to answers read the help centre, shipped beside the source (deploy/api.Dockerfile).
if ((await helpArticles()).length === 0) {
  const missing = `No help articles in ${HELP_DIR}: Ask Vento can't answer how-to questions`
  // On a server the image lost docs/help: Sentry, not only the log.
  if (env.DEPLOY_ENV !== 'local') reportError(new Error(missing), 'ask_vento.help')
  else logger.warn(missing)
}
// Locally the bucket is created on first start, with CORS for the web app on any localhost port.
if (storage && env.DEPLOY_ENV === 'local') {
  await storage.prepareLocalBucket().catch((error: unknown) => reportError(error, 'storage setup'))
  await privateStorage
    ?.prepareLocalBucket({ cors: false })
    .catch((error: unknown) => reportError(error, 'private storage setup'))
}
// ZeptoMail wherever its key is set (decision 0049), else Resend (decision 0039); locally without
// either, the console or a folder; on a server, a refusal.
for (const warning of zeptoMailWarnings(env)) logger.warn(warning)
const emailFrom = (env.ZEPTOMAIL_API_KEY && env.ZEPTOMAIL_FROM_ADDRESS) || env.MESSAGES_EMAIL_FROM
// Without a real provider (or held by the local allow list): a folder or the console locally.
const localEmail = (): EmailProvider =>
  env.EMAIL_OUTBOX_DIR && env.NODE_ENV !== 'production'
    ? new FileEmailProvider(env.EMAIL_OUTBOX_DIR)
    : new ConsoleEmailProvider()
const realEmail: EmailProvider | undefined = env.ZEPTOMAIL_API_KEY
  ? new ZeptoMailEmailProvider({
      apiKey: env.ZEPTOMAIL_API_KEY,
      apiUrl: env.ZEPTOMAIL_API_URL,
      fromAddress: emailFrom,
      fromName: env.ZEPTOMAIL_FROM_NAME,
    })
  : env.RESEND_API_KEY
    ? new ResendEmailProvider({ apiKey: env.RESEND_API_KEY, fromAddress: env.MESSAGES_EMAIL_FROM })
    : undefined
// Locally a real key sends only to EMAIL_LOCAL_ALLOW (owner: real email only when he asks or
// tries it himself); staging and production send to everyone.
// A production build that still says local would hold every guest's email and SMS: say so.
if (
  env.NODE_ENV === 'production' &&
  env.DEPLOY_ENV === 'local' &&
  (realEmail || env.TERMII_API_KEY)
) {
  logger.warn(
    'NODE_ENV is production but DEPLOY_ENV is local: real email and SMS go only to EMAIL_LOCAL_ALLOW and SMS_LOCAL_ALLOW. Set DEPLOY_ENV on servers.',
  )
}
const delivering: EmailProvider = realEmail
  ? env.DEPLOY_ENV === 'local'
    ? new LocalAllowListEmailProvider(realEmail, localEmail(), allowListOf(env.EMAIL_LOCAL_ALLOW))
    : realEmail
  : env.DEPLOY_ENV !== 'local'
    ? new NoEmailProvider()
    : localEmail()
// Branded emails (decision 0049) attach their header logo here, from our own storage.
const deliver: EmailProvider = new InlineLogoEmailProvider(delivering, {
  db: database.db,
  storage,
})
// Locally a Termii key texts only SMS_LOCAL_ALLOW; staging and production text everyone.
function localSms(real: SmsProvider): SmsProvider {
  if (env.DEPLOY_ENV !== 'local') return real
  return new LocalAllowListSmsProvider(
    real,
    new MemorySmsProvider(),
    smsAllowListOf(env.SMS_LOCAL_ALLOW),
  )
}
// Guest messages (Stage 4 brick 3): Termii and Meta on servers; locally without keys, Demo
// providers in memory so nothing reaches a real guest.
const messages: MessagingSettings = {
  email: deliver,
  sms: env.TERMII_API_KEY
    ? localSms(
        new TermiiSmsProvider({
          apiKey: env.TERMII_API_KEY,
          baseUrl: env.TERMII_BASE_URL,
          channel: env.TERMII_CHANNEL,
        }),
      )
    : demoAllowed
      ? new MemorySmsProvider()
      : new NoSmsProvider(),
  whatsapp: new MetaWhatsAppProvider({ version: env.META_GRAPH_VERSION }),
  demoWhatsApp: new MemoryWhatsAppProvider(),
  instagram: new MetaInstagramProvider({ version: env.META_GRAPH_VERSION }),
  demoInstagram: new MemoryInstagramProvider(),
  demoAllowed,
  emailFromAddress: emailFrom,
  publicBaseUrl: env.PUBLIC_BASE_URL,
  linkSecret: env.BETTER_AUTH_SECRET,
  webhooks: {
    resendSecret: env.RESEND_WEBHOOK_SECRET,
    zeptomailKey: env.ZEPTOMAIL_WEBHOOK_KEY,
    termiiSecret: env.TERMII_WEBHOOK_SECRET,
    metaAppSecret: env.META_APP_SECRET,
    metaVerifyToken: env.META_WEBHOOK_VERIFY_TOKEN,
  },
  allFeatures: env.VENTO_ALL_FEATURES,
  // Booking assistant (Stage 4 brick 8): Claude with a key; the scripted mock on local servers.
  assistant: env.ANTHROPIC_API_KEY
    ? new AnthropicAssistantModel(sdkCreate(env.ANTHROPIC_API_KEY), env.ASSISTANT_MODEL)
    : demoAllowed
      ? new MockAssistantModel()
      : undefined,
}
// Channel manager (Stage 4 brick 4): Channex for every hotel connected to it; Demo channels (in
// memory) only where demo payments are allowed: local servers.
const channels: ChannelSettings = {
  channex: new ChannexProvider({ baseUrl: env.CHANNEX_BASE_URL }),
  demo: new DemoChannelsProvider(),
  demoAllowed,
  allFeatures: env.VENTO_ALL_FEATURES,
  publicBaseUrl: env.PUBLIC_BASE_URL,
}
// With jobs on, email goes through the queue and is retried if the provider fails.
const jobs: Jobs | undefined = env.JOBS_ENABLED
  ? await startJobs({
      databaseUrl: env.DATABASE_URL,
      email: deliver,
      db: database.db,
      storage,
      privateStorage,
      payments,
      webOrigin: env.WEB_ORIGIN,
      allFeatures: env.VENTO_ALL_FEATURES,
      messages,
      channels,
    })
  : undefined
const email = jobs ? new QueuedEmailProvider(jobs.queue) : deliver
const limiter = new RateLimiter(env.NODE_ENV !== 'test')
const auth = createAuth({
  db: database.db,
  settings: {
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    webOrigin: env.WEB_ORIGIN,
    rateLimit: env.NODE_ENV !== 'test',
  },
  email,
  limiter,
})
const adminAuth = createAdminAuth({
  db: database.db,
  settings: {
    secret: env.BETTER_AUTH_SECRET,
    origin: env.ADMIN_ORIGIN,
    rateLimit: env.NODE_ENV !== 'test',
    skipTwoStep: env.ADMIN_SKIP_TWO_STEP,
  },
})
const app = createApp({
  admin: {
    db: database.db,
    auth: adminAuth,
    email,
    origin: env.ADMIN_ORIGIN,
    allFeatures: env.VENTO_ALL_FEATURES,
    skipTwoStep: env.ADMIN_SKIP_TWO_STEP,
    hotelAuth: auth,
    webOrigin: env.WEB_ORIGIN,
    verifiedDomains: parseDomains(env.EMAIL_VERIFIED_DOMAINS),
    sendingDomain: emailDomain(emailFrom),
    usdNgnRate: env.ADMIN_USD_NGN_RATE,
  },
  db: database.db,
  auth,
  email,
  storage,
  privateStorage,
  cardSecret: env.BETTER_AUTH_SECRET,
  webOrigin: env.WEB_ORIGIN,
  limiter,
  allFeatures: env.VENTO_ALL_FEATURES,
  nightAuditAnyTime: env.NIGHT_AUDIT_ANY_TIME,
  payments: { ...payments, queue: jobs?.queue },
  messages,
  channels,
  // Ask Vento (Stage 6 brick 1c): Claude (ASK_VENTO_MODEL) with a key; the scripted mock on local servers.
  askVento: env.ANTHROPIC_API_KEY
    ? new AnthropicAskVentoModel(sdkCreate(env.ANTHROPIC_API_KEY), env.ASK_VENTO_MODEL)
    : demoAllowed
      ? new MockAskVentoModel()
      : undefined,
  askVentoSupport: {
    email: env.VENTO_SUPPORT_EMAIL ?? null,
    whatsapp: env.VENTO_SUPPORT_WHATSAPP ?? null,
  },
  checkHealth: healthCheck({
    databaseUrl: env.DATABASE_URL,
    s3Endpoint: env.S3_ENDPOINT,
    jobs,
    migrations: () => checkMigrations(env.DATABASE_URL),
  }),
})

// Loudly, at start: code ahead of its database fails query by query, as a "column does not exist"
// in a job hours later. /health stays degraded until it's migrated.
void checkMigrations(env.DATABASE_URL).then((result) => {
  if (!result.ok)
    logger.error({ migrations: result.error }, `Database behind the code: ${result.error}`)
})

const server = serve({ fetch: app.fetch, port: env.API_PORT }, (info) => {
  logger.info(
    { port: info.port, jobs: Boolean(jobs) },
    `Vento Hotels API on http://localhost:${info.port} (health: /health)`,
  )
})

// Finish in-flight requests and jobs on Ctrl+C or a platform stop, then close the database pool.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => {
      Promise.allSettled([jobs?.stop(), flushErrorTracking()])
        .then(() => database.close())
        .finally(() => process.exit(0))
    })
  })
}
