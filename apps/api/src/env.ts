// The API's settings, validated once at start. A bad or missing setting stops the server with the
// setting's name (never its value) instead of failing later on the first request.
import { z } from 'zod'
import { devGuestKeyAllowed } from './guests/registration/crypto.ts'
import { infraEnvSchema, MissingSettingError } from './infra/config.ts'
import type { S3Settings } from './providers/storage.ts'

// A key copied with an empty value (ZEPTOMAIL_API_URL=) means "not set", not "not valid".
const blankAsUnset = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional())

const envSchema = infraEnvSchema.extend({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // Which server this is. Staging runs production builds too, but may load the demo seed.
  DEPLOY_ENV: z.enum(['local', 'staging', 'production']).default('local'),
  API_PORT: z.coerce.number().int().min(1).max(65_535).default(3010),
  // Signs sessions and tokens. At least 32 random characters; generate with `openssl rand -base64 32`.
  BETTER_AUTH_SECRET: z.string().min(32),
  // Where the API is reached (used in email links) and the web app's origin (trusted for cookies).
  BETTER_AUTH_URL: z.url().default('http://localhost:5180'),
  WEB_ORIGIN: z.url().default('http://localhost:5180'),
  // The Vento admin app's address (decision 0050): its sign-in cookies and invitation links.
  ADMIN_ORIGIN: z.url().default('http://localhost:5181'),
  // Local development and browser tests only: save emails as files here instead of printing them.
  EMAIL_OUTBOX_DIR: z.string().optional(),
  // Local servers only: with a real email provider's key set, the only addresses (comma-separated,
  // exact, any capitals) that get a real email. Everything else goes to the outbox or the console;
  // blank sends nothing for real. Ignored on staging and production.
  EMAIL_LOCAL_ALLOW: z.string().optional(),
  // Hotel domains ZeptoMail has verified (comma-separated), listed by the Vento team after
  // verifying each one. A hotel's own email sender can only be set on one of these.
  EMAIL_VERIFIED_DOMAINS: z.string().optional(),
  // The same for SMS with a Termii key: the only numbers (comma-separated, any common form such as
  // 0803 456 4567 or +234…, compared as E.164) that get a real SMS locally.
  SMS_LOCAL_ALLOW: z.string().optional(),
  // Development and browser tests only: every module on, released or not (decision 0021).
  // Background jobs (pg-boss) in this process. Off for processes that only serve requests.
  JOBS_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  // Object storage credentials (RustFS locally, Cloudflare R2 in production; decision 0016). Without
  // them the API runs, but uploads (hotel logos) answer "not set up". R2 uses region "auto".
  S3_REGION: z.string().trim().min(1).default('us-east-1'),
  S3_ACCESS_KEY_ID: z.string().trim().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().trim().min(1).optional(),
  S3_BUCKET: z.string().trim().min(3).optional(),
  // Guest ID photos and scans (decision 0031): a separate bucket with no public access and no CORS.
  // Defaults to "<S3_BUCKET>-private".
  S3_PRIVATE_BUCKET: z.string().trim().min(3).optional(),
  // Encrypts guest ID, passport and visa numbers (decision 0031): 32 bytes, base64. Required
  // everywhere unless ALLOW_DEV_GUEST_DATA_KEY=true on a local, non-production server.
  GUEST_DATA_KEY: z
    .string()
    .trim()
    .refine((value) => Buffer.from(value, 'base64').length === 32, '32 bytes, base64')
    .optional(),
  // Seals payment providers' secret keys and webhook tokens (brick 11b, decision 0031's envelope):
  // 32 bytes, base64, its own key. Required everywhere unless ALLOW_DEV_GUEST_DATA_KEY=true locally.
  PROVIDER_SECRETS_KEY: z
    .string()
    .trim()
    .refine((value) => Buffer.from(value, 'base64').length === 32, '32 bytes, base64')
    .optional(),
  // Where Paystack reaches this server: webhook URLs are {PUBLIC_BASE_URL}/webhooks/paystack/{token}.
  PUBLIC_BASE_URL: z.url().default('http://localhost:5180'),
  PAYSTACK_API_BASE: z.url().default('https://api.paystack.co'),
  // A Vento-owned domain whose mail is discarded: Paystack needs a customer email, never the guest's.
  PAYSTACK_CUSTOMER_EMAIL_DOMAIN: z.string().trim().min(3).default('guests.vento.invalid'),
  // Paystack's published webhook IPs, comma-separated. Unset: any address with a valid signature.
  PAYSTACK_WEBHOOK_IPS: z
    .string()
    .optional()
    .transform((value) =>
      value
        ? value
            .split(',')
            .map((ip) => ip.trim())
            .filter(Boolean)
        : undefined,
    ),
  // Guest messages (Stage 4 brick 3, decision 0039). Unset on a local server: Demo providers in
  // memory. On a real server without them, email and SMS answer "not set up".
  RESEND_API_KEY: z.string().trim().min(1).optional(),
  MESSAGES_EMAIL_FROM: z.email().default('bookings@mail.vento.ng'),
  RESEND_WEBHOOK_SECRET: z.string().trim().min(1).optional(),
  // Decision 0049: ZeptoMail wins over Resend when its key is set. The key may carry its
  // "Zoho-enczapikey " prefix or not; the from address falls back to MESSAGES_EMAIL_FROM.
  ZEPTOMAIL_API_KEY: blankAsUnset(
    z
      .string()
      .trim()
      .refine((key) => key.replace(/^zoho-enczapikey\b/i, '').trim().length > 0),
  ),
  ZEPTOMAIL_API_URL: blankAsUnset(z.url({ protocol: /^https$/ })),
  ZEPTOMAIL_FROM_ADDRESS: blankAsUnset(z.email()),
  ZEPTOMAIL_FROM_NAME: blankAsUnset(z.string().trim().min(1)),
  // The Authentication Key set on the ZeptoMail Agent's Webhooks tab; it signs every webhook.
  ZEPTOMAIL_WEBHOOK_KEY: blankAsUnset(z.string().trim().min(1)),
  TERMII_API_KEY: z.string().trim().min(1).optional(),
  TERMII_BASE_URL: z.url().default('https://api.ng.termii.com'),
  TERMII_CHANNEL: z.enum(['generic', 'dnd']).default('generic'),
  TERMII_WEBHOOK_SECRET: z.string().trim().min(1).optional(),
  META_APP_SECRET: z.string().trim().min(1).optional(),
  META_WEBHOOK_VERIFY_TOKEN: z.string().trim().min(1).optional(),
  META_GRAPH_VERSION: z
    .string()
    .regex(/^v\d+\.\d+$/)
    .default('v23.0'),
  // Booking assistant (Stage 4 brick 8) and Ask Vento (Stage 6 brick 1c): Claude through Anthropic's
  // API. Unset: the scripted mocks on local and test servers, and neither answers elsewhere.
  ANTHROPIC_API_KEY: z.string().trim().min(1).optional(),
  // Which Claude model each AI feature asks (owner, 23 Dec 2026: compare Haiku 5.5 for cost). Opus
  // and Sonnet get server-side refusal fallbacks; Haiku has none. Recorded on each turn and question.
  ASSISTANT_MODEL: z
    .string()
    .trim()
    .regex(/^claude-[a-z0-9.-]+$/, 'A Claude model id, e.g. claude-haiku-5-5')
    .default('claude-sonnet-5-5'),
  ASK_VENTO_MODEL: z
    .string()
    .trim()
    .regex(/^claude-[a-z0-9.-]+$/, 'A Claude model id, e.g. claude-haiku-5-5')
    .default('claude-haiku-5-5'),
  // Vento's own support contact, as Ask Vento gives it (brick 1g): "how do I contact Vento?" and
  // questions on the group's plan, price or invoices (no billing in Vento yet). Empty: "Contact the
  // Vento team".
  VENTO_SUPPORT_EMAIL: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.email().optional(),
  ),
  VENTO_SUPPORT_WHATSAPP: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z
      .string()
      .trim()
      .regex(/^\+[1-9][0-9]{7,14}$/, 'A phone number with its country code, e.g. +2348031234567')
      .optional(),
  ),
  // Channel manager (Stage 4 brick 4, decision 0039): Channex's API, the sandbox unless set to
  // production (https://app.channex.io/api/v1). Keys are per hotel, sealed in the database.
  CHANNEX_BASE_URL: z.url().default('https://staging.channex.io/api/v1'),
  // Error tracking (Sentry). Unset means off; logs still record every error.
  SENTRY_DSN: z.url().optional(),
  // debug, info (default), warn or error.
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).optional(),
  VENTO_ALL_FEATURES: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  // Paystack payments (decision 0056): off until Vento has a Paystack account. Off, nothing offers
  // Paystack and the booking site takes deposits by bank transfer. Requests already made are still
  // checked and recorded.
  PAYSTACK_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  // Night audit opens at any hour instead of from 23:00 (decision 0036): development and browser
  // tests only, so the demo can be run in the day. Refused in production.
  NIGHT_AUDIT_ANY_TIME: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  // The Vento admin without its required two-step sign-in (decisions 0050, 0051): local machines
  // only, so the owner can try it with a password alone. Refused on staging and production.
  ADMIN_SKIP_TWO_STEP: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  // Naira per US dollar for the admin's Ask Vento cost estimate (spec: "Ask Vento usage"). Unset or
  // empty: the page shows dollars only and asks for a rate. Not a rate any hotel's money uses.
  ADMIN_USD_NGN_RATE: z
    .string()
    .trim()
    .regex(/^\d{1,7}(\.\d{1,4})?$/, 'Naira per US dollar, e.g. 1550 or 1550.25')
    .refine((value) => Number(value) > 0, 'Above zero')
    .optional()
    .or(z.literal('').transform(() => undefined)),
})

export type Env = z.infer<typeof envSchema>

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = envSchema.safeParse(source)
  if (!result.success) {
    const setting = String(result.error.issues[0]?.path[0] ?? 'A setting')
    const missing = source[setting] === undefined || source[setting]?.trim() === ''
    throw new MissingSettingError(setting, missing ? 'is not set' : 'is not valid')
  }
  // Unreleased modules must never reach customers by a stray setting.
  if (
    (result.data.NODE_ENV === 'production' || result.data.DEPLOY_ENV === 'production') &&
    result.data.VENTO_ALL_FEATURES
  ) {
    throw new MissingSettingError('VENTO_ALL_FEATURES', 'must be off in production')
  }
  if (
    (result.data.NODE_ENV === 'production' || result.data.DEPLOY_ENV === 'production') &&
    result.data.NIGHT_AUDIT_ANY_TIME
  ) {
    throw new MissingSettingError('NIGHT_AUDIT_ANY_TIME', 'must be off in production')
  }
  if (
    result.data.ADMIN_SKIP_TWO_STEP &&
    (result.data.DEPLOY_ENV !== 'local' || result.data.NODE_ENV === 'production')
  ) {
    throw new MissingSettingError('ADMIN_SKIP_TWO_STEP', 'is only allowed on a local machine')
  }
  // The fixed development key only by explicit opt-in, never by a default (crypto.ts).
  if (!result.data.GUEST_DATA_KEY && !devGuestKeyAllowed(source)) {
    throw new MissingSettingError('GUEST_DATA_KEY', 'is not set')
  }
  if (!result.data.PROVIDER_SECRETS_KEY && !devGuestKeyAllowed(source)) {
    throw new MissingSettingError('PROVIDER_SECRETS_KEY', 'is not set')
  }
  return result.data
}

// Demo Paystack only where no real guest pays: local servers and tests (decision 0034).
export const demoPaymentsAllowed = (env: Pick<Env, 'DEPLOY_ENV' | 'NODE_ENV'>) =>
  env.DEPLOY_ENV === 'local' && env.NODE_ENV !== 'production'

// Storage settings when all of them are set, so a half-configured server fails loudly at start.
export function storageSettings(env: Env): S3Settings | undefined {
  const {
    S3_ACCESS_KEY_ID: accessKeyId,
    S3_SECRET_ACCESS_KEY: secretAccessKey,
    S3_BUCKET: bucket,
  } = env
  const given = [accessKeyId, secretAccessKey, bucket].filter(Boolean).length
  if (given === 0) return undefined
  if (!accessKeyId || !secretAccessKey || !bucket) {
    const missing = !accessKeyId
      ? 'S3_ACCESS_KEY_ID'
      : !secretAccessKey
        ? 'S3_SECRET_ACCESS_KEY'
        : 'S3_BUCKET'
    throw new MissingSettingError(missing, 'is not set (the other storage settings are)')
  }
  return { endpoint: env.S3_ENDPOINT, region: env.S3_REGION, accessKeyId, secretAccessKey, bucket }
}

// The private bucket for guest ID images: the same credentials, its own bucket.
export function privateStorageSettings(env: Env): S3Settings | undefined {
  const settings = storageSettings(env)
  if (!settings) return undefined
  return { ...settings, bucket: env.S3_PRIVATE_BUCKET ?? `${settings.bucket}-private` }
}

// Half a ZeptoMail setup still starts (decision 0049), with a warning naming what's missing.
export function zeptoMailWarnings(env: Env): string[] {
  if (!env.ZEPTOMAIL_API_KEY) return []
  return [
    ...(env.ZEPTOMAIL_FROM_ADDRESS
      ? []
      : ['ZEPTOMAIL_FROM_ADDRESS is not set: email goes from MESSAGES_EMAIL_FROM']),
    ...(env.ZEPTOMAIL_WEBHOOK_KEY
      ? []
      : ['ZEPTOMAIL_WEBHOOK_KEY is not set: ZeptoMail delivery updates are refused']),
  ]
}
