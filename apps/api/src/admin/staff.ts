// Vento staff accounts (decision 0050): invitations, joining, removal and the Team page. Staff are
// Better Auth users with a staff_accounts row and no hotel group membership.
import { createHash, randomBytes } from 'node:crypto'
import { ORPCError } from '@orpc/server'
import { isStrongPassword, newId, PASSWORD_RULE_SUMMARY } from '@vento/shared'
import { MAX_OPEN_STAFF_INVITES, STAFF_INVITE_HOURS, type Team } from '@vento/shared/admin'
import { hashPassword } from 'better-auth/crypto'
import { and, asc, count, eq, gt, isNotNull, ne, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { accounts, members, sessions, twoFactors, users } from '../db/schema/auth.ts'
import { staffAccounts, staffInvitations } from '../db/schema/platform.ts'
import type { EmailProvider } from '../providers/email.ts'
import { recordActivity, SETUP_ACTOR, type StaffActor } from './activity.ts'
import { closeOpenViews } from './support-views.ts'

type Reader = Pick<Database, 'select'>
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

export type ActiveStaff = { id: string; userId: string; name: string; email: string }

const sameEmail = (column: typeof users.email | typeof staffAccounts.email, email: string) =>
  eq(sql`lower(${column})`, email.trim().toLowerCase())

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export async function activeStaffByEmail(db: Reader, email: string): Promise<boolean> {
  if (!email) return false
  const [row] = await db
    .select({ id: staffAccounts.id })
    .from(staffAccounts)
    .innerJoin(users, eq(users.id, staffAccounts.userId))
    .where(and(sameEmail(users.email, email), eq(staffAccounts.status, 'active')))
    .limit(1)
  return Boolean(row)
}

export async function activeStaffOf(db: Reader, userId: string): Promise<ActiveStaff | undefined> {
  const [row] = await db
    .select({
      id: staffAccounts.id,
      userId: staffAccounts.userId,
      name: staffAccounts.name,
      email: staffAccounts.email,
    })
    .from(staffAccounts)
    .where(and(eq(staffAccounts.userId, userId), eq(staffAccounts.status, 'active')))
    .limit(1)
  return row
}

const inHotelGroup = () =>
  new ORPCError('BAD_REQUEST', {
    message: 'This email belongs to a hotel account. Invite a Vento email.',
  })

// One open invitation per email; a new one withdraws the old. The token goes only into the link.
async function createInvitation(
  tx: Tx,
  by: StaffActor,
  input: { name: string; email: string; reason: string },
): Promise<{ token: string; expiresAt: Date }> {
  const email = input.email.trim().toLowerCase()
  const [member] = await tx
    .select({ id: members.id })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(sameEmail(users.email, email))
    .limit(1)
  if (member) throw inHotelGroup()
  const [staff] = await tx
    .select({ id: staffAccounts.id })
    .from(staffAccounts)
    .where(and(sameEmail(staffAccounts.email, email), eq(staffAccounts.status, 'active')))
  if (staff) {
    throw new ORPCError('CONFLICT', { message: `${email} is already on the Vento team.` })
  }
  await tx
    .update(staffInvitations)
    .set({ status: 'withdrawn' })
    .where(and(eq(staffInvitations.email, email), eq(staffInvitations.status, 'pending')))
  const [open] = await tx
    .select({ n: count() })
    .from(staffInvitations)
    .where(and(eq(staffInvitations.status, 'pending'), gt(staffInvitations.expiresAt, new Date())))
  if ((open?.n ?? 0) >= MAX_OPEN_STAFF_INVITES) {
    throw new ORPCError('BAD_REQUEST', {
      message: `There are already ${MAX_OPEN_STAFF_INVITES} open invitations. Withdraw one first.`,
    })
  }
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + STAFF_INVITE_HOURS * 60 * 60 * 1000)
  const [row] = await tx
    .insert(staffInvitations)
    .values({
      email,
      name: input.name.trim(),
      tokenHash: hashToken(token),
      invitedBy: by.id,
      expiresAt,
    })
    .returning({ id: staffInvitations.id })
  await recordActivity(tx, by, {
    action: 'staff.invited',
    after: { invitationId: row?.id, name: input.name.trim(), email },
    reason: input.reason,
  })
  return { token, expiresAt }
}

export function joinLink(origin: string, token: string): string {
  return `${origin.replace(/\/$/, '')}/join/${token}`
}

export async function inviteStaff(
  deps: { db: Database; email: EmailProvider; origin: string },
  by: ActiveStaff,
  input: { name: string; email: string; reason: string },
) {
  const { token } = await deps.db.transaction((tx) => createInvitation(tx, by, input))
  await deps.email.send({
    to: input.email,
    subject: 'Join the Vento team',
    text: `${by.name} invited you to the Vento admin. Use this link within ${STAFF_INVITE_HOURS} hours to choose a password and set up two-step sign-in.\n${joinLink(deps.origin, token)}`,
  })
  return { ok: true as const }
}

// `pnpm staff invite --bootstrap`: the first staff member, only while there is none.
export async function bootstrapInvite(
  db: Database,
  origin: string,
  input: { name: string; email: string },
): Promise<string> {
  const token = await db.transaction(async (tx) => {
    // Serialises two bootstraps run at once.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('vento-staff-bootstrap'))`)
    const [active] = await tx
      .select({ n: count() })
      .from(staffAccounts)
      .where(eq(staffAccounts.status, 'active'))
    if ((active?.n ?? 0) > 0) {
      throw new ORPCError('CONFLICT', {
        message: 'There is already a Vento staff member. Invite from the admin app’s Team page.',
      })
    }
    const created = await createInvitation(tx, SETUP_ACTOR, {
      ...input,
      reason: 'First Vento staff member (bootstrap)',
    })
    return created.token
  })
  return joinLink(origin, token)
}

const unusable = () =>
  new ORPCError('NOT_FOUND', {
    message:
      'This invitation has expired or was already used. Ask a Vento colleague for a new one.',
  })

async function liveInvitation(db: Reader, token: string) {
  const [row] = await db
    .select()
    .from(staffInvitations)
    .where(eq(staffInvitations.tokenHash, hashToken(token)))
  if (!row || row.status !== 'pending' || row.expiresAt <= new Date()) throw unusable()
  return row
}

export async function invitationByToken(db: Reader, token: string) {
  const row = await liveInvitation(db, token)
  return { name: row.name, email: row.email }
}

// Chooses the password and creates (or reopens) the staff account. Two-step is set up next, at
// first sign-in; until then the admin router opens nothing else.
export async function acceptInvitation(db: Database, input: { token: string; password: string }) {
  if (!isStrongPassword(input.password)) {
    throw new ORPCError('BAD_REQUEST', { message: PASSWORD_RULE_SUMMARY })
  }
  // A junk token is refused before the (slow) password hash.
  await liveInvitation(db, input.token)
  const passwordHash = await hashPassword(input.password)
  return db.transaction(async (tx) => {
    const [invite] = await tx
      .select()
      .from(staffInvitations)
      .where(eq(staffInvitations.tokenHash, hashToken(input.token)))
      .for('update')
    if (!invite || invite.status !== 'pending' || invite.expiresAt <= new Date()) throw unusable()
    const [existing] = await tx
      .select({ id: users.id })
      .from(users)
      .where(sameEmail(users.email, invite.email))
    let userId = existing?.id
    if (userId) {
      const [member] = await tx
        .select({ id: members.id })
        .from(members)
        .where(eq(members.userId, userId))
        .limit(1)
      if (member) throw inHotelGroup()
      // A removed colleague coming back: a fresh password and a fresh authenticator.
      await tx.delete(accounts).where(eq(accounts.userId, userId))
      await tx.delete(twoFactors).where(eq(twoFactors.userId, userId))
      await tx
        .update(users)
        .set({ name: invite.name, twoFactorEnabled: false, emailVerified: true })
        .where(eq(users.id, userId))
    } else {
      userId = newId()
      await tx
        .insert(users)
        .values({ id: userId, name: invite.name, email: invite.email, emailVerified: true })
    }
    await tx.insert(accounts).values({
      id: newId(),
      userId,
      providerId: 'credential',
      accountId: userId,
      password: passwordHash,
    })
    const [staff] = await tx
      .insert(staffAccounts)
      .values({ userId, name: invite.name, email: invite.email, invitedBy: invite.invitedBy })
      .onConflictDoUpdate({
        target: staffAccounts.userId,
        set: {
          name: invite.name,
          email: invite.email,
          status: 'active',
          invitedBy: invite.invitedBy,
          joinedAt: new Date(),
          removedAt: null,
          updatedAt: new Date(),
        },
      })
      .returning({ id: staffAccounts.id })
    await tx
      .update(staffInvitations)
      .set({ status: 'accepted', acceptedAt: new Date() })
      .where(eq(staffInvitations.id, invite.id))
    await recordActivity(
      tx,
      { id: staff?.id ?? null, name: invite.name },
      { action: 'staff.joined', after: { email: invite.email } },
    )
    return { email: invite.email }
  })
}

export async function getTeam(db: Reader, me: ActiveStaff): Promise<Team> {
  const [staff, invitations] = await Promise.all([
    db.select().from(staffAccounts).orderBy(asc(staffAccounts.status), asc(staffAccounts.name)),
    db
      .select()
      .from(staffInvitations)
      .where(
        and(eq(staffInvitations.status, 'pending'), gt(staffInvitations.expiresAt, new Date())),
      )
      .orderBy(asc(staffInvitations.createdAt)),
  ])
  return {
    staff: staff.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      status: row.status,
      joinedAt: row.joinedAt.toISOString(),
      removedAt: row.removedAt?.toISOString() ?? null,
      you: row.id === me.id,
    })),
    invitations: invitations.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      expiresAt: row.expiresAt.toISOString(),
    })),
  }
}

export async function withdrawInvitation(
  db: Database,
  by: ActiveStaff,
  input: { invitationId: string; reason: string },
) {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(staffInvitations)
      .set({ status: 'withdrawn' })
      .where(
        and(eq(staffInvitations.id, input.invitationId), eq(staffInvitations.status, 'pending')),
      )
      .returning({ email: staffInvitations.email, name: staffInvitations.name })
    if (!row) throw new ORPCError('NOT_FOUND', { message: 'That invitation is no longer open.' })
    await recordActivity(tx, by, {
      action: 'staff.invitation_withdrawn',
      before: { email: row.email, name: row.name },
      reason: input.reason,
    })
  })
  return { ok: true as const }
}

// Closes the account at once: admin sessions end, the authenticator is removed, the name stays on
// past activity. Nobody removes themselves, so there is always at least one active staff member.
export async function removeStaff(
  db: Database,
  by: ActiveStaff,
  input: { staffId: string; reason: string },
) {
  if (input.staffId === by.id) {
    throw new ORPCError('BAD_REQUEST', { message: "You can't remove yourself." })
  }
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(staffAccounts)
      .set({ status: 'removed', removedAt: new Date() })
      .where(and(eq(staffAccounts.id, input.staffId), eq(staffAccounts.status, 'active')))
      .returning({ userId: staffAccounts.userId, name: staffAccounts.name })
    if (!row) throw new ORPCError('NOT_FOUND', { message: 'That person is not on the team.' })
    await tx
      .delete(sessions)
      .where(and(eq(sessions.userId, row.userId), isNotNull(sessions.adminActiveAt)))
    await tx.delete(twoFactors).where(eq(twoFactors.userId, row.userId))
    await tx.update(users).set({ twoFactorEnabled: false }).where(eq(users.id, row.userId))
    await closeOpenViews(tx, row.userId, 'removed')
    await recordActivity(tx, by, {
      action: 'staff.removed',
      before: { staffId: input.staffId, name: row.name },
      reason: input.reason,
    })
  })
  return { ok: true as const }
}

// For `pnpm staff list`.
export async function listStaff(db: Reader) {
  return db
    .select({
      name: staffAccounts.name,
      email: staffAccounts.email,
      status: staffAccounts.status,
      twoStep: users.twoFactorEnabled,
    })
    .from(staffAccounts)
    .innerJoin(users, eq(users.id, staffAccounts.userId))
    .where(ne(staffAccounts.status, 'removed'))
    .orderBy(asc(staffAccounts.name))
}
