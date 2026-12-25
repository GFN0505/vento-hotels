// Getting a locked-out owner back in (decision 0052): turn off two-step, send the hotel app's reset
// link, or change the sign-in email. Owners of the given group only. Each writes the group's audit
// log ("{name} (Vento)") and the platform trail with the reason, and emails the owner: these could
// take over an account, so the owner always hears what Vento did.
import { ORPCError } from '@orpc/server'
import { and, eq, isNull, like, ne, sql } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import type { Auth } from '../auth/auth.ts'
import type { Database } from '../db/client.ts'
import {
  members,
  organizations,
  sessions,
  twoFactors,
  users,
  verifications,
} from '../db/schema/auth.ts'
import { staffAccounts } from '../db/schema/platform.ts'
import { securityAlert } from '../email/vento.ts'
import type { EmailProvider } from '../providers/email.ts'
import { auditName, recordActivity } from './activity.ts'
import type { ActiveStaff } from './staff.ts'

export type OwnerHelpDeps = {
  db: Database
  email: EmailProvider
  // The hotel app's own sign-in, for its reset and confirmation emails.
  hotelAuth?: Auth | undefined
  webOrigin?: string | undefined
}
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
type Input = { organizationId: string; userId: string; reason: string }

const notFound = () => new ORPCError('NOT_FOUND', { message: 'No such owner in this group.' })

// The owner, if they are an owner of this group and not Vento staff.
async function ownerOf(db: Database, input: Input) {
  const [row] = await db
    .select({
      userId: users.id,
      name: users.name,
      email: users.email,
      twoStep: users.twoFactorEnabled,
      groupName: organizations.name,
    })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .innerJoin(organizations, eq(organizations.id, members.organizationId))
    .where(
      and(
        eq(members.organizationId, input.organizationId),
        eq(members.userId, input.userId),
        eq(members.role, 'owner'),
      ),
    )
    .limit(1)
  if (!row) throw notFound()
  const [staff] = await db
    .select({ id: staffAccounts.id })
    .from(staffAccounts)
    .where(eq(staffAccounts.userId, row.userId))
    .limit(1)
  if (staff) throw notFound()
  return row
}

async function record(
  tx: Tx,
  staff: ActiveStaff,
  input: Input,
  action: string,
  change: { before: unknown; after: unknown },
) {
  await recordSystemAudit(
    tx,
    input.organizationId,
    { action, entityType: 'user', entityId: input.userId, ...change, reason: input.reason },
    auditName(staff),
  )
  await recordActivity(tx, staff, {
    action,
    organizationId: input.organizationId,
    ...change,
    reason: input.reason,
  })
}

// Every hotel session of theirs ends (admin sessions are never theirs: they aren't staff).
const endHotelSessions = (tx: Tx, userId: string) =>
  tx.delete(sessions).where(and(eq(sessions.userId, userId), isNull(sessions.adminActiveAt)))

export async function turnOffOwnerTwoStep(deps: OwnerHelpDeps, staff: ActiveStaff, input: Input) {
  const owner = await ownerOf(deps.db, input)
  if (!owner.twoStep) {
    throw new ORPCError('BAD_REQUEST', { message: `${owner.name} doesn't have two-step on.` })
  }
  await deps.db.transaction(async (tx) => {
    await tx.delete(twoFactors).where(eq(twoFactors.userId, owner.userId))
    await tx.update(users).set({ twoFactorEnabled: false }).where(eq(users.id, owner.userId))
    await endHotelSessions(tx, owner.userId)
    await record(tx, staff, input, 'user.two_step_turned_off', {
      before: { twoStep: 'on' },
      after: { twoStep: 'off', email: owner.email },
    })
  })
  await deps.email.send({
    to: owner.email,
    ...securityAlert({
      subject: 'Vento turned off two-step sign-in on your account',
      text: `${staff.name} at Vento turned off two-step sign-in on your account, as you asked (${input.reason}). Sign in with your password, then set it up again in Settings.\nIf you didn't ask for this, call Vento at once.`,
      title: 'Two-step sign-in is off',
      body: [
        `${staff.name} at Vento turned off two-step sign-in on your account, as you asked (${input.reason}). Sign in with your password, then set it up again in Settings.`,
      ],
      security: "If you didn't ask for this, call Vento at once.",
    }),
  })
  return { ok: true as const }
}

export async function sendOwnerPasswordReset(
  deps: OwnerHelpDeps,
  staff: ActiveStaff,
  input: Input,
) {
  if (!deps.hotelAuth || !deps.webOrigin) {
    throw new ORPCError('INTERNAL_SERVER_ERROR', { message: 'Reset emails are not set up here.' })
  }
  const owner = await ownerOf(deps.db, input)
  // The hotel app's own reset email and link (30 minutes, design 24); recorded once it has gone.
  await deps.hotelAuth.api.requestPasswordReset({
    body: { email: owner.email, redirectTo: `${deps.webOrigin}/reset-password` },
  })
  await deps.db.transaction((tx) =>
    record(tx, staff, input, 'user.password_reset_sent', {
      before: null,
      after: { email: owner.email },
    }),
  )
  return { ok: true as const }
}

export async function changeOwnerEmail(
  deps: OwnerHelpDeps,
  staff: ActiveStaff,
  input: Input & { email: string },
) {
  if (!deps.hotelAuth || !deps.webOrigin) {
    throw new ORPCError('INTERNAL_SERVER_ERROR', {
      message: 'Confirmation emails are not set up here.',
    })
  }
  const owner = await ownerOf(deps.db, input)
  const email = input.email.trim().toLowerCase()
  if (email === owner.email.toLowerCase()) {
    throw new ORPCError('BAD_REQUEST', { message: 'That is already their sign-in email.' })
  }
  const taken = await deps.db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(sql`lower(${users.email})`, email), ne(users.id, owner.userId)))
    .limit(1)
  const staffEmail = await deps.db
    .select({ id: staffAccounts.id })
    .from(staffAccounts)
    .where(eq(sql`lower(${staffAccounts.email})`, email))
    .limit(1)
  if (taken.length > 0 || staffEmail.length > 0) {
    throw new ORPCError('BAD_REQUEST', { message: 'Another account already uses that email.' })
  }
  await deps.db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ email, emailVerified: false, updatedAt: new Date() })
      .where(eq(users.id, owner.userId))
    await endHotelSessions(tx, owner.userId)
    // A reset link sent to the old address stops working with it.
    await tx
      .delete(verifications)
      .where(
        and(
          like(verifications.identifier, 'reset-password:%'),
          eq(verifications.value, owner.userId),
        ),
      )
    await record(tx, staff, input, 'user.email_changed', {
      before: { email: owner.email },
      after: { email },
    })
  })
  await deps.email.send({
    to: owner.email,
    ...securityAlert({
      subject: 'Vento changed the sign-in email on your account',
      text: `${staff.name} at Vento changed the sign-in email on your account to ${email} (${input.reason}). From now on, sign in with ${email}.\nIf you didn't ask for this, call Vento at once.`,
      title: 'Your sign-in email changed',
      body: [
        `${staff.name} at Vento changed the sign-in email on your account to ${email} (${input.reason}). From now on, sign in with ${email}.`,
      ],
      security: "If you didn't ask for this, call Vento at once.",
    }),
  })
  // The hotel app's own confirmation email to the new address: sign-in needs a confirmed email.
  // The change is saved either way; a failed send is said, and "Send reset link" or the sign-in
  // page's "send it again" can follow.
  const confirmationSent = await deps.hotelAuth.api
    .sendVerificationEmail({ body: { email, callbackURL: `${deps.webOrigin}/` } })
    .then(
      () => true,
      () => false,
    )
  return { email, confirmationSent }
}
