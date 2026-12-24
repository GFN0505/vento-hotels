// Vento staff sign-in for the admin app (decision 0050): a second Better Auth instance on the same
// users, sessions and two-factor tables, served at /api/admin-auth/*. It differs from the hotels'
// in what it leaves out: no sign-up, no organizations, no trusted computers, no turning two-step
// off; its sessions carry adminActiveAt and their own cookie name.
import { MIN_PASSWORD_LENGTH, newId } from '@vento/shared'
import { ADMIN_IDLE_MINUTES, ADMIN_SESSION_HOURS } from '@vento/shared/admin'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { twoFactor } from 'better-auth/plugins/two-factor'
import { and, eq, isNotNull, ne } from 'drizzle-orm'
import { readableBackupCodes } from '../auth/auth.ts'
import type { Database } from '../db/client.ts'
import { accounts, sessions, twoFactors, users, verifications } from '../db/schema/auth.ts'
import { activeStaffByEmail } from './staff.ts'
import { closeOpenViews } from './support-views.ts'

export type AdminAuthSettings = {
  secret: string
  // The admin app's address (ADMIN_ORIGIN): http://localhost:5181, https://admin.ventohotels.com.
  origin: string
  rateLimit?: boolean
  // Local machines only (ADMIN_SKIP_TWO_STEP, decision 0051): no two-step at all, so sign-in never
  // asks for a code, even for someone who has set one up.
  skipTwoStep?: boolean
}

// The only endpoints open over HTTP. Everything else (sign-up, reset by email, changing the
// account, turning two-step off, organizations) answers 404 here.
const OPEN_PATHS = new Set([
  '/sign-in/email',
  '/sign-out',
  '/get-session',
  '/change-password',
  '/two-factor/enable',
  '/two-factor/get-totp-uri',
  '/two-factor/verify-totp',
  '/two-factor/verify-backup-code',
  '/two-factor/generate-backup-codes',
])

// Endpoints that act on a signed-in session: an idle one is ended here too, not only by the admin
// router, so it can't change the password or two-step after 30 minutes away.
const SESSION_PATHS = new Set([
  '/get-session',
  '/change-password',
  '/two-factor/enable',
  '/two-factor/get-totp-uri',
  '/two-factor/generate-backup-codes',
])
const IDLE_MS = ADMIN_IDLE_MINUTES * 60 * 1000

export function createAdminAuth(deps: { db: Database; settings: AdminAuthSettings }) {
  const { db, settings } = deps
  return betterAuth({
    secret: settings.secret,
    baseURL: settings.origin,
    basePath: '/api/admin-auth',
    trustedOrigins: [settings.origin],
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications,
        twoFactor: twoFactors,
      },
    }),
    // A different cookie from the hotel app's: locally both run on localhost, where cookies ignore
    // the port, and a hotel sign-in must never stand in for an admin one. SameSite=Strict: nothing
    // links into the admin, so no other site's page ever needs to arrive with the staff cookie.
    // Secure comes with an https origin (Better Auth sets it from baseURL); HttpOnly always.
    advanced: {
      cookiePrefix: 'vento-admin',
      defaultCookieAttributes: { sameSite: 'strict', httpOnly: true },
      database: { generateId: () => newId() },
    },
    rateLimit: {
      enabled: settings.rateLimit ?? true,
      window: 60,
      max: 100,
      customRules: {
        '/get-session': false,
        '/sign-in/email': { window: 600, max: 10 },
      },
    },
    // At most 12 hours from sign-in, never extended; 30 minutes idle is checked by the admin router.
    session: {
      expiresIn: ADMIN_SESSION_HOURS * 60 * 60,
      updateAge: ADMIN_SESSION_HOURS * 60 * 60,
      additionalFields: {
        adminActiveAt: { type: 'date', required: false, input: false },
      },
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => ({ data: { ...session, adminActiveAt: new Date() } }),
        },
      },
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      requireEmailVerification: false,
      minPasswordLength: MIN_PASSWORD_LENGTH,
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (!ctx.request) return
        if (!OPEN_PATHS.has(ctx.path)) throw new APIError('NOT_FOUND', { message: 'Not found' })
        if (SESSION_PATHS.has(ctx.path)) {
          const current = await getSessionFromCtx(ctx)
          const activeAt = (
            current?.session as { adminActiveAt?: Date | string | null } | undefined
          )?.adminActiveAt
          if (current && (!activeAt || Date.now() - new Date(activeAt).getTime() > IDLE_MS)) {
            await closeOpenViews(db, current.user.id, 'signed_out')
            await db.delete(sessions).where(eq(sessions.id, current.session.id))
            throw new APIError('UNAUTHORIZED', { message: 'Signed out after 30 minutes idle' })
          }
        }
        const body = (ctx.body ?? {}) as { email?: unknown; trustDevice?: unknown }
        // Only active Vento staff may sign in here; anyone else hears "wrong email or password".
        if (ctx.path === '/sign-in/email') {
          const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
          if (!(await activeStaffByEmail(db, email))) {
            throw new APIError('UNAUTHORIZED', {
              code: 'INVALID_EMAIL_OR_PASSWORD',
              message: 'Invalid email or password',
            })
          }
          // "Remember me" off: the browser forgets the session when it closes.
          ;(ctx.body as { rememberMe?: boolean }).rememberMe = false
        }
        // No "trust this computer" for staff: a code at every sign-in.
        if (ctx.path.startsWith('/two-factor/') && body.trustDevice) {
          ;(ctx.body as { trustDevice?: boolean }).trustDevice = false
        }
        if (ctx.path === '/sign-out') {
          const current = await getSessionFromCtx(ctx)
          if (current) await closeOpenViews(db, current.user.id, 'signed_out')
        }
      }),
      // A code proven (two-step turned on, or a sign-in finished) ends every other admin session of
      // that person: one opened with only a password before the code existed can't carry on, and
      // staff are signed in in one place at a time.
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/two-factor/verify-totp' || !ctx.request) return
        const current = ctx.context.newSession ?? ctx.context.session
        if (!current) return
        await db
          .delete(sessions)
          .where(
            and(
              eq(sessions.userId, current.user.id),
              ne(sessions.id, current.session.id),
              isNotNull(sessions.adminActiveAt),
            ),
          )
      }),
    },
    plugins: settings.skipTwoStep
      ? []
      : [
          twoFactor({
            issuer: 'Vento admin',
            // Trusted computers are never set (stripped above); kept short in case one slips through.
            trustDeviceMaxAge: 60,
            accountLockout: { enabled: true, maxFailedAttempts: 5, durationSeconds: 15 * 60 },
            backupCodeOptions: { customBackupCodesGenerate: readableBackupCodes },
          }),
        ],
  })
}

export type AdminAuth = ReturnType<typeof createAdminAuth>
