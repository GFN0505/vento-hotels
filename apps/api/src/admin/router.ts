// The admin router (decision 0050), served at /admin-rpc. Nothing here takes a group from a
// session, and nothing here is reachable from the hotel router. Every procedure but `me` and the
// invitation pair answers NOT_FOUND unless the caller is active Vento staff, in an admin session,
// with two-step on, and active in the last 30 minutes.
import { implement, ORPCError } from '@orpc/server'
import { ADMIN_IDLE_MINUTES, adminContract } from '@vento/shared/admin'
import { eq } from 'drizzle-orm'
import type { Auth } from '../auth/auth.ts'
import type { Database } from '../db/client.ts'
import { sessions } from '../db/schema/auth.ts'
import type { EmailProvider } from '../providers/email.ts'
import { listActivity } from './activity.ts'
import { groupUsage, listUsage } from './ask-vento-usage.ts'
import type { AdminAuth } from './auth.ts'
import { getGroup, listGroups } from './groups.ts'
import { changeOwnerEmail, sendOwnerPasswordReset, turnOffOwnerTwoStep } from './owner-help.ts'
import { failedLastDay, listProblems } from './problems.ts'
import {
  type ActiveStaff,
  acceptInvitation,
  activeStaffOf,
  getTeam,
  invitationByToken,
  inviteStaff,
  removeStaff,
  withdrawInvitation,
} from './staff.ts'
import {
  supportBills,
  supportHome,
  supportReservations,
  supportRooms,
  supportSettings,
} from './support-pages.ts'
import {
  closeOpenViews,
  currentSupportView,
  leaveSupportView,
  openSupportView,
} from './support-views.ts'
import { reactivateGroup, suspendGroup } from './suspension.ts'
import {
  setEmailSenderFor,
  setSmsSenderFor,
  switchFeatureFor,
  switchFeaturesFor,
} from './switches.ts'

export type AdminDeps = {
  db: Database
  auth: AdminAuth
  email: EmailProvider
  // The admin app's address, for invitation links.
  origin: string
  allFeatures: boolean
  // Local machines only (ADMIN_SKIP_TWO_STEP, decision 0051): staff get in without two-step.
  skipTwoStep?: boolean
  // The hotel app's sign-in and address, for an owner's reset and confirmation emails (0052).
  hotelAuth?: Auth | undefined
  webOrigin?: string | undefined
  // Hotel domains ZeptoMail has verified (EMAIL_VERIFIED_DOMAINS).
  verifiedDomains?: ReadonlySet<string> | undefined
  // The shared domain hotels send from by default, to show their whole address.
  sendingDomain?: string | undefined
  // Naira per US dollar for the Ask Vento usage cost (ADMIN_USD_NGN_RATE); unset shows dollars only.
  usdNgnRate?: string | undefined
}
export type AdminContext = AdminDeps & { headers: Headers }

const IDLE_MS = ADMIN_IDLE_MINUTES * 60 * 1000
// Activity is written at most once a minute per session.
const TOUCH_MS = 60 * 1000

const notFound = () => new ORPCError('NOT_FOUND', { message: 'Not found' })

type Signed =
  | { state: 'none' }
  | { state: 'idle' }
  | { state: 'signed_in'; sessionId: string; userId: string; twoStep: boolean; staff: ActiveStaff }

// Who is asking. An admin session is one the admin auth instance made (adminActiveAt set); a
// session idle for 30 minutes is ended here, whatever the browser thinks.
async function whoIsAsking(context: AdminContext): Promise<Signed> {
  const result = await context.auth.api.getSession({ headers: context.headers })
  if (!result) return { state: 'none' }
  const activeAt = (result.session as { adminActiveAt?: Date | string | null }).adminActiveAt
  if (!activeAt) return { state: 'none' }
  const staff = await activeStaffOf(context.db, result.user.id)
  if (!staff) return { state: 'none' }
  const last = new Date(activeAt).getTime()
  if (Date.now() - last > IDLE_MS) {
    await closeOpenViews(context.db, result.user.id, 'signed_out')
    await context.db.delete(sessions).where(eq(sessions.id, result.session.id))
    return { state: 'idle' }
  }
  if (Date.now() - last > TOUCH_MS) {
    await context.db
      .update(sessions)
      .set({ adminActiveAt: new Date() })
      .where(eq(sessions.id, result.session.id))
  }
  return {
    state: 'signed_in',
    sessionId: result.session.id,
    userId: result.user.id,
    twoStep:
      context.skipTwoStep === true ||
      Boolean((result.user as { twoFactorEnabled?: boolean }).twoFactorEnabled),
    staff,
  }
}

const base = implement(adminContract).$context<AdminContext>()

const staffOnly = base.use(async ({ context, next }) => {
  const who = await whoIsAsking(context)
  if (who.state !== 'signed_in' || !who.twoStep) throw notFound()
  return next({ context: { staff: who.staff } })
})

export const adminRouter = base.router({
  me: base.me.handler(async ({ context }) => {
    const who = await whoIsAsking(context)
    if (who.state === 'idle') return { state: 'signed_out' as const, idle: true }
    if (who.state === 'none') return { state: 'signed_out' as const, idle: false }
    if (!who.twoStep) {
      return { state: 'needs_two_step' as const, name: who.staff.name, email: who.staff.email }
    }
    return {
      state: 'ready' as const,
      staffId: who.staff.id,
      name: who.staff.name,
      email: who.staff.email,
    }
  }),
  invitation: {
    get: base.invitation.get.handler(({ context, input }) =>
      invitationByToken(context.db, input.token),
    ),
    accept: base.invitation.accept.handler(({ context, input }) =>
      acceptInvitation(context.db, input),
    ),
  },
  groups: {
    list: staffOnly.groups.list.handler(async ({ context, input }) => ({
      ...(await listGroups(context.db, input)),
      failedLastDay: await failedLastDay(context.db),
    })),
    get: staffOnly.groups.get.handler(({ context, input }) =>
      getGroup(context.db, input.id, context.allFeatures, {
        verifiedDomains: context.verifiedDomains ?? new Set(),
        sendingDomain: context.sendingDomain ?? null,
      }),
    ),
    suspend: staffOnly.groups.suspend.handler(({ context, input }) =>
      suspendGroup(context, context.staff, input),
    ),
    reactivate: staffOnly.groups.reactivate.handler(({ context, input }) =>
      reactivateGroup(context, context.staff, input),
    ),
  },
  owners: {
    turnOffTwoStep: staffOnly.owners.turnOffTwoStep.handler(({ context, input }) =>
      turnOffOwnerTwoStep(context, context.staff, input),
    ),
    sendPasswordReset: staffOnly.owners.sendPasswordReset.handler(({ context, input }) =>
      sendOwnerPasswordReset(context, context.staff, input),
    ),
    changeEmail: staffOnly.owners.changeEmail.handler(({ context, input }) =>
      changeOwnerEmail(context, context.staff, input),
    ),
  },
  switches: {
    feature: staffOnly.switches.feature.handler(({ context, input }) =>
      switchFeatureFor(context.db, context.staff, input),
    ),
    features: staffOnly.switches.features.handler(({ context, input }) =>
      switchFeaturesFor(context.db, context.staff, input),
    ),
    smsSender: staffOnly.switches.smsSender.handler(({ context, input }) =>
      setSmsSenderFor(context.db, context.staff, input),
    ),
    emailSender: staffOnly.switches.emailSender.handler(({ context, input }) =>
      setEmailSenderFor(context.db, context.staff, input, context.verifiedDomains ?? new Set()),
    ),
  },
  problems: {
    list: staffOnly.problems.list.handler(({ context, input }) => listProblems(context.db, input)),
  },
  activity: {
    list: staffOnly.activity.list.handler(({ context, input }) => listActivity(context.db, input)),
  },
  askVentoUsage: {
    list: staffOnly.askVentoUsage.list.handler(({ context, input }) =>
      listUsage(context.db, { usdNgnRate: context.usdNgnRate ?? null }, input),
    ),
    group: staffOnly.askVentoUsage.group.handler(({ context, input }) =>
      groupUsage(context.db, { usdNgnRate: context.usdNgnRate ?? null }, input),
    ),
  },
  team: {
    get: staffOnly.team.get.handler(({ context }) => getTeam(context.db, context.staff)),
    invite: staffOnly.team.invite.handler(({ context, input }) =>
      inviteStaff(context, context.staff, input),
    ),
    withdraw: staffOnly.team.withdraw.handler(({ context, input }) =>
      withdrawInvitation(context.db, context.staff, input),
    ),
    remove: staffOnly.team.remove.handler(({ context, input }) =>
      removeStaff(context.db, context.staff, input),
    ),
  },
  support: {
    open: staffOnly.support.open.handler(({ context, input }) =>
      openSupportView(context.db, context.staff, input),
    ),
    current: staffOnly.support.current.handler(({ context }) =>
      currentSupportView(context.db, context.staff),
    ),
    close: staffOnly.support.close.handler(({ context, input }) =>
      leaveSupportView(context.db, context.staff, input.viewId),
    ),
    home: staffOnly.support.home.handler(({ context, input }) =>
      supportHome(context, context.staff, input.viewId),
    ),
    reservations: staffOnly.support.reservations.handler(({ context, input }) =>
      supportReservations(context, context.staff, input),
    ),
    rooms: staffOnly.support.rooms.handler(({ context, input }) =>
      supportRooms(context, context.staff, input),
    ),
    bills: staffOnly.support.bills.handler(({ context, input }) =>
      supportBills(context, context.staff, input),
    ),
    settings: staffOnly.support.settings.handler(({ context, input }) =>
      supportSettings(context, context.staff, input.viewId),
    ),
  },
})
