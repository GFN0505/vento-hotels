// The demo's Vento staff member (decision 0050): Seyi Bankole, with two-step already set up from a
// fixed development secret, so the owner can add it to an authenticator app and sign in to the
// admin at once. Safe to run again: an existing Seyi is left as he is. Never in production.
import { newId } from '@vento/shared'
import { hashPassword, symmetricEncrypt } from 'better-auth/crypto'
import { eq } from 'drizzle-orm'
import { readableBackupCodes } from '../auth/auth.ts'
import type { Database } from '../db/client.ts'
import { accounts, twoFactors, users } from '../db/schema/auth.ts'
import { staffAccounts } from '../db/schema/platform.ts'

export const DEMO_STAFF = { name: 'Seyi Bankole', email: 'seyi@vento.example' }
// Base32, development only: the seed prints it with a link authenticator apps understand.
export const DEMO_TOTP_SECRET = 'VENTOADMINDEMOKEYSEYIBANKOLEXXQQ'

export function demoTotpUri(): string {
  const label = encodeURIComponent(`Vento admin:${DEMO_STAFF.email}`)
  return `otpauth://totp/${label}?secret=${DEMO_TOTP_SECRET}&issuer=${encodeURIComponent('Vento admin')}&digits=6&period=30`
}

export async function seedStaff(
  db: Database,
  options: { password: string; authSecret: string; email?: string; twoStep?: boolean },
): Promise<{ status: 'created' | 'exists'; email: string }> {
  const email = options.email ?? DEMO_STAFF.email
  // Browser tests also need someone who still has to set two-step up.
  const twoStep = options.twoStep ?? true
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email))
  if (existing) return { status: 'exists', email }
  const userId = newId()
  const [passwordHash, secret, backupCodes] = await Promise.all([
    hashPassword(options.password),
    symmetricEncrypt({ key: options.authSecret, data: `base32:${DEMO_TOTP_SECRET}` }),
    symmetricEncrypt({ key: options.authSecret, data: JSON.stringify(readableBackupCodes()) }),
  ])
  await db.transaction(async (tx) => {
    await tx.insert(users).values({
      id: userId,
      name: DEMO_STAFF.name,
      email,
      emailVerified: true,
      twoFactorEnabled: twoStep,
    })
    await tx.insert(accounts).values({
      id: newId(),
      userId,
      providerId: 'credential',
      accountId: userId,
      password: passwordHash,
    })
    if (twoStep) await tx.insert(twoFactors).values({ id: newId(), userId, secret, backupCodes })
    await tx.insert(staffAccounts).values({ userId, name: DEMO_STAFF.name, email })
  })
  return { status: 'created', email }
}
