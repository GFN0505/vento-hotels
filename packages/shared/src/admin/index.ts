// The Vento admin's contract (decision 0050). Imported as `@vento/shared/admin`, never from the
// package root, so the hotel app's bundle never carries it. Served at /admin-rpc by its own router.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { homeHotelSchema } from '../contracts/home.ts'
import { reservationRowSchema } from '../contracts/reservations.ts'
import { roomViewSchema } from '../contracts/rooms.ts'
import { calendarDateSchema } from '../dates.ts'
import { featureSchema } from '../features.ts'
import { idSchema } from '../ids.ts'
import { pageQuerySchema, pageSchema } from '../pagination.ts'

// Every change from the admin says why (spec: "Switches").
export const adminReasonSchema = z
  .string()
  .trim()
  .min(3, 'Add a reason so the activity says why')
  .max(500)

// The idle limit and the most a sign-in lasts (spec: "Sign in"); the web app counts down from these.
export const ADMIN_IDLE_MINUTES = 30
export const ADMIN_SESSION_HOURS = 12
export const SUPPORT_VIEW_MINUTES = 60
export const STAFF_INVITE_HOURS = 48
export const MAX_OPEN_STAFF_INVITES = 5

// --- Staff ---------------------------------------------------------------------------------------

export const adminMeSchema = z.discriminatedUnion('state', [
  // idle: signed out after 30 minutes without activity (the sign-in page says so).
  z.object({ state: z.literal('signed_out'), idle: z.boolean() }),
  // Signed in with a password; two-step must be set up before anything else opens.
  z.object({ state: z.literal('needs_two_step'), name: z.string(), email: z.string() }),
  z.object({
    state: z.literal('ready'),
    staffId: idSchema,
    name: z.string(),
    email: z.string(),
  }),
])
export type AdminMe = z.infer<typeof adminMeSchema>

export const staffInvitationViewSchema = z.object({ name: z.string(), email: z.string() })

export const acceptStaffInvitationSchema = z.object({
  token: z.string().min(16).max(200),
  password: z.string().min(1).max(200),
})

export const staffRowSchema = z.object({
  id: idSchema,
  name: z.string(),
  email: z.string(),
  status: z.enum(['active', 'removed']),
  joinedAt: z.iso.datetime(),
  removedAt: z.iso.datetime().nullable(),
  you: z.boolean(),
})
export const staffInviteRowSchema = z.object({
  id: idSchema,
  name: z.string(),
  email: z.string(),
  expiresAt: z.iso.datetime(),
})
export const teamSchema = z.object({
  staff: z.array(staffRowSchema),
  invitations: z.array(staffInviteRowSchema),
})
export type Team = z.infer<typeof teamSchema>

export const inviteStaffSchema = z.object({
  name: z.string().trim().min(2, 'Enter their name').max(120),
  email: z.email('Enter an email address').trim().toLowerCase().max(200),
  reason: adminReasonSchema,
})

// --- Groups --------------------------------------------------------------------------------------

export const listGroupsSchema = pageQuerySchema.extend({
  q: z.string().trim().max(120).optional(),
})

export const groupRowSchema = z.object({
  id: idSchema,
  name: z.string(),
  slug: z.string(),
  ownerName: z.string().nullable(),
  ownerEmail: z.string().nullable(),
  hotels: z.number().int(),
  modulesOn: z.number().int(),
  suspended: z.boolean(),
  createdAt: z.iso.datetime(),
})
export type GroupRow = z.infer<typeof groupRowSchema>

export const groupsPageSchema = pageSchema(groupRowSchema).extend({
  // Failed sends and jobs in the last 24 hours, for the Problems link.
  failedLastDay: z.number().int(),
  // Every group on Vento, whatever the search.
  allGroups: z.number().int(),
})

export const groupFeatureSchema = z.object({
  feature: featureSchema,
  label: z.string(),
  // Paid add-ons sit inside a module (decision 0021's `module`), e.g. Ask Vento in Analytics.
  addOnOf: z.string().nullable(),
  on: z.boolean(),
  why: z.enum(['released', 'not released', 'switched on', 'switched off']),
  reason: z.string().nullable(),
})
export type GroupFeature = z.infer<typeof groupFeatureSchema>

export const groupHotelSchema = z.object({
  id: idSchema,
  name: z.string(),
  bookingPrefix: z.string().nullable(),
  state: z.string().nullable(),
  liveSince: calendarDateSchema.nullable(),
  archived: z.boolean(),
  smsSender: z.string(),
  // The hotel's own address (decision 0049), or null when it sends from the shared domain.
  emailFromAddress: z.string().nullable(),
  // Whether that address's domain is listed as verified in ZeptoMail; null on the shared domain.
  emailVerified: z.boolean().nullable(),
  emailSender: z.string(),
  // Its whole address on the shared domain, e.g. kora-abuja@mail.vento.ng (null if unknown).
  sharedAddress: z.string().nullable(),
})
export type GroupHotel = z.infer<typeof groupHotelSchema>

export const activityRowSchema = z.object({
  id: idSchema,
  at: z.iso.datetime(),
  staffName: z.string(),
  action: z.string(),
  groupName: z.string().nullable(),
  hotelName: z.string().nullable(),
  before: z.unknown(),
  after: z.unknown(),
  reason: z.string().nullable(),
})
export type ActivityRow = z.infer<typeof activityRowSchema>

// Decision 0052: a suspended group shows who suspended it, when and why.
export const groupSuspensionSchema = z.object({
  at: z.iso.datetime(),
  staffName: z.string(),
  reason: z.string(),
})

// The group's owners, for "Help an owner sign in" (decision 0052).
export const groupOwnerSchema = z.object({
  userId: idSchema,
  name: z.string(),
  email: z.string(),
  emailConfirmed: z.boolean(),
  twoStep: z.boolean(),
})
export type GroupOwner = z.infer<typeof groupOwnerSchema>

export const groupDetailSchema = z.object({
  id: idSchema,
  name: z.string(),
  slug: z.string(),
  createdAt: z.iso.datetime(),
  ownerName: z.string().nullable(),
  ownerEmail: z.string().nullable(),
  hotels: z.array(groupHotelSchema),
  features: z.array(groupFeatureSchema),
  suspension: groupSuspensionSchema.nullable(),
  owners: z.array(groupOwnerSchema),
  recentActivity: z.array(activityRowSchema),
  // True only where VENTO_ALL_FEATURES is set (local machines): hotels there see every module
  // whatever the switches say.
  everythingOnHere: z.boolean(),
})
export type GroupDetail = z.infer<typeof groupDetailSchema>

export const switchFeatureSchema = z.object({
  organizationId: idSchema,
  feature: featureSchema,
  to: z.enum(['on', 'off', 'reset']),
  reason: adminReasonSchema,
})

export const groupStatusChangeSchema = z.object({
  organizationId: idSchema,
  reason: adminReasonSchema,
})

export const ownerHelpSchema = z.object({
  organizationId: idSchema,
  userId: idSchema,
  reason: adminReasonSchema,
})

export const changeOwnerEmailSchema = ownerHelpSchema.extend({
  email: z.string().trim().toLowerCase().pipe(z.email('Enter an email like name@example.com')),
})

// The group page's bulk selection: the chosen features all switched the same way, one reason.
export const switchFeaturesSchema = z.object({
  organizationId: idSchema,
  features: z.array(featureSchema).min(1),
  to: z.enum(['on', 'off', 'reset']),
  reason: adminReasonSchema,
})

// "default" goes back to Vento's own sender, as on the command line.
export const setSmsSenderSchema = z.object({
  organizationId: idSchema,
  propertyId: idSchema,
  sender: z.string().trim().min(1).max(11),
  reason: adminReasonSchema,
})
export const setEmailSenderSchema = z.object({
  organizationId: idSchema,
  propertyId: idSchema,
  address: z.string().trim().min(1).max(200),
  reason: adminReasonSchema,
})

// --- Problems ------------------------------------------------------------------------------------

export const PROBLEM_KINDS = ['guest_message', 'statement_email', 'payslip_email', 'job'] as const
export const problemRowSchema = z.object({
  id: z.string(),
  kind: z.enum(PROBLEM_KINDS),
  // "Pre-arrival message · WhatsApp", "Email", "Night audit run"…
  what: z.string(),
  groupName: z.string().nullable(),
  hotelName: z.string().nullable(),
  // In plain words, for the Problems table.
  reason: z.string(),
  // The technical detail behind "Details": a provider's reason, or a job's whole error (its cause
  // first, a query's parameters cut off), masked; never a text, recipient or payload.
  error: z.string().nullable(),
  tries: z.number().int().nullable(),
  at: z.iso.datetime(),
})
export type ProblemRow = z.infer<typeof problemRowSchema>

export const listActivitySchema = pageQuerySchema.extend({ organizationId: idSchema.optional() })

// --- Support view --------------------------------------------------------------------------------

// A stay in house with what its folios say: charged so far (room nights and extras), and the
// balance (charged less paid), the same sum as the night audit's balance. `total` stays the booked
// room total.
export const supportBillRowSchema = reservationRowSchema.extend({
  // Everything charged to its folios so far, room nights and extras.
  charged: z.string(),
  balance: z.string(),
})
export type SupportBillRow = z.infer<typeof supportBillRowSchema>

export const openSupportViewSchema = z.object({
  organizationId: idSchema,
  propertyId: idSchema,
  reason: adminReasonSchema,
})
export const supportViewSchema = z.object({
  id: idSchema,
  organizationId: idSchema,
  groupName: z.string(),
  propertyId: idSchema,
  hotelName: z.string(),
  reason: z.string(),
  openedAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
})
export type SupportView = z.infer<typeof supportViewSchema>

const inView = z.object({ viewId: idSchema })
// No search: the hotel's search matches guest phones and emails, which would get round the masking.
export const supportReservationsSchema = inView.extend(pageQuerySchema.shape)
export const supportPageSchema = inView.extend(pageQuerySchema.shape)

export const supportSettingsSchema = z.object({
  name: z.string(),
  bookingPrefix: z.string().nullable(),
  state: z.string().nullable(),
  timeZone: z.string(),
  businessDate: calendarDateSchema,
  liveSince: calendarDateSchema.nullable(),
  checkInTime: z.string(),
  checkOutTime: z.string(),
  smsSender: z.string(),
  emailFromAddress: z.string().nullable(),
  emailSender: z.string(),
  modulesOn: z.array(z.string()),
  everythingOnHere: z.boolean(),
  rooms: z.number().int(),
  roomTypes: z.number().int(),
})
export type SupportSettings = z.infer<typeof supportSettingsSchema>

// --- Ask Vento usage -----------------------------------------------------------------------------

// Lagos days: today, the last 7 or 30 days (today included), or this month so far.
export const USAGE_PERIODS = ['today', '7d', '30d', 'month'] as const
export const usagePeriodSchema = z.enum(USAGE_PERIODS)
export type UsagePeriod = z.infer<typeof usagePeriodSchema>

// Counts and tokens only: never a question, an answer or the tools' figures (spec: "Ask Vento
// usage"). Questions still waiting for the model are left out until they end.
export const usageTotalsSchema = z.object({
  questions: z.number().int(),
  answered: z.number().int(),
  // The model had no tool for it and said so.
  cantAnswer: z.number().int(),
  refused: z.number().int(),
  // Timed out or the model's service failed.
  failed: z.number().int(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  // An estimate from the configured per-model prices, to 4 decimal places; null when a model used
  // has no price configured.
  costUsd: z.string().nullable(),
  // costUsd at the ADMIN_USD_NGN_RATE setting, to 2 decimal places; null with no rate set.
  costNgn: z.string().nullable(),
})
export type UsageTotals = z.infer<typeof usageTotalsSchema>

export const usageRangeSchema = z.object({
  period: usagePeriodSchema,
  from: calendarDateSchema,
  to: calendarDateSchema,
  // Naira per US dollar used for costNgn, or null when the setting is empty.
  usdNgnRate: z.string().nullable(),
  // The dollar prices per million tokens behind the estimate, and when they were last checked.
  prices: z.array(
    z.object({
      model: z.string(),
      inputPerMillion: z.string(),
      outputPerMillion: z.string(),
      checkedOn: calendarDateSchema,
    }),
  ),
})

export const usageGroupRowSchema = usageTotalsSchema.extend({
  organizationId: idSchema,
  groupName: z.string(),
})
export type UsageGroupRow = z.infer<typeof usageGroupRowSchema>

export const listUsageSchema = pageQuerySchema.extend({ period: usagePeriodSchema.default('7d') })

export const usagePageSchema = pageSchema(usageGroupRowSchema).extend({
  range: usageRangeSchema,
  // Every group's questions in the period, whatever the page.
  allGroups: usageTotalsSchema,
})

export const groupUsageSchema = pageQuerySchema.extend({
  organizationId: idSchema,
  period: usagePeriodSchema.default('7d'),
})

// A person by name and count, nothing they asked.
export const usagePersonSchema = z.object({
  memberId: idSchema,
  name: z.string(),
  questions: z.number().int(),
})
export type UsagePerson = z.infer<typeof usagePersonSchema>

export const groupUsageDetailSchema = z.object({
  organizationId: idSchema,
  groupName: z.string(),
  range: usageRangeSchema,
  totals: usageTotalsSchema,
  // The group's daily limit per person today, and the days in the period someone reached it.
  dailyLimit: z.number().int(),
  capHitDays: z.number().int(),
  // Busiest first.
  people: pageSchema(usagePersonSchema),
})
export type GroupUsageDetail = z.infer<typeof groupUsageDetailSchema>

// --- The contract --------------------------------------------------------------------------------

export const adminContract = {
  me: oc.output(adminMeSchema),
  invitation: {
    get: oc
      .input(z.object({ token: z.string().min(16).max(200) }))
      .output(staffInvitationViewSchema),
    accept: oc.input(acceptStaffInvitationSchema).output(z.object({ email: z.string() })),
  },
  groups: {
    list: oc.input(listGroupsSchema).output(groupsPageSchema),
    get: oc.input(z.object({ id: idSchema })).output(groupDetailSchema),
    suspend: oc.input(groupStatusChangeSchema).output(z.object({ ok: z.literal(true) })),
    reactivate: oc.input(groupStatusChangeSchema).output(z.object({ ok: z.literal(true) })),
  },
  owners: {
    turnOffTwoStep: oc.input(ownerHelpSchema).output(z.object({ ok: z.literal(true) })),
    sendPasswordReset: oc.input(ownerHelpSchema).output(z.object({ ok: z.literal(true) })),
    changeEmail: oc
      .input(changeOwnerEmailSchema)
      .output(z.object({ email: z.string(), confirmationSent: z.boolean() })),
  },
  switches: {
    feature: oc.input(switchFeatureSchema).output(z.object({ ok: z.literal(true) })),
    features: oc
      .input(switchFeaturesSchema)
      .output(z.object({ ok: z.literal(true), count: z.number().int() })),
    smsSender: oc.input(setSmsSenderSchema).output(z.object({ sender: z.string() })),
    emailSender: oc
      .input(setEmailSenderSchema)
      .output(z.object({ address: z.string().nullable() })),
  },
  problems: {
    list: oc.input(pageQuerySchema).output(pageSchema(problemRowSchema)),
  },
  activity: {
    list: oc.input(listActivitySchema).output(pageSchema(activityRowSchema)),
  },
  askVentoUsage: {
    list: oc.input(listUsageSchema).output(usagePageSchema),
    group: oc.input(groupUsageSchema).output(groupUsageDetailSchema),
  },
  team: {
    get: oc.output(teamSchema),
    invite: oc.input(inviteStaffSchema).output(z.object({ ok: z.literal(true) })),
    withdraw: oc
      .input(z.object({ invitationId: idSchema, reason: adminReasonSchema }))
      .output(z.object({ ok: z.literal(true) })),
    remove: oc
      .input(z.object({ staffId: idSchema, reason: adminReasonSchema }))
      .output(z.object({ ok: z.literal(true) })),
  },
  support: {
    open: oc.input(openSupportViewSchema).output(supportViewSchema),
    current: oc.output(supportViewSchema.nullable()),
    close: oc.input(inView).output(z.object({ ok: z.literal(true) })),
    home: oc.input(inView).output(homeHotelSchema),
    reservations: oc.input(supportReservationsSchema).output(pageSchema(reservationRowSchema)),
    rooms: oc.input(supportPageSchema).output(pageSchema(roomViewSchema)),
    bills: oc.input(supportPageSchema).output(pageSchema(supportBillRowSchema)),
    settings: oc.input(inView).output(supportSettingsSchema),
  },
}
export type AdminContract = typeof adminContract
