// Implements the shared contract. Middleware runs in order: who is asking (session), which
// organization (from the session, never from input), then which properties they may see.
import { implement, ORPCError } from '@orpc/server'
import { contract } from '@vento/shared'
import { analyticsOnTheBooks } from './analytics/on-the-books.ts'
import { analyticsOverview } from './analytics/overview.ts'
import * as approvals from './approvals/service.ts'
import { askVento, conversation, recentQuestions } from './ask-vento/ask.ts'
import type { SupportContact } from './ask-vento/help/about.ts'
import { letAssistantAnswer } from './assistant/hand-back.ts'
import { getAssistant, recentAnswers, saveAssistant } from './assistant/settings.ts'
import type { Auth } from './auth/auth.ts'
import * as bankLinks from './bank/link.ts'
import * as moneyOut from './bank/money-out.ts'
import * as bankReconcile from './bank/reconcile.ts'
import { keepRoom } from './booking-site/free-hold.ts'
import * as bookingSite from './booking-site/settings.ts'
import * as drawers from './cash/drawers/service.ts'
import { closeShift } from './cash/shifts/close.ts'
import { countLines, submitCount } from './cash/shifts/count.ts'
import { openShift } from './cash/shifts/open.ts'
import { getShift, listShifts, myShift } from './cash/shifts/read.ts'
import type { ChannelSettings } from './channels/context.ts'
import { sendDemoBooking } from './channels/ingest/demo.ts'
import * as channelIncoming from './channels/ingest/incoming.ts'
import * as channelLog from './channels/log.ts'
import * as channelSetup from './channels/settings.ts'
import * as allocations from './city-ledger/allocations.ts'
import * as creditNotes from './city-ledger/credit-notes.ts'
import * as receipts from './city-ledger/receive.ts'
import * as reminders from './city-ledger/reminders/service.ts'
import { settleFolio } from './city-ledger/settle.ts'
import * as accounts from './corporate/accounts.ts'
import * as plans from './corporate/plans.ts'
import * as corporateRead from './corporate/read.ts'
import type { Database } from './db/client.ts'
import { forfeitDeposit } from './deposits/forfeit.ts'
import { listDeposits } from './deposits/list.ts'
import * as devices from './devices/service.ts'
import { BACKGROUND_PROCEDURES, guardDeviceSession } from './devices/session-guard.ts'
import { printBlankCards } from './documents/blank-cards.ts'
import { creditNoteLink, invoiceLink, statementLink } from './documents/city-ledger-links.ts'
import { printRegistrationCard } from './documents/service.ts'
import * as employeePay from './employees/pay.ts'
import { revealEmployee } from './employees/reveal.ts'
import * as payrollSetup from './employees/setup.ts'
import * as employeeView from './employees/view.ts'
import * as employeeWrite from './employees/write.ts'
import {
  addExceptionNote,
  markExceptionReviewed,
  readFollowUp,
  reopenException,
} from './exceptions/follow-up.ts'
import { getGroupSettings, setGroupSettings } from './exceptions/settings.ts'
import * as bankAccounts from './finance/bank-accounts.ts'
import * as fx from './finance/fx-rates.ts'
import * as paymentMethods from './finance/payment-methods.ts'
import * as terminals from './finance/pos-terminals.ts'
import * as taxWrites from './finance/tax-writes.ts'
import * as taxes from './finance/taxes.ts'
import { financeOverview } from './finance-overview/overview.ts'
import * as posting from './folios/post.ts'
import { printFolio } from './folios/print.ts'
import { folioSummaryById, folioSummaryOf, getFolio, watchFolio } from './folios/read.ts'
import { lateCheckOutPrice } from './front-desk/late-check-out.ts'
import { frontDeskHotels, frontDeskList } from './front-desk/list.ts'
import { returningGuest } from './front-desk/returning-guest.ts'
import { walkInCheckIn, walkInOptions } from './front-desk/walk-in.ts'
import * as governance from './governance/service.ts'
import { type MessagingSettings, nudgeSender } from './guest-messages/context.ts'
import * as instagramSettings from './guest-messages/instagram-settings.ts'
import * as guestMessageLog from './guest-messages/log.ts'
import * as guestMessageSettings from './guest-messages/settings.ts'
import * as guestBlacklist from './guests/profiles/blacklist.ts'
import * as guestEdit from './guests/profiles/edit.ts'
import * as guestList from './guests/profiles/list.ts'
import * as guestMerge from './guests/profiles/merge.ts'
import * as guestProfile from './guests/profiles/profile.ts'
import { uploadIdDocument, viewIdDocument } from './guests/registration/documents.ts'
import { finishRegistration } from './guests/registration/finish.ts'
import { ruleSetFor } from './guests/registration/rules.ts'
import * as registrations from './guests/registration/service.ts'
import { homeDesk, homeGroup, homeHotel } from './home/summary.ts'
import { homeWork } from './home/work/read.ts'
import { assignRooms } from './housekeeping/assign.ts'
import { getBoard } from './housekeeping/board.ts'
import { setChecklist } from './housekeeping/checklists.ts'
import { getRoomCredits, setRoomCredits } from './housekeeping/credits.ts'
import { inspectRoom } from './housekeeping/inspect.ts'
import { getInspections } from './housekeeping/inspections.ts'
import { getMyRooms } from './housekeeping/my-rooms.ts'
import { progressRoom } from './housekeeping/progress.ts'
import { applyImport } from './imports/apply.ts'
import { createImport, importSources, saveMapping } from './imports/create.ts'
import { applyDataImport } from './imports/data/apply.ts'
import { createDataImport } from './imports/data/create.ts'
import { dataImportProblems, getDataImport, listDataImports } from './imports/data/read.ts'
import { dataImportTemplate } from './imports/data/template.ts'
import { dataUndoPlan, undoDataImport } from './imports/data/undo.ts'
import { getImport, importErrors, listImports } from './imports/read.ts'
import { undoImport } from './imports/undo.ts'
import { sendBooking } from './inbox/booking-sent.ts'
import { deleteConversation } from './inbox/delete.ts'
import { sendDemoMessage } from './inbox/demo.ts'
import { demoChatPay } from './inbox/demo-pay.ts'
import * as inboxHandling from './inbox/handling.ts'
import { listConversations, unreadCount } from './inbox/list.ts'
import * as quickReplies from './inbox/quick-replies.ts'
import * as inboxSend from './inbox/send.ts'
import type { AskVentoModel } from './integrations/ask-vento/provider.ts'
import * as leaveBalances from './leave/balances.ts'
import * as leaveEntitlements from './leave/entitlements.ts'
import * as leaveRequests from './leave/requests.ts'
import * as ledgerAccounts from './ledger/accounts.ts'
import { queueBackfill } from './ledger/jobs.ts'
import * as ledgerJournals from './ledger/journals.ts'
import * as ledgerMappings from './ledger/mappings.ts'
import * as ledgerPeriods from './ledger/periods.ts'
import * as ledgerWorkflow from './ledger/workflow.ts'
import {
  contactedLostItem,
  disposeLostItem,
  lostItemPhoto,
  moveLostItem,
  returnLostItem,
} from './lost-and-found/actions.ts'
import { logLostItem } from './lost-and-found/log.ts'
import {
  getLostItem,
  listLostItems,
  lostItemOptions,
  roomLostItems,
} from './lost-and-found/read.ts'
import { getRetention, setRetention } from './lost-and-found/retention.ts'
import {
  assignWorkOrder,
  closeWorkOrder,
  reopenWorkOrder,
  resolveWorkOrder,
  startWorkOrder,
  workOrderOutOfOrder,
  workOrderPhoto,
} from './maintenance/actions.ts'
import { getWorkOrder, getWorkOrderBoard, workOrderRooms } from './maintenance/read.ts'
import { reportWorkOrder } from './maintenance/report.ts'
import { agedUnmatched } from './matching/aged.ts'
import { matchPayment } from './matching/match.ts'
import {
  candidates,
  listLines,
  listMatched,
  listPayments,
  matchingSummary,
} from './matching/read.ts'
import { listSetAside } from './matching/read-set-asides.ts'
import { bringBack, setAsideLine, settlementOptions } from './matching/set-aside.ts'
import { getMatchingSettings, updateMatchingSettings } from './matching/settings.ts'
import { undoMatch, unmatch } from './matching/unmatch.ts'
import { archiveMinibarItem, listMinibarItems, saveMinibarItem } from './minibar/items.ts'
import { listLateCharges, resolveLateCharge } from './minibar/late-charges.ts'
import { postMinibar } from './minibar/post.ts'
import { extendAtAudit } from './night-audit/extend.ts'
import { markNoShows } from './night-audit/no-shows.ts'
import {
  getClose,
  groupState,
  listCloses,
  nightAuditState,
  printClose,
} from './night-audit/read.ts'
import { resumeNightAudit, startNightAudit } from './night-audit/start.ts'
import * as notifications from './notifications/service.ts'
import { noteOrganization } from './observability/request-context.ts'
import { readOwnerReport } from './owner-report/read.ts'
import { billOptions, getBill, listBills } from './payables/bill-view.ts'
import * as payBills from './payables/bills.ts'
import * as payments from './payables/payments.ts'
import * as pettyCash from './payables/petty-cash.ts'
import * as receiptBills from './payables/receipt-bills.ts'
import * as suppliers from './payables/suppliers.ts'
import { confirmTransfer } from './payments/confirm.ts'
import { paymentOptions } from './payments/options.ts'
import { paymentReceipt } from './payments/receipt.ts'
import { refund } from './payments/refund.ts'
import { takePayment } from './payments/take.ts'
import * as payrollApprove from './payroll/approve.ts'
import * as payrollFiles from './payroll/files.ts'
import * as payrollPay from './payroll/pay.ts'
import * as payrollPrepare from './payroll/prepare.ts'
import * as payrollServiceCharge from './payroll/service-charge.ts'
import * as payrollView from './payroll/view.ts'
import { checkNow } from './paystack/checks.ts'
import * as paystack from './paystack/connection.ts'
import type { PaymentSettings } from './paystack/context.ts'
import { demoOutcome } from './paystack/demo.ts'
import { paystackCard } from './paystack/read-connection.ts'
import { getPaymentRequest } from './paystack/request-views.ts'
import { createPaymentRequest, stopRequest } from './paystack/requests.ts'
import { syncBeforeImport } from './paystack/settlements.ts'
import * as posBills from './pos/bills.ts'
import * as posChecks from './pos/checks.ts'
import * as posCorrections from './pos/corrections.ts'
import * as posDevice from './pos/device.ts'
import { getCheck, getFloor } from './pos/floor.ts'
import * as guestMenu from './pos/guest-menu.ts'
import * as kitchen from './pos/kitchen.ts'
import * as posMenu from './pos/menu.ts'
import * as menuPhotos from './pos/menu-photos.ts'
import * as posOutlets from './pos/outlets.ts'
import * as posPay from './pos/pay.ts'
import { getPosMenu, getPosSetup, getPosTables, listPosItems } from './pos/read.ts'
import * as posRoom from './pos/room.ts'
import { getPowerLog } from './power-log/read.ts'
import { savePowerLog } from './power-log/save.ts'
import { archiveGenerator, saveGenerator, setPowerTarget } from './power-log/setup.ts'
import { takeContactSearch } from './privacy/search-limit.ts'
import type { EmailProvider } from './providers/email.ts'
import type { StorageProvider } from './providers/storage.ts'
import * as poOrders from './purchase-orders/orders.ts'
import * as poReceive from './purchase-orders/receive.ts'
import * as poSend from './purchase-orders/send.ts'
import * as poView from './purchase-orders/view.ts'
import { clientAddress, type RateLimiter } from './rate-limit.ts'
import * as rateCalendar from './rates/calendar.ts'
import * as firstRate from './rates/first-rate.ts'
import * as planReads from './rates/plan-reads.ts'
import * as planWrites from './rates/plan-writes.ts'
import * as rateDates from './rates/rate-dates.ts'
import { exportRegister } from './reports/register.ts'
import { getReport } from './reports/service.ts'
import * as rqIssue from './requisitions/issue.ts'
import * as rqRequisitions from './requisitions/requisitions.ts'
import * as rqStockCheck from './requisitions/stock-check.ts'
import * as rqTransfers from './requisitions/transfers.ts'
import * as rqView from './requisitions/view.ts'
import { assignRoom } from './reservations/assign/assign.ts'
import { roomOptions } from './reservations/assign/options.ts'
import { availability } from './reservations/availability.ts'
import { createReservation } from './reservations/book.ts'
import { cancelReservation, endQuote, markNoShow } from './reservations/change/end.ts'
import { modifyReservation } from './reservations/change/modify.ts'
import { quoteChange } from './reservations/change/quote-change.ts'
import { waivePenalty } from './reservations/change/waive.ts'
import { checkIn } from './reservations/check-in/check-in.ts'
import { prepareCheckIn } from './reservations/check-in/prepare.ts'
import { reverseCheckIn, undoCheckIn } from './reservations/check-in/undo.ts'
import { checkOut, prepareCheckOut } from './reservations/check-out/check-out.ts'
import { reverseCheckOut } from './reservations/check-out/reverse.ts'
import { loadBookingHotel, requireReservationRead } from './reservations/context.ts'
import { getReservation } from './reservations/detail.ts'
import { createGroup } from './reservations/group/book.ts'
import { nameRooms } from './reservations/group/names.ts'
import { getGroup } from './reservations/group/read.ts'
import { settleMaster } from './reservations/group/settle.ts'
import { reservationGuestContact } from './reservations/guest-contact.ts'
import { searchGuests } from './reservations/guests.ts'
import { listReservations } from './reservations/list.ts'
import { quoteReservation } from './reservations/quote.ts'
import { listOpenDiscrepancies, resolveDiscrepancy } from './room-checks/discrepancies.ts'
import { getDueChecks } from './room-checks/due.ts'
import { submitRoomCheck } from './room-checks/submit.ts'
import { getCheckTimes, setCheckTimes } from './room-checks/times.ts'
import * as inspected from './rooms/inspected.ts'
import * as outOfOrder from './rooms/out-of-order/service.ts'
import * as roomBatch from './rooms/room-batch.ts'
import * as roomBulk from './rooms/room-bulk.ts'
import * as roomReads from './rooms/room-reads.ts'
import * as roomTypes from './rooms/room-types.ts'
import * as roomWrites from './rooms/room-writes.ts'
import { setRoomStatus } from './rooms/status/set-status.ts'
import * as rosterAttendance from './rosters/attendance.ts'
import * as clockScreen from './rosters/clock.ts'
import * as clockPins from './rosters/clock-pins.ts'
import * as rosterWeeks from './rosters/rosters.ts'
import * as rosterSettings from './rosters/settings.ts'
import * as storeCount from './stores/count.ts'
import * as storesRead from './stores/read.ts'
import * as storesSetup from './stores/setup.ts'
import type { HealthCheck } from './system/health.ts'
import { getTapeChart } from './tape-chart/get.ts'
import * as taxFile from './tax/file.ts'
import * as taxMonth from './tax/month.ts'
import * as taxPay from './tax/pay.ts'
import * as taxRules from './tax/rules.ts'
import * as invitations from './team/invitations.ts'
import * as team from './team/members.ts'
import { loadAccess } from './tenancy/access.ts'
import * as entities from './tenancy/entities.ts'
import * as logo from './tenancy/logo.ts'
import * as hotels from './tenancy/properties.ts'
import * as hotelArchive from './tenancy/property-archive.ts'
import * as tenancy from './tenancy/service.ts'
import { refuseIfSuspended } from './tenancy/suspension.ts'
import { confirmBookingTransfer } from './transfer-holds/confirm.ts'
import { transferCount, transfersToConfirm } from './transfer-holds/list.ts'
import * as agents from './travel-agents/agents.ts'
import * as agentPlans from './travel-agents/plans.ts'
import * as agentsRead from './travel-agents/read.ts'

export type AppDeps = {
  checkHealth: HealthCheck
  db: Database
  auth: Auth
  email: EmailProvider
  // Object storage for uploads (logos). Unset when the server has no storage settings: uploads
  // answer "not set up" and nothing else changes.
  storage?: StorageProvider | undefined
  // The private bucket for guest ID photos and scans (decision 0031). Unset: ID photos are off.
  privateStorage?: StorageProvider | undefined
  // Signs the registration card's short-lived links (the auth secret, never sent anywhere).
  cardSecret?: string | undefined
  // The address people open in the browser, for links in emails.
  webOrigin: string
  limiter: RateLimiter
  // Every module on, released or not: development and browser tests only (decision 0021).
  allFeatures?: boolean
  // Paystack (brick 11b): providers, the webhook base URL, Demo Paystack, the job queue.
  payments: PaymentSettings
  // NIGHT_AUDIT_ANY_TIME: night audit opens at any hour (development and browser tests only).
  nightAuditAnyTime?: boolean
  // Guest messages (Stage 4 brick 3): email, SMS and WhatsApp providers, links and webhook secrets.
  messages: MessagingSettings
  // Channel manager (Stage 4 brick 4): Channex and Demo channels.
  channels: ChannelSettings
  // Ask Vento (Stage 6 brick 1c): Claude with a key, the scripted mock locally; unset elsewhere.
  askVento?: AskVentoModel | undefined
  // Vento's support contact for Ask Vento's "how do I reach Vento?" (brick 1g).
  askVentoSupport?: SupportContact | undefined
}
export type RequestContext = AppDeps & { headers: Headers; resHeaders?: Headers }

const base = implement(contract).$context<RequestContext>()

const authed = base.use(async ({ context, next, path }) => {
  const result = await context.auth.api.getSession({ headers: context.headers })
  if (!result) throw new ORPCError('UNAUTHORIZED', { message: 'Sign in to continue' })
  // A Vento admin session (decision 0050) is never a hotel sign-in, whatever cookie carried it.
  if ((result.session as { adminActiveAt?: unknown }).adminActiveAt) {
    throw new ORPCError('UNAUTHORIZED', { message: 'Sign in to continue' })
  }
  // PIN sessions on shared devices: idle time, shift length and device cookie, checked here.
  const { deviceId } = result.session as { deviceId?: string | null }
  if (deviceId) {
    await guardDeviceSession(
      context.db,
      { id: result.session.id, createdAt: new Date(result.session.createdAt), deviceId },
      context.headers,
      { background: BACKGROUND_PROCEDURES.has(path.join('.')) },
    )
  }
  return next({ context: { user: result.user, session: result.session } })
})

const inOrganization = authed.use(async ({ context, next }) => {
  const organizationId = context.session.activeOrganizationId
  if (!organizationId) {
    throw new ORPCError('FORBIDDEN', { message: 'Choose an organization first' })
  }
  await refuseIfSuspended(context.db, organizationId)
  const access = await loadAccess(context.db, organizationId, context.user, {
    allFeatures: context.allFeatures ?? false,
    deviceId: (context.session as { deviceId?: string | null }).deviceId ?? null,
  })
  if (!access) throw new ORPCError('FORBIDDEN', { message: "You don't have access to this" })
  noteOrganization(organizationId)
  return next({ context: { access } })
})

// What night audit needs from a request's context: the job queue (Paystack's settings carry it).
const audit = (context: RequestContext) => ({
  db: context.db,
  queue: context.payments.queue,
  email: context.email,
  anyTime: context.nightAuditAnyTime ?? false,
  allFeatures: context.allFeatures ?? false,
  webOrigin: context.webOrigin,
})

// What the channel manager needs from a request's context (Stage 4 brick 4).
const distribution = (context: RequestContext) => ({
  db: context.db,
  channels: context.channels,
  queue: context.payments.queue,
})

// What guest messages need from a request's context (Stage 4 brick 3).
const messaging = (context: RequestContext) => ({
  db: context.db,
  messages: context.messages,
  queue: context.payments.queue,
})

// What the Paystack services need from a request's context.
const pay = (context: RequestContext) => ({
  db: context.db,
  email: context.email,
  webOrigin: context.webOrigin,
  payments: context.payments,
})

// The kitchen display's rate-limit key: its device cookie (hashed), else the caller's address.
function kitchenKey(prefix: string, headers: Headers): string {
  const secret = devices.deviceSecretFrom(headers)
  return secret
    ? `${prefix}:device:${devices.hashSecret(secret)}`
    : `${prefix}:ip:${clientAddress(headers)}`
}

export const router = base.router({
  bookingSite: {
    get: inOrganization.bookingSite.get.handler(({ context, input }) =>
      bookingSite.getBookingSite(context.db, context.access, input),
    ),
    save: inOrganization.bookingSite.save.handler(({ context, input }) =>
      bookingSite.saveBookingSite(context.db, context.access, input),
    ),
    setPlan: inOrganization.bookingSite.setPlan.handler(({ context, input }) =>
      bookingSite.setPlanOnSite(context.db, context.access, input),
    ),
    setPayment: inOrganization.bookingSite.setPayment.handler(({ context, input }) =>
      bookingSite.setSitePayment(context, context.access, input),
    ),
    keepRoom: inOrganization.bookingSite.keepRoom.handler(({ context, input }) =>
      keepRoom(context.db, context.access, input),
    ),
    setPhoto: inOrganization.bookingSite.setPhoto.handler(({ context, input }) =>
      bookingSite.setSitePhoto(context, context.access, input),
    ),
    firstPhoto: inOrganization.bookingSite.firstPhoto.handler(({ context, input }) =>
      bookingSite.firstSitePhoto(context.db, context.access, input),
    ),
    removePhoto: inOrganization.bookingSite.removePhoto.handler(({ context, input }) =>
      bookingSite.removeSitePhoto(context.db, context.access, input),
    ),
  },
  system: {
    health: base.system.health.handler(({ context }) => context.checkHealth()),
  },
  organization: {
    current: inOrganization.organization.current.handler(({ context }) =>
      tenancy.currentOrganization(context.db, context.access),
    ),
    home: inOrganization.organization.home.handler(({ context }) =>
      tenancy.homeSummary(context.db, context.access),
    ),
  },
  entities: {
    list: inOrganization.entities.list.handler(({ context, input }) =>
      entities.listEntities(context.db, context.access, input),
    ),
    get: inOrganization.entities.get.handler(({ context, input }) =>
      entities.getEntity(context.db, context.access, input.id),
    ),
    create: inOrganization.entities.create.handler(({ context, input }) =>
      entities.createEntity(context.db, context.access, input),
    ),
    update: inOrganization.entities.update.handler(({ context, input }) =>
      entities.updateEntity(context.db, context.access, input),
    ),
    archive: inOrganization.entities.archive.handler(({ context, input }) =>
      entities.archiveEntity(context.db, context.access, input),
    ),
    restore: inOrganization.entities.restore.handler(({ context, input }) =>
      entities.restoreEntity(context.db, context.access, input),
    ),
  },
  properties: {
    list: inOrganization.properties.list.handler(({ context, input }) =>
      hotels.listProperties(context, context.access, input),
    ),
    get: inOrganization.properties.get.handler(({ context, input }) =>
      hotels.getProperty(context, context.access, input.id),
    ),
    create: inOrganization.properties.create.handler(({ context, input }) =>
      hotels.createProperty(context, context.access, input),
    ),
    update: inOrganization.properties.update.handler(({ context, input }) =>
      hotels.updateProperty(context, context.access, input),
    ),
    cancelEntityChange: inOrganization.properties.cancelEntityChange.handler(({ context, input }) =>
      hotels.cancelEntityChange(context, context.access, input),
    ),
    archivePreview: inOrganization.properties.archivePreview.handler(({ context, input }) =>
      hotelArchive.archivePreview(context, context.access, input.id),
    ),
    archive: inOrganization.properties.archive.handler(({ context, input }) =>
      hotelArchive.archiveProperty(context, context.access, input),
    ),
    restore: inOrganization.properties.restore.handler(({ context, input }) =>
      hotelArchive.restoreProperty(context, context.access, input),
    ),
    // Signing is cheap, but each URL adds a pending upload row: 60 per person per hour is plenty.
    logoUploadUrl: inOrganization.properties.logoUploadUrl.handler(({ context, input }) => {
      context.limiter.take(`logo-upload:${context.access.memberId}`, 60, 3600)
      return logo.logoUploadUrl(context, context.access, input)
    }),
    setLogo: inOrganization.properties.setLogo.handler(({ context, input }) =>
      logo.setLogo(context, context.access, input),
    ),
    removeLogo: inOrganization.properties.removeLogo.handler(({ context, input }) =>
      logo.removeLogo(context, context.access, input),
    ),
  },
  members: {
    setPropertyAccess: inOrganization.members.setPropertyAccess.handler(({ context, input }) =>
      team.setMemberAccess(context.db, context.access, input),
    ),
    list: inOrganization.members.list.handler(({ context, input }) =>
      team.listMembers(context.db, context.access, input),
    ),
    update: inOrganization.members.update.handler(({ context, input }) =>
      team.updateMember(context.db, context.access, input),
    ),
    remove: inOrganization.members.remove.handler(({ context, input }) =>
      team.removeMember(context.db, context.access, input.memberId),
    ),
  },
  invitations: {
    list: inOrganization.invitations.list.handler(({ context, input }) =>
      invitations.listInvitations(context.db, context.access, input),
    ),
    // Up to 100 invite emails per person per hour, so an account can't be used to spam.
    create: inOrganization.invitations.create.handler(({ context, input }) => {
      context.limiter.take(`invite:${context.access.memberId}`, 100, 3600, input.emails.length)
      return invitations.createInvitations(context, context.access, input)
    }),
    resend: inOrganization.invitations.resend.handler(({ context, input }) => {
      context.limiter.take(`invite:${context.access.memberId}`, 100, 3600)
      return invitations.resendInvitation(context, context.access, input.id)
    }),
    cancel: inOrganization.invitations.cancel.handler(({ context, input }) =>
      invitations.cancelInvitation(context.db, context.access, input.id),
    ),
    // Public: the secret in the link is the credential (decision 0020).
    preview: base.invitations.preview.handler(({ context, input }) => {
      context.limiter.take(`invite-preview:${clientAddress(context.headers)}`, 60, 600)
      return invitations.previewInvitation(context.db, input.token)
    }),
    join: base.invitations.join.handler(({ context, input }) => {
      context.limiter.take(`invite-join:${clientAddress(context.headers)}`, 15, 600)
      return invitations.joinWithInvitation(context.db, input)
    }),
    accept: authed.invitations.accept.handler(({ context, input }) =>
      invitations.acceptInvitation(context.db, context.user, input.token),
    ),
  },
  devices: {
    list: inOrganization.devices.list.handler(({ context, input }) =>
      devices.listDevices(context.db, context.access, input, context.headers),
    ),
    register: inOrganization.devices.register.handler(async ({ context, input }) => {
      const { device, secret } = await devices.registerDevice(context.db, context.access, input)
      context.resHeaders?.append(
        'set-cookie',
        devices.deviceCookie(secret, context.webOrigin.startsWith('https://')),
      )
      return device
    }),
    rename: inOrganization.devices.rename.handler(({ context, input }) =>
      devices.renameDevice(context.db, context.access, input),
    ),
    revoke: inOrganization.devices.revoke.handler(({ context, input }) =>
      devices.revokeDevice(context.db, context.access, input),
    ),
    // Public: reads this browser's device cookie, if any.
    lockScreen: base.devices.lockScreen.handler(({ context }) => {
      context.limiter.take(`lock-screen:${clientAddress(context.headers)}`, 120, 600)
      return devices.lockScreen(context.db, context.headers)
    }),
  },
  pins: {
    // The password check here mustn't become a way round sign-in's attempt limit.
    set: inOrganization.pins.set.handler(({ context, input }) => {
      context.limiter.take(`pin-set:${context.access.userId}`, 5, 600)
      return devices.setOwnPin(context.db, context.access, input)
    }),
    reset: inOrganization.pins.reset.handler(({ context, input }) =>
      devices.resetPin(context.db, context.access, input.memberId),
    ),
  },
  audit: {
    list: inOrganization.audit.list.handler(({ context, input }) =>
      governance.listAudit(context.db, context.access, input),
    ),
  },
  permissions: {
    list: inOrganization.permissions.list.handler(({ context }) =>
      governance.listPermissions(context.db, context.access),
    ),
    set: inOrganization.permissions.set.handler(({ context, input }) =>
      governance.setPermission(context.db, context.access, input),
    ),
  },
  roomTypes: {
    list: inOrganization.roomTypes.list.handler(({ context, input }) =>
      roomTypes.listRoomTypes(context.db, context.access, input),
    ),
    get: inOrganization.roomTypes.get.handler(({ context, input }) =>
      roomTypes.getRoomType(context.db, context.access, input.id),
    ),
    create: inOrganization.roomTypes.create.handler(({ context, input }) =>
      roomTypes.createRoomType(context.db, context.access, input),
    ),
    update: inOrganization.roomTypes.update.handler(({ context, input }) =>
      roomTypes.updateRoomType(context.db, context.access, input),
    ),
    archive: inOrganization.roomTypes.archive.handler(({ context, input }) =>
      roomTypes.archiveRoomType(context.db, context.access, input),
    ),
    restore: inOrganization.roomTypes.restore.handler(({ context, input }) =>
      roomTypes.restoreRoomType(context.db, context.access, input),
    ),
    reorder: inOrganization.roomTypes.reorder.handler(({ context, input }) =>
      roomTypes.reorderRoomTypes(context.db, context.access, input),
    ),
  },
  rooms: {
    list: inOrganization.rooms.list.handler(({ context, input }) =>
      roomReads.listRooms(context.db, context.access, input),
    ),
    listIds: inOrganization.rooms.listIds.handler(({ context, input }) =>
      roomReads.listRoomIds(context.db, context.access, input),
    ),
    summary: inOrganization.rooms.summary.handler(({ context, input }) =>
      roomReads.roomsSummary(context.db, context.access, input),
    ),
    get: inOrganization.rooms.get.handler(({ context, input }) =>
      roomReads.getRoom(context.db, context.access, input.id),
    ),
    checkNumbers: inOrganization.rooms.checkNumbers.handler(({ context, input }) =>
      roomReads.checkNumbers(context.db, context.access, input),
    ),
    create: inOrganization.rooms.create.handler(({ context, input }) =>
      roomWrites.createRoom(context.db, context.access, input),
    ),
    createMany: inOrganization.rooms.createMany.handler(({ context, input }) =>
      roomBatch.createManyRooms(context.db, context.access, input),
    ),
    update: inOrganization.rooms.update.handler(({ context, input }) =>
      roomWrites.updateRoom(context.db, context.access, input),
    ),
    delete: inOrganization.rooms.delete.handler(({ context, input }) =>
      roomWrites.deleteRoom(context.db, context.access, input),
    ),
    changeType: inOrganization.rooms.changeType.handler(({ context, input }) =>
      roomBulk.changeRoomType(context.db, context.access, input),
    ),
    archive: inOrganization.rooms.archive.handler(({ context, input }) =>
      roomBulk.archiveRooms(context.db, context.access, input),
    ),
    restore: inOrganization.rooms.restore.handler(({ context, input }) =>
      roomBulk.restoreRooms(context.db, context.access, input),
    ),
    markInspected: inOrganization.rooms.markInspected.handler(({ context, input }) =>
      inspected.markInspected(context.db, context.access, input),
    ),
    undoMarkInspected: inOrganization.rooms.undoMarkInspected.handler(({ context, input }) =>
      inspected.undoMarkInspected(context.db, context.access, input),
    ),
    setStatus: inOrganization.rooms.setStatus.handler(({ context, input }) =>
      setRoomStatus(context.db, context.access, input),
    ),
    outOfOrder: {
      check: inOrganization.rooms.outOfOrder.check.handler(({ context, input }) =>
        outOfOrder.checkOutOfOrder(context.db, context.access, input),
      ),
      create: inOrganization.rooms.outOfOrder.create.handler(({ context, input }) =>
        outOfOrder.createOutOfOrder(context.db, context.access, input),
      ),
      change: inOrganization.rooms.outOfOrder.change.handler(({ context, input }) =>
        outOfOrder.changeOutOfOrder(context.db, context.access, input),
      ),
      end: inOrganization.rooms.outOfOrder.end.handler(({ context, input }) =>
        outOfOrder.endOutOfOrder(context.db, context.access, input),
      ),
    },
  },
  ratePlans: {
    list: inOrganization.ratePlans.list.handler(({ context, input }) =>
      planReads.listRatePlans(context.db, context.access, input),
    ),
    overview: inOrganization.ratePlans.overview.handler(({ context, input }) =>
      planReads.ratesOverview(context.db, context.access, input),
    ),
    get: inOrganization.ratePlans.get.handler(({ context, input }) =>
      planReads.getRatePlan(context.db, context.access, input.id),
    ),
    history: inOrganization.ratePlans.history.handler(({ context, input }) =>
      planReads.ratePlanHistory(context.db, context.access, input.id),
    ),
    create: inOrganization.ratePlans.create.handler(({ context, input }) =>
      planWrites.createRatePlan(context.db, context.access, input),
    ),
    createFirst: inOrganization.ratePlans.createFirst.handler(({ context, input }) =>
      firstRate.createFirstRatePlans(context.db, context.access, input),
    ),
    update: inOrganization.ratePlans.update.handler(({ context, input }) =>
      planWrites.updateRatePlan(context.db, context.access, input),
    ),
    archive: inOrganization.ratePlans.archive.handler(({ context, input }) =>
      planWrites.archiveRatePlan(context.db, context.access, input),
    ),
    restore: inOrganization.ratePlans.restore.handler(({ context, input }) =>
      planWrites.restoreRatePlan(context.db, context.access, input),
    ),
    delete: inOrganization.ratePlans.delete.handler(({ context, input }) =>
      planWrites.deleteRatePlan(context.db, context.access, input),
    ),
    reorder: inOrganization.ratePlans.reorder.handler(({ context, input }) =>
      planWrites.reorderRatePlans(context.db, context.access, input),
    ),
  },
  rates: {
    calendar: inOrganization.rates.calendar.handler(({ context, input }) =>
      rateCalendar.rateCalendar(context.db, context.access, input),
    ),
    setDates: inOrganization.rates.setDates.handler(({ context, input }) =>
      rateDates.setRateDates(context.db, context.access, input),
    ),
    undoDates: inOrganization.rates.undoDates.handler(({ context, input }) =>
      rateDates.undoRateDates(context.db, context.access, input),
    ),
  },
  reservations: {
    availability: inOrganization.reservations.availability.handler(({ context, input }) =>
      availability(context.db, context.access, input),
    ),
    quote: inOrganization.reservations.quote.handler(({ context, input }) =>
      quoteReservation(context.db, context.access, input),
    ),
    create: inOrganization.reservations.create.handler(async ({ context, input }) => {
      const booked = await createReservation(context.db, context.access, input)
      // Its confirmation was queued with the booking (Stage 4 brick 3): send it now.
      nudgeSender(context.payments.queue)
      return booked
    }),
    list: inOrganization.reservations.list.handler(async ({ context, input }) => {
      // Phone and email searches are counted (privacy gaps); names aren't.
      await takeContactSearch(context.db, context.access, input.q)
      return listReservations(context.db, context.access, input)
    }),
    get: inOrganization.reservations.get.handler(({ context, input }) =>
      getReservation(context.db, context.access, input.id),
    ),
    // Show counts against the member's limit (privacy/reveal-limit.ts), inside each reveal after its
    // permission check.
    guestContact: inOrganization.reservations.guestContact.handler(async ({ context, input }) => {
      return reservationGuestContact(context.db, context.access, input, context.resHeaders)
    }),
    quoteChange: inOrganization.reservations.quoteChange.handler(({ context, input }) =>
      quoteChange(context.db, context.access, input),
    ),
    modify: inOrganization.reservations.modify.handler(({ context, input }) =>
      modifyReservation(context.db, context.access, input),
    ),
    endQuote: inOrganization.reservations.endQuote.handler(({ context, input }) =>
      endQuote(context.db, context.access, input),
    ),
    cancel: inOrganization.reservations.cancel.handler(({ context, input }) =>
      cancelReservation(context.db, context.access, input),
    ),
    markNoShow: inOrganization.reservations.markNoShow.handler(({ context, input }) =>
      markNoShow(context.db, context.access, input),
    ),
  },
  tapeChart: {
    get: inOrganization.tapeChart.get.handler(({ context, input }) =>
      getTapeChart(context.db, context.access, input),
    ),
  },
  housekeeping: {
    board: inOrganization.housekeeping.board.handler(({ context, input }) =>
      getBoard(context.db, context.access, input),
    ),
    assign: inOrganization.housekeeping.assign.handler(({ context, input }) =>
      assignRooms(context.db, context.access, input),
    ),
    credits: inOrganization.housekeeping.credits.handler(({ context, input }) =>
      getRoomCredits(context.db, context.access, input),
    ),
    setCredits: inOrganization.housekeeping.setCredits.handler(({ context, input }) =>
      setRoomCredits(context.db, context.access, input),
    ),
    setChecklist: inOrganization.housekeeping.setChecklist.handler(({ context, input }) =>
      setChecklist(context.db, context.access, input),
    ),
    myRooms: inOrganization.housekeeping.myRooms.handler(({ context, input }) =>
      getMyRooms(context.db, context.access, input),
    ),
    progress: inOrganization.housekeeping.progress.handler(({ context, input }) =>
      progressRoom(context.db, context.access, input),
    ),
    inspections: inOrganization.housekeeping.inspections.handler(({ context, input }) =>
      getInspections(context.db, context.access, input),
    ),
    inspect: inOrganization.housekeeping.inspect.handler(({ context, input }) =>
      inspectRoom(context.db, context.access, input),
    ),
  },
  workOrders: {
    report: inOrganization.workOrders.report.handler(({ context, input }) =>
      reportWorkOrder(context, context.access, input),
    ),
    board: inOrganization.workOrders.board.handler(({ context, input }) =>
      getWorkOrderBoard(context.db, context.access, input),
    ),
    get: inOrganization.workOrders.get.handler(({ context, input }) =>
      getWorkOrder(context.db, context.access, input),
    ),
    assign: inOrganization.workOrders.assign.handler(({ context, input }) =>
      assignWorkOrder(context.db, context.access, input),
    ),
    start: inOrganization.workOrders.start.handler(({ context, input }) =>
      startWorkOrder(context.db, context.access, input),
    ),
    resolve: inOrganization.workOrders.resolve.handler(({ context, input }) =>
      resolveWorkOrder(context.db, context.access, input),
    ),
    reopen: inOrganization.workOrders.reopen.handler(({ context, input }) =>
      reopenWorkOrder(context.db, context.access, input),
    ),
    close: inOrganization.workOrders.close.handler(({ context, input }) =>
      closeWorkOrder(context.db, context.access, input),
    ),
    outOfOrder: inOrganization.workOrders.outOfOrder.handler(({ context, input }) =>
      workOrderOutOfOrder(context.db, context.access, input),
    ),
    photo: inOrganization.workOrders.photo.handler(({ context, input }) =>
      workOrderPhoto(context, context.access, input, context.resHeaders),
    ),
    rooms: inOrganization.workOrders.rooms.handler(({ context, input }) =>
      workOrderRooms(context.db, context.access, input),
    ),
  },
  roomChecks: {
    due: inOrganization.roomChecks.due.handler(({ context, input }) =>
      getDueChecks(context.db, context.access, input),
    ),
    submit: inOrganization.roomChecks.submit.handler(({ context, input }) =>
      submitRoomCheck(context.db, context.access, input),
    ),
    discrepancies: inOrganization.roomChecks.discrepancies.handler(({ context, input }) =>
      listOpenDiscrepancies(context.db, context.access, input),
    ),
    resolve: inOrganization.roomChecks.resolve.handler(({ context, input }) =>
      resolveDiscrepancy(context.db, context.access, input),
    ),
    times: inOrganization.roomChecks.times.handler(({ context, input }) =>
      getCheckTimes(context.db, context.access, input),
    ),
    setTimes: inOrganization.roomChecks.setTimes.handler(({ context, input }) =>
      setCheckTimes(context.db, context.access, input),
    ),
  },
  // Kitchen display (Stage 3 brick 3): public, the browser's kitchen_display device cookie is the
  // key. Limited per display (its cookie), so many displays behind one hotel address never share a
  // limit; a request without a cookie is limited by its address. A display asks every 1.5 seconds.
  kitchen: {
    board: base.kitchen.board.handler(({ context }) => {
      context.limiter.take(kitchenKey('kitchen', context.headers), 1200, 600)
      return kitchen.kitchenBoard(context.db, context.headers, context.allFeatures ?? false)
    }),
    bump: base.kitchen.bump.handler(({ context, input }) => {
      context.limiter.take(kitchenKey('kitchen-write', context.headers), 600, 600)
      return kitchen.bump(context.db, context.headers, input, context.allFeatures ?? false)
    }),
    printed: base.kitchen.printed.handler(({ context, input }) => {
      context.limiter.take(kitchenKey('kitchen-write', context.headers), 600, 600)
      return kitchen.displayPrinted(
        context.db,
        context.headers,
        input,
        context.allFeatures ?? false,
      )
    }),
    setPrinting: base.kitchen.setPrinting.handler(({ context, input }) => {
      context.limiter.take(kitchenKey('kitchen-write', context.headers), 600, 600)
      return kitchen.setPrinting(context.db, context.headers, input, context.allFeatures ?? false)
    }),
  },
  // Rosters and attendance (Stage 5 brick 14), behind Rosters & attendance.
  rosters: {
    settings: inOrganization.rosters.settings.handler(({ context, input }) =>
      rosterSettings.getRosterSettings(context.db, context.access, input),
    ),
    saveSettings: inOrganization.rosters.saveSettings.handler(({ context, input }) =>
      rosterSettings.saveRosterSettings(context.db, context.access, input),
    ),
    get: inOrganization.rosters.get.handler(({ context, input }) =>
      rosterWeeks.getRoster(context.db, context.access, input),
    ),
    save: inOrganization.rosters.save.handler(({ context, input }) =>
      rosterWeeks.saveRoster(context.db, context.access, input),
    ),
    publish: inOrganization.rosters.publish.handler(({ context, input }) =>
      rosterWeeks.publishRoster(context.db, context.access, input),
    ),
    copyLastWeek: inOrganization.rosters.copyLastWeek.handler(({ context, input }) =>
      rosterWeeks.copyLastWeek(context.db, context.access, input),
    ),
  },
  attendance: {
    day: inOrganization.attendance.day.handler(({ context, input }) =>
      rosterAttendance.attendanceOf(context.db, context.access, input),
    ),
    correct: inOrganization.attendance.correct.handler(({ context, input }) =>
      rosterAttendance.correctAttendance(context.db, context.access, input),
    ),
  },
  clockPins: {
    get: inOrganization.clockPins.get.handler(({ context, input }) =>
      clockPins.getClockPin(context.db, context.access, input),
    ),
    set: inOrganization.clockPins.set.handler(({ context, input }) =>
      clockPins.setClockPin(context.db, context.access, input),
    ),
  },
  // Leave (Stage 5 brick 16), behind Rosters & attendance.
  leave: {
    list: inOrganization.leave.list.handler(({ context, input }) =>
      leaveRequests.listLeave(context.db, context.access, input),
    ),
    staff: inOrganization.leave.staff.handler(({ context, input }) =>
      leaveRequests.leaveStaff(context.db, context.access, input),
    ),
    enter: inOrganization.leave.enter.handler(({ context, input }) =>
      leaveRequests.enterLeave(context.db, context.access, input),
    ),
    approve: inOrganization.leave.approve.handler(({ context, input }) =>
      leaveRequests.approveLeave(context.db, context.access, input),
    ),
    decline: inOrganization.leave.decline.handler(({ context, input }) =>
      leaveRequests.declineLeave(context.db, context.access, input),
    ),
    cancel: inOrganization.leave.cancel.handler(({ context, input }) =>
      leaveRequests.cancelLeave(context.db, context.access, input),
    ),
    balances: inOrganization.leave.balances.handler(({ context, input }) =>
      leaveBalances.getBalances(context.db, context.access, input),
    ),
    entitlements: inOrganization.leave.entitlements.handler(({ context, input }) =>
      leaveEntitlements.getEntitlements(context.db, context.access, input),
    ),
    saveEntitlements: inOrganization.leave.saveEntitlements.handler(({ context, input }) =>
      leaveEntitlements.saveEntitlements(context.db, context.access, input),
    ),
  },
  // The clock-in screen (Stage 5 brick 14, plan ⚑ 11): public like the kitchen display; the
  // registered device cookie and the employee's clock-in PIN are the keys. Limited per device.
  clock: {
    screen: base.clock.screen.handler(({ context }) => {
      context.limiter.take(kitchenKey('clock', context.headers), 600, 600)
      return clockScreen.clockScreen(context.db, context.headers, context.allFeatures ?? false)
    }),
    checkPin: base.clock.checkPin.handler(({ context, input }) => {
      context.limiter.take(kitchenKey('clock-pin', context.headers), 120, 600)
      return clockScreen.checkClockPin(
        context.db,
        context.headers,
        context.allFeatures ?? false,
        input,
      )
    }),
    punch: base.clock.punch.handler(({ context, input }) => {
      context.limiter.take(kitchenKey('clock-write', context.headers), 600, 600)
      return clockScreen.clockPunch(
        context.db,
        context.headers,
        context.allFeatures ?? false,
        input,
      )
    }),
  },
  print: {
    ticket: inOrganization.print.ticket.handler(({ context, input }) =>
      kitchen.printTicket(context.db, context.access, input),
    ),
  },
  minibar: {
    items: inOrganization.minibar.items.handler(({ context, input }) =>
      listMinibarItems(context.db, context.access, input),
    ),
    saveItem: inOrganization.minibar.saveItem.handler(({ context, input }) =>
      saveMinibarItem(context.db, context.access, input),
    ),
    archiveItem: inOrganization.minibar.archiveItem.handler(({ context, input }) =>
      archiveMinibarItem(context.db, context.access, input),
    ),
    post: inOrganization.minibar.post.handler(({ context, input }) =>
      postMinibar(context.db, context.access, input),
    ),
    lateCharges: inOrganization.minibar.lateCharges.handler(({ context, input }) =>
      listLateCharges(context.db, context.access, input),
    ),
    resolveLateCharge: inOrganization.minibar.resolveLateCharge.handler(({ context, input }) =>
      resolveLateCharge(context.db, context.access, input),
    ),
  },
  lostItems: {
    log: inOrganization.lostItems.log.handler(({ context, input }) =>
      logLostItem(context, context.access, input),
    ),
    list: inOrganization.lostItems.list.handler(({ context, input }) =>
      listLostItems(context.db, context.access, input),
    ),
    get: inOrganization.lostItems.get.handler(({ context, input }) =>
      getLostItem(context.db, context.access, input),
    ),
    contacted: inOrganization.lostItems.contacted.handler(({ context, input }) =>
      contactedLostItem(context.db, context.access, input),
    ),
    move: inOrganization.lostItems.move.handler(({ context, input }) =>
      moveLostItem(context.db, context.access, input),
    ),
    return: inOrganization.lostItems.return.handler(({ context, input }) =>
      returnLostItem(context, context.access, input),
    ),
    dispose: inOrganization.lostItems.dispose.handler(({ context, input }) =>
      disposeLostItem(context, context.access, input),
    ),
    photo: inOrganization.lostItems.photo.handler(({ context, input }) =>
      lostItemPhoto(context, context.access, input, context.resHeaders),
    ),
    room: inOrganization.lostItems.room.handler(({ context, input }) =>
      roomLostItems(context.db, context.access, input),
    ),
    options: inOrganization.lostItems.options.handler(({ context, input }) =>
      lostItemOptions(context.db, context.access, input),
    ),
    retention: inOrganization.lostItems.retention.handler(({ context }) =>
      getRetention(context.db, context.access),
    ),
    setRetention: inOrganization.lostItems.setRetention.handler(({ context, input }) =>
      setRetention(context.db, context.access, input),
    ),
  },
  powerLog: {
    get: inOrganization.powerLog.get.handler(({ context, input }) =>
      getPowerLog(context.db, context.access, input),
    ),
    save: inOrganization.powerLog.save.handler(({ context, input }) =>
      savePowerLog(context.db, context.access, input),
    ),
    saveGenerator: inOrganization.powerLog.saveGenerator.handler(({ context, input }) =>
      saveGenerator(context.db, context.access, input),
    ),
    archiveGenerator: inOrganization.powerLog.archiveGenerator.handler(({ context, input }) =>
      archiveGenerator(context.db, context.access, input),
    ),
    setTarget: inOrganization.powerLog.setTarget.handler(({ context, input }) =>
      setPowerTarget(context.db, context.access, input),
    ),
  },
  pos: {
    setup: inOrganization.pos.setup.handler(({ context, input }) =>
      getPosSetup(context.db, context.access, input),
    ),
    items: inOrganization.pos.items.handler(({ context, input }) =>
      listPosItems(context.db, context.access, input),
    ),
    tables: inOrganization.pos.tables.handler(({ context, input }) =>
      getPosTables(context.db, context.access, input),
    ),
    menu: inOrganization.pos.menu.handler(({ context, input }) =>
      getPosMenu(context.db, context.access, input),
    ),
    saveOutlet: inOrganization.pos.saveOutlet.handler(({ context, input }) =>
      posOutlets.saveOutlet(context.db, context.access, input),
    ),
    archiveOutlet: inOrganization.pos.archiveOutlet.handler(({ context, input }) =>
      posOutlets.archiveOutlet(context.db, context.access, input),
    ),
    saveTable: inOrganization.pos.saveTable.handler(({ context, input }) =>
      posOutlets.saveTable(context.db, context.access, input),
    ),
    archiveTable: inOrganization.pos.archiveTable.handler(({ context, input }) =>
      posOutlets.archiveTable(context.db, context.access, input),
    ),
    saveStation: inOrganization.pos.saveStation.handler(({ context, input }) =>
      posOutlets.saveStation(context.db, context.access, input),
    ),
    archiveStation: inOrganization.pos.archiveStation.handler(({ context, input }) =>
      posOutlets.archiveStation(context.db, context.access, input),
    ),
    saveCategory: inOrganization.pos.saveCategory.handler(({ context, input }) =>
      posMenu.saveCategory(context.db, context.access, input),
    ),
    moveCategory: inOrganization.pos.moveCategory.handler(({ context, input }) =>
      posMenu.moveCategory(context.db, context.access, input),
    ),
    archiveCategory: inOrganization.pos.archiveCategory.handler(({ context, input }) =>
      posMenu.archiveCategory(context.db, context.access, input),
    ),
    saveItem: inOrganization.pos.saveItem.handler(({ context, input }) =>
      posMenu.saveItem(context.db, context.access, input),
    ),
    setAvailable: inOrganization.pos.setAvailable.handler(({ context, input }) =>
      posMenu.setItemAvailable(context.db, context.access, input),
    ),
    archiveItem: inOrganization.pos.archiveItem.handler(({ context, input }) =>
      posMenu.archiveItem(context.db, context.access, input),
    ),
    restoreItem: inOrganization.pos.restoreItem.handler(({ context, input }) =>
      posMenu.restoreItem(context.db, context.access, input),
    ),
    setItemPhoto: inOrganization.pos.setItemPhoto.handler(({ context, input }) =>
      menuPhotos.setItemPhoto(context, context.access, input),
    ),
    removeItemPhoto: inOrganization.pos.removeItemPhoto.handler(({ context, input }) =>
      menuPhotos.removeItemPhoto(context, context.access, input),
    ),
    setGuestMenu: inOrganization.pos.setGuestMenu.handler(({ context, input }) =>
      guestMenu.setGuestMenu(context.db, context.access, input),
    ),
    newGuestMenuLink: inOrganization.pos.newGuestMenuLink.handler(({ context, input }) =>
      guestMenu.newGuestMenuLink(context.db, context.access, input),
    ),
    thisDevice: inOrganization.pos.thisDevice.handler(({ context }) =>
      posDevice.thisDevice(context.db, context.access, context.headers),
    ),
    setHomeOutlet: inOrganization.pos.setHomeOutlet.handler(({ context, input }) =>
      posDevice.setHomeOutlet(context.db, context.access, input, context.headers),
    ),
    floor: inOrganization.pos.floor.handler(({ context, input }) =>
      getFloor(context.db, context.access, input),
    ),
    check: {
      get: inOrganization.pos.check.get.handler(({ context, input }) =>
        getCheck(context.db, context.access, input),
      ),
      open: inOrganization.pos.check.open.handler(({ context, input }) =>
        posChecks.openCheck(context.db, context.access, input),
      ),
      addLines: inOrganization.pos.check.addLines.handler(({ context, input }) =>
        posChecks.addLines(context.db, context.access, input),
      ),
      setCovers: inOrganization.pos.check.setCovers.handler(({ context, input }) =>
        posChecks.setCovers(context.db, context.access, input),
      ),
      send: inOrganization.pos.check.send.handler(({ context, input }) =>
        posChecks.send(context.db, context.access, input),
      ),
      voidUnsent: inOrganization.pos.check.voidUnsent.handler(({ context, input }) =>
        posChecks.voidUnsent(context.db, context.access, input),
      ),
      voidSent: inOrganization.pos.check.voidSent.handler(({ context, input }) =>
        posCorrections.voidSent(context.db, context.access, input),
      ),
      bill: inOrganization.pos.check.bill.handler(({ context, input }) =>
        posBills.bill(context.db, context.access, input),
      ),
      split: inOrganization.pos.check.split.handler(({ context, input }) =>
        posBills.split(context.db, context.access, input),
      ),
      merge: inOrganization.pos.check.merge.handler(({ context, input }) =>
        posBills.merge(context.db, context.access, input),
      ),
      pay: inOrganization.pos.check.pay.handler(({ context, input }) =>
        posPay.pay(context.db, context.access, input),
      ),
      postToRoom: inOrganization.pos.check.postToRoom.handler(({ context, input }) =>
        posRoom.postToRoom(context.db, context.access, input),
      ),
      comp: inOrganization.pos.check.comp.handler(({ context, input }) =>
        posCorrections.comp(context.db, context.access, input),
      ),
    },
    inHouse: inOrganization.pos.inHouse.handler(({ context, input }) =>
      posRoom.inHouse(context.db, context.access, input),
    ),
    approvers: inOrganization.pos.approvers.handler(({ context, input }) =>
      posCorrections.posApprovers(context.db, context.access, input),
    ),
  },
  stays: {
    roomOptions: inOrganization.stays.roomOptions.handler(({ context, input }) =>
      roomOptions(context.db, context.access, input),
    ),
    assignRoom: inOrganization.stays.assignRoom.handler(({ context, input }) =>
      assignRoom(context.db, context.access, input),
    ),
  },
  penalties: {
    waive: inOrganization.penalties.waive.handler(({ context, input }) =>
      waivePenalty(context.db, context.access, input),
    ),
  },
  notifications: {
    list: inOrganization.notifications.list.handler(({ context, input }) =>
      notifications.listNotifications(context.db, context.access, input),
    ),
    count: inOrganization.notifications.count.handler(({ context, input }) =>
      notifications.countUnread(context.db, context.access, input),
    ),
    markRead: inOrganization.notifications.markRead.handler(({ context, input }) =>
      notifications.markRead(context.db, context.access, input),
    ),
    markAllRead: inOrganization.notifications.markAllRead.handler(({ context, input }) =>
      notifications.markAllRead(context.db, context.access, input),
    ),
  },
  approvals: {
    approvers: inOrganization.approvals.approvers.handler(async ({ context, input }) =>
      approvals.listApprovers(
        context.db,
        context.access,
        input,
        await approvals.thisDevice(context.db, context.access, context.headers),
      ),
    ),
    // The PIN check has its own lockout; this caps guessing across many approvers from one session.
    approveHere: inOrganization.approvals.approveHere.handler(async ({ context, input }) => {
      context.limiter.take(`approve-here:${context.access.memberId}`, 30, 600)
      return approvals.approveHere(
        context.db,
        context.access,
        input,
        await approvals.thisDevice(context.db, context.access, context.headers),
      )
    }),
    // Each request lands in someone's inbox: 20 per person per 10 minutes is plenty.
    request: inOrganization.approvals.request.handler(async ({ context, input }) => {
      context.limiter.take(`approval-request:${context.access.memberId}`, 20, 600)
      return approvals.requestApproval(
        context.db,
        context.access,
        input,
        await approvals.thisDevice(context.db, context.access, context.headers),
      )
    }),
    get: inOrganization.approvals.get.handler(({ context, input }) =>
      approvals.getApproval(context.db, context.access, input.id),
    ),
    list: inOrganization.approvals.list.handler(({ context, input }) =>
      approvals.listApprovals(context.db, context.access, input),
    ),
    count: inOrganization.approvals.count.handler(({ context, input }) =>
      approvals.countWaiting(context.db, context.access, input),
    ),
    approve: inOrganization.approvals.approve.handler(({ context, input }) => {
      context.limiter.take(`approve:${context.access.memberId}`, 30, 600)
      return approvals.approveRequest(context.db, context.access, input)
    }),
    decline: inOrganization.approvals.decline.handler(({ context, input }) =>
      approvals.declineRequest(context.db, context.access, input),
    ),
    cancel: inOrganization.approvals.cancel.handler(({ context, input }) =>
      approvals.cancelRequest(context.db, context.access, input),
    ),
  },
  guests: {
    search: inOrganization.guests.search.handler(async ({ context, input }) => {
      // Phone and email searches are counted (privacy gaps); names aren't.
      await takeContactSearch(context.db, context.access, input.q)
      return searchGuests(context.db, context.access, input)
    }),
    // Stage 4 brick 9: guest profiles across the group.
    list: inOrganization.guests.list.handler(async ({ context, input }) => {
      // Phone and email searches are counted (privacy gaps); names aren't.
      await takeContactSearch(context.db, context.access, input.q)
      return guestList.listGuests(context.db, context.access, input)
    }),
    duplicates: inOrganization.guests.duplicates.handler(({ context }) =>
      guestList.duplicatePairs(context.db, context.access),
    ),
    get: inOrganization.guests.get.handler(({ context, input }) =>
      guestProfile.getProfile(context.db, context.access, input),
    ),
    stays: inOrganization.guests.stays.handler(({ context, input }) =>
      guestProfile.guestStays(context.db, context.access, input),
    ),
    contact: inOrganization.guests.contact.handler(async ({ context, input }) => {
      return guestProfile.guestContact(context.db, context.access, input, context.resHeaders)
    }),
    update: inOrganization.guests.update.handler(({ context, input }) =>
      guestEdit.updateGuest(context.db, context.access, input),
    ),
    setVip: inOrganization.guests.setVip.handler(({ context, input }) =>
      guestEdit.setVip(context.db, context.access, input),
    ),
    setPreferences: inOrganization.guests.setPreferences.handler(({ context, input }) =>
      guestEdit.setPreferences(context.db, context.access, input),
    ),
    addNote: inOrganization.guests.addNote.handler(({ context, input }) =>
      guestEdit.addNote(context.db, context.access, input),
    ),
    archiveNote: inOrganization.guests.archiveNote.handler(({ context, input }) =>
      guestEdit.archiveNote(context.db, context.access, input),
    ),
    blacklist: inOrganization.guests.blacklist.handler(({ context, input }) =>
      guestBlacklist.blacklistGuest(context.db, context.access, input),
    ),
    liftBlacklist: inOrganization.guests.liftBlacklist.handler(({ context, input }) =>
      guestBlacklist.liftBlacklist(context.db, context.access, input),
    ),
    compare: inOrganization.guests.compare.handler(({ context, input }) =>
      guestMerge.compareGuests(context.db, context.access, input),
    ),
    merge: inOrganization.guests.merge.handler(({ context, input }) =>
      guestMerge.mergeGuests(context.db, context.access, input),
    ),
    blacklistBlock: inOrganization.guests.blacklistBlock.handler(({ context, input }) =>
      guestBlacklist.blacklistBlock(context.db, context.access, input),
    ),
    setBlacklistBlock: inOrganization.guests.setBlacklistBlock.handler(({ context, input }) =>
      guestBlacklist.setBlacklistBlock(context.db, context.access, input),
    ),
  },
  taxes: {
    get: inOrganization.taxes.get.handler(({ context, input }) =>
      taxes.getTaxSetup(context.db, context.access, input.propertyId),
    ),
    setUp: inOrganization.taxes.setUp.handler(({ context, input }) =>
      taxWrites.setUpTaxes(context.db, context.access, input.propertyId),
    ),
    create: inOrganization.taxes.create.handler(({ context, input }) =>
      taxWrites.createTax(context.db, context.access, input),
    ),
    update: inOrganization.taxes.update.handler(({ context, input }) =>
      taxWrites.updateTax(context.db, context.access, input),
    ),
    schedule: inOrganization.taxes.schedule.handler(({ context, input }) =>
      taxWrites.scheduleTaxRate(context.db, context.access, input),
    ),
    cancel: inOrganization.taxes.cancel.handler(({ context, input }) =>
      taxWrites.cancelTaxRate(context.db, context.access, input),
    ),
    verify: inOrganization.taxes.verify.handler(({ context, input }) =>
      taxWrites.verifyTaxRate(context.db, context.access, input),
    ),
    inForce: inOrganization.taxes.inForce.handler(({ context, input }) =>
      taxes.taxRulesInForce(context.db, context.access, input),
    ),
    quote: inOrganization.taxes.quote.handler(({ context, input }) =>
      taxes.quoteTaxLines(context.db, context.access, input),
    ),
  },
  paymentMethods: {
    get: inOrganization.paymentMethods.get.handler(({ context, input }) =>
      paymentMethods.getPaymentSetup(context.db, context.access, input.propertyId),
    ),
    set: inOrganization.paymentMethods.set.handler(({ context, input }) =>
      paymentMethods.setPaymentMethod(context.db, context.access, input),
    ),
  },
  bankAccounts: {
    list: inOrganization.bankAccounts.list.handler(({ context, input }) =>
      bankAccounts.listBankAccounts(context.db, context.access, input),
    ),
    create: inOrganization.bankAccounts.create.handler(({ context, input }) =>
      bankAccounts.createBankAccount(context, context.access, input),
    ),
    update: inOrganization.bankAccounts.update.handler(({ context, input }) =>
      bankAccounts.updateBankAccount(context, context.access, input),
    ),
    archive: inOrganization.bankAccounts.archive.handler(({ context, input }) =>
      bankAccounts.archiveBankAccount(context, context.access, input),
    ),
    restore: inOrganization.bankAccounts.restore.handler(({ context, input }) =>
      bankAccounts.restoreBankAccount(context, context.access, input),
    ),
  },
  posTerminals: {
    list: inOrganization.posTerminals.list.handler(({ context, input }) =>
      terminals.listPosTerminals(context.db, context.access, input),
    ),
    create: inOrganization.posTerminals.create.handler(({ context, input }) =>
      terminals.createPosTerminal(context.db, context.access, input),
    ),
    update: inOrganization.posTerminals.update.handler(({ context, input }) =>
      terminals.updatePosTerminal(context.db, context.access, input),
    ),
    archive: inOrganization.posTerminals.archive.handler(({ context, input }) =>
      terminals.archivePosTerminal(context.db, context.access, input),
    ),
    restore: inOrganization.posTerminals.restore.handler(({ context, input }) =>
      terminals.restorePosTerminal(context.db, context.access, input),
    ),
  },
  cash: {
    myShift: inOrganization.cash.myShift.handler(({ context, input }) =>
      myShift(context.db, context.access, input),
    ),
    open: inOrganization.cash.open.handler(async ({ context, input }) =>
      openShift(context.db, context.access, input, {
        device: await approvals.thisDevice(context.db, context.access, context.headers),
      }),
    ),
    countLines: inOrganization.cash.countLines.handler(({ context, input }) =>
      countLines(context.db, context.access, input),
    ),
    submitCount: inOrganization.cash.submitCount.handler(({ context, input }) =>
      submitCount(context.db, context.access, input),
    ),
    close: inOrganization.cash.close.handler(({ context, input }) =>
      closeShift(context.db, context.access, input),
    ),
    shifts: {
      list: inOrganization.cash.shifts.list.handler(({ context, input }) =>
        listShifts(context.db, context.access, input),
      ),
      get: inOrganization.cash.shifts.get.handler(({ context, input }) =>
        getShift(context.db, context.access, input),
      ),
    },
    drawers: {
      list: inOrganization.cash.drawers.list.handler(({ context, input }) =>
        drawers.listDrawers(context.db, context.access, input),
      ),
      create: inOrganization.cash.drawers.create.handler(({ context, input }) =>
        drawers.createDrawer(context.db, context.access, input),
      ),
      update: inOrganization.cash.drawers.update.handler(({ context, input }) =>
        drawers.updateDrawer(context.db, context.access, input),
      ),
      archive: inOrganization.cash.drawers.archive.handler(({ context, input }) =>
        drawers.archiveDrawer(context.db, context.access, input),
      ),
      restore: inOrganization.cash.drawers.restore.handler(({ context, input }) =>
        drawers.restoreDrawer(context.db, context.access, input),
      ),
    },
  },
  channels: {
    settings: inOrganization.channels.settings.handler(({ context, input }) =>
      channelSetup.getChannelSettings(distribution(context), context.access, input),
    ),
    connect: inOrganization.channels.connect.handler(({ context, input }) =>
      channelSetup.connectChannels(distribution(context), context.access, input),
    ),
    refresh: inOrganization.channels.refresh.handler(({ context, input }) =>
      channelSetup.refreshChannels(distribution(context), context.access, input),
    ),
    saveMapping: inOrganization.channels.saveMapping.handler(({ context, input }) =>
      channelSetup.saveChannelMapping(distribution(context), context.access, input),
    ),
    resync: inOrganization.channels.resync.handler(({ context, input }) =>
      channelSetup.requestResync(distribution(context), context.access, input),
    ),
    disconnect: inOrganization.channels.disconnect.handler(({ context, input }) =>
      channelSetup.disconnectChannels(distribution(context), context.access, input),
    ),
    status: inOrganization.channels.status.handler(({ context, input }) =>
      channelLog.channelStatus(distribution(context), context.access, input),
    ),
    log: inOrganization.channels.log.handler(({ context, input }) =>
      channelLog.listPushes(distribution(context), context.access, input),
    ),
    demoFailNext: inOrganization.channels.demoFailNext.handler(({ context, input }) =>
      channelSetup.demoFailNext(distribution(context), context.access, input),
    ),
    incoming: inOrganization.channels.incoming.handler(({ context, input }) =>
      channelIncoming.listIncoming(distribution(context), context.access, input),
    ),
    retry: inOrganization.channels.retry.handler(({ context, input }) =>
      channelIncoming.retryEvent(distribution(context), context.access, input),
    ),
    demoBooking: inOrganization.channels.demoBooking.handler(({ context, input }) =>
      sendDemoBooking(distribution(context), context.access, input),
    ),
  },
  guestMessages: {
    settings: inOrganization.guestMessages.settings.handler(({ context, input }) =>
      guestMessageSettings.getMessageSettings(messaging(context), context.access, input),
    ),
    saveTemplate: inOrganization.guestMessages.saveTemplate.handler(({ context, input }) =>
      guestMessageSettings.saveTemplate(messaging(context), context.access, input),
    ),
    saveChannels: inOrganization.guestMessages.saveChannels.handler(({ context, input }) =>
      guestMessageSettings.saveChannels(messaging(context), context.access, input),
    ),
    checkWhatsApp: inOrganization.guestMessages.checkWhatsApp.handler(({ context, input }) =>
      guestMessageSettings.checkWhatsApp(messaging(context), context.access, input),
    ),
    useDemoWhatsApp: inOrganization.guestMessages.useDemoWhatsApp.handler(({ context, input }) =>
      guestMessageSettings.useDemoWhatsApp(messaging(context), context.access, input),
    ),
    saveInstagram: inOrganization.guestMessages.saveInstagram.handler(({ context, input }) =>
      instagramSettings.saveInstagram(messaging(context), context.access, input),
    ),
    checkInstagram: inOrganization.guestMessages.checkInstagram.handler(({ context, input }) =>
      instagramSettings.checkInstagram(messaging(context), context.access, input),
    ),
    useDemoInstagram: inOrganization.guestMessages.useDemoInstagram.handler(({ context, input }) =>
      instagramSettings.useDemoInstagram(messaging(context), context.access, input),
    ),
    sendTest: inOrganization.guestMessages.sendTest.handler(({ context, input }) =>
      guestMessageSettings.sendTestMessage(messaging(context), context.access, input),
    ),
    log: inOrganization.guestMessages.log.handler(({ context, input }) =>
      guestMessageLog.listMessages(context.db, context.access, input),
    ),
    resend: inOrganization.guestMessages.resend.handler(({ context, input }) =>
      guestMessageLog.resendMessage(
        { db: context.db, queue: context.payments.queue },
        context.access,
        input,
      ),
    ),
  },
  inbox: {
    list: inOrganization.inbox.list.handler(async ({ context, input }) => {
      // Phone and email searches are counted (privacy gaps); names aren't.
      await takeContactSearch(context.db, context.access, input.search)
      return listConversations(messaging(context), context.access, input)
    }),
    unread: inOrganization.inbox.unread.handler(({ context, input }) =>
      unreadCount(context.db, context.access, input),
    ),
    open: inOrganization.inbox.open.handler(({ context, input }) =>
      inboxHandling.openConversation(messaging(context), context.access, input),
    ),
    // A person sends at most 30 replies a minute: a stuck key or a script can't flood a guest.
    send: inOrganization.inbox.send.handler(({ context, input }) => {
      context.limiter.take(`inbox-send:${context.access.memberId}`, 30, 60)
      return inboxSend.sendText(messaging(context), context.access, input)
    }),
    sendFollowUp: inOrganization.inbox.sendFollowUp.handler(({ context, input }) => {
      context.limiter.take(`inbox-send:${context.access.memberId}`, 30, 60)
      return inboxSend.sendFollowUp(messaging(context), context.access, input)
    }),
    retry: inOrganization.inbox.retry.handler(({ context, input }) => {
      context.limiter.take(`inbox-send:${context.access.memberId}`, 30, 60)
      return inboxSend.retryMessage(messaging(context), context.access, input)
    }),
    takeOver: inOrganization.inbox.takeOver.handler(({ context, input }) =>
      inboxHandling.takeOver(messaging(context), context.access, input),
    ),
    handBack: inOrganization.inbox.handBack.handler(({ context, input }) =>
      inboxHandling.handBack(messaging(context), context.access, input),
    ),
    assign: inOrganization.inbox.assign.handler(({ context, input }) =>
      inboxHandling.assignConversation(messaging(context), context.access, input),
    ),
    assignees: inOrganization.inbox.assignees.handler(({ context, input }) =>
      inboxHandling.listAssignees(messaging(context), context.access, input),
    ),
    delete: inOrganization.inbox.delete.handler(({ context, input }) =>
      deleteConversation(messaging(context), context.access, input),
    ),
    quickReplies: inOrganization.inbox.quickReplies.handler(({ context, input }) =>
      quickReplies.listQuickReplies(messaging(context), context.access, input),
    ),
    saveQuickReply: inOrganization.inbox.saveQuickReply.handler(({ context, input }) =>
      quickReplies.saveQuickReply(messaging(context), context.access, input),
    ),
    deleteQuickReply: inOrganization.inbox.deleteQuickReply.handler(({ context, input }) =>
      quickReplies.deleteQuickReply(messaging(context), context.access, input),
    ),
    demoMessage: inOrganization.inbox.demoMessage.handler(({ context, input }) =>
      sendDemoMessage(messaging(context), context.access, input),
    ),
    letAssistantAnswer: inOrganization.inbox.letAssistantAnswer.handler(({ context, input }) =>
      letAssistantAnswer(messaging(context), context.access, input),
    ),
    // Stage 6: book from a chat.
    sendDetailsList: inOrganization.inbox.sendDetailsList.handler(({ context, input }) => {
      context.limiter.take(`inbox-send:${context.access.memberId}`, 30, 60)
      return inboxSend.sendDetailsList(messaging(context), context.access, input)
    }),
    saveDetailsList: inOrganization.inbox.saveDetailsList.handler(({ context, input }) =>
      quickReplies.saveDetailsList(messaging(context), context.access, input),
    ),
    sendBooking: inOrganization.inbox.sendBooking.handler(({ context, input }) => {
      context.limiter.take(`inbox-send:${context.access.memberId}`, 30, 60)
      return sendBooking({ ...messaging(context), pay: pay(context) }, context.access, input)
    }),
    demoChatPay: inOrganization.inbox.demoChatPay.handler(({ context, input }) =>
      demoChatPay({ ...messaging(context), pay: pay(context) }, context.access, input),
    ),
  },
  assistant: {
    get: inOrganization.assistant.get.handler(({ context, input }) =>
      getAssistant(messaging(context), context.access, input),
    ),
    save: inOrganization.assistant.save.handler(({ context, input }) =>
      saveAssistant(messaging(context), context.access, input),
    ),
    recent: inOrganization.assistant.recent.handler(({ context, input }) =>
      recentAnswers(messaging(context), context.access, input),
    ),
  },
  groups: {
    create: inOrganization.groups.create.handler(({ context, input }) =>
      createGroup(context.db, context.access, input),
    ),
    get: inOrganization.groups.get.handler(({ context, input }) =>
      getGroup(context.db, context.access, input),
    ),
    name: inOrganization.groups.name.handler(({ context, input }) =>
      nameRooms(context.db, context.access, input),
    ),
    settleMaster: inOrganization.groups.settleMaster.handler(({ context, input }) =>
      settleMaster(context.db, context.access, input),
    ),
  },
  ownerReport: {
    get: inOrganization.ownerReport.get.handler(({ context, input }) =>
      readOwnerReport(context.db, context.access, input),
    ),
  },
  exceptions: {
    followUp: inOrganization.exceptions.followUp.handler(({ context, input }) =>
      readFollowUp(context.db, context.access, input),
    ),
    addNote: inOrganization.exceptions.addNote.handler(({ context, input }) =>
      addExceptionNote(context.db, context.access, input),
    ),
    markReviewed: inOrganization.exceptions.markReviewed.handler(({ context, input }) =>
      markExceptionReviewed(context.db, context.access, input),
    ),
    reopen: inOrganization.exceptions.reopen.handler(({ context, input }) =>
      reopenException(context.db, context.access, input),
    ),
  },
  groupSettings: {
    get: inOrganization.groupSettings.get.handler(({ context }) =>
      getGroupSettings(context.db, context.access),
    ),
    set: inOrganization.groupSettings.set.handler(({ context, input }) =>
      setGroupSettings(context.db, context.access, input),
    ),
  },
  home: {
    desk: inOrganization.home.desk.handler(({ context, input }) =>
      homeDesk(context.db, context.access, input),
    ),
    hotel: inOrganization.home.hotel.handler(({ context, input }) =>
      homeHotel(context.db, context.access, input),
    ),
    group: inOrganization.home.group.handler(({ context }) =>
      homeGroup(context.db, context.access),
    ),
    work: inOrganization.home.work.handler(({ context, input }) =>
      homeWork(context.db, context.access, input),
    ),
  },
  nightAudit: {
    state: inOrganization.nightAudit.state.handler(({ context, input }) =>
      nightAuditState(context.db, context.access, input, {
        anyTime: context.nightAuditAnyTime ?? false,
      }),
    ),
    groupState: inOrganization.nightAudit.groupState.handler(({ context }) =>
      groupState(context.db, context.access),
    ),
    start: inOrganization.nightAudit.start.handler(({ context, input }) =>
      startNightAudit(audit(context), context.access, input),
    ),
    resume: inOrganization.nightAudit.resume.handler(({ context, input }) =>
      resumeNightAudit(audit(context), context.access, input),
    ),
    markNoShows: inOrganization.nightAudit.markNoShows.handler(({ context, input }) =>
      markNoShows(context.db, context.access, input),
    ),
    extend: inOrganization.nightAudit.extend.handler(({ context, input }) =>
      extendAtAudit(context.db, context.access, input, {
        anyTime: context.nightAuditAnyTime ?? false,
      }),
    ),
    closes: {
      list: inOrganization.nightAudit.closes.list.handler(({ context, input }) =>
        listCloses(context.db, context.access, input),
      ),
      get: inOrganization.nightAudit.closes.get.handler(({ context, input }) =>
        getClose(context.db, context.access, input),
      ),
      print: inOrganization.nightAudit.closes.print.handler(({ context, input }) =>
        printClose(context.db, context.access, input),
      ),
    },
  },
  reports: {
    get: inOrganization.reports.get.handler(({ context, input }) =>
      getReport(context.db, context.access, input),
    ),
    exportRegister: inOrganization.reports.exportRegister.handler(({ context, input }) =>
      exportRegister(context.db, context.access, input),
    ),
  },
  // Decision 0055: bookings awaiting a transfer, and Confirm payment.
  bookingTransfers: {
    list: inOrganization.bookingTransfers.list.handler(({ context, input }) =>
      transfersToConfirm(context.db, context.access, input),
    ),
    count: inOrganization.bookingTransfers.count.handler(({ context, input }) =>
      transferCount(context.db, context.access, input),
    ),
    confirm: inOrganization.bookingTransfers.confirm.handler(({ context, input }) =>
      confirmBookingTransfer(context.db, context.access, input),
    ),
  },
  frontDesk: {
    list: inOrganization.frontDesk.list.handler(({ context, input }) =>
      frontDeskList(context.db, context.access, input),
    ),
    hotels: inOrganization.frontDesk.hotels.handler(({ context }) =>
      frontDeskHotels(context.db, context.access),
    ),
    lateCheckOut: inOrganization.frontDesk.lateCheckOut.handler(({ context, input }) =>
      lateCheckOutPrice(context.db, context.access, input),
    ),
  },
  checkIn: {
    prepare: inOrganization.checkIn.prepare.handler(({ context, input }) =>
      prepareCheckIn(context.db, context.access, input),
    ),
    checkIn: inOrganization.checkIn.checkIn.handler(({ context, input }) =>
      checkIn(context, context.access, input),
    ),
    undo: inOrganization.checkIn.undo.handler(({ context, input }) =>
      undoCheckIn(context.db, context.access, input),
    ),
    reverse: inOrganization.checkIn.reverse.handler(({ context, input }) =>
      reverseCheckIn(context.db, context.access, input),
    ),
  },
  walkIn: {
    options: inOrganization.walkIn.options.handler(({ context, input }) =>
      walkInOptions(context.db, context.access, input),
    ),
    returning: inOrganization.walkIn.returning.handler(({ context, input }) =>
      returningGuest(context.db, context.access, input),
    ),
    checkIn: inOrganization.walkIn.checkIn.handler(({ context, input }) =>
      walkInCheckIn(context, context.access, input),
    ),
  },
  registrations: {
    get: inOrganization.registrations.get.handler(({ context, input }) =>
      registrations.stayRegistrations(context.db, context.access, input),
    ),
    reveal: inOrganization.registrations.reveal.handler(({ context, input }) =>
      registrations.revealNumber(context.db, context.access, input, context.resHeaders),
    ),
    uploadIdDocument: inOrganization.registrations.uploadIdDocument.handler(({ context, input }) =>
      uploadIdDocument(context, context.access, input),
    ),
    viewIdDocument: inOrganization.registrations.viewIdDocument.handler(({ context, input }) =>
      viewIdDocument(context, context.access, input, context.resHeaders),
    ),
    attachIdDocument: inOrganization.registrations.attachIdDocument.handler(({ context, input }) =>
      registrations.attachIdDocumentLater(context.db, context.access, input),
    ),
    finish: inOrganization.registrations.finish.handler(({ context, input }) =>
      finishRegistration(context.db, context.access, input),
    ),
  },
  documents: {
    registrationCard: inOrganization.documents.registrationCard.handler(({ context, input }) =>
      printRegistrationCard(context, context.access, input),
    ),
    blankCards: inOrganization.documents.blankCards.handler(({ context, input }) =>
      printBlankCards(context, context.access, input),
    ),
    invoiceLink: inOrganization.documents.invoiceLink.handler(({ context, input }) =>
      invoiceLink(context, context.access, input),
    ),
    creditNoteLink: inOrganization.documents.creditNoteLink.handler(({ context, input }) =>
      creditNoteLink(context, context.access, input),
    ),
    statementLink: inOrganization.documents.statementLink.handler(({ context, input }) =>
      statementLink(context, context.access, input),
    ),
  },
  corporate: {
    list: inOrganization.corporate.list.handler(({ context, input }) =>
      corporateRead.listAccounts(context.db, context.access, input),
    ),
    search: inOrganization.corporate.search.handler(({ context, input }) =>
      corporateRead.searchAccounts(context.db, context.access, input),
    ),
    get: inOrganization.corporate.get.handler(({ context, input }) =>
      corporateRead.getAccount(context.db, context.access, input),
    ),
    contact: inOrganization.corporate.contact.handler(async ({ context, input }) => {
      return corporateRead.accountContact(context.db, context.access, input, context.resHeaders)
    }),
    invoices: inOrganization.corporate.invoices.handler(({ context, input }) =>
      corporateRead.listInvoices(context.db, context.access, input),
    ),
    receipts: inOrganization.corporate.receipts.handler(({ context, input }) =>
      corporateRead.listReceipts(context.db, context.access, input),
    ),
    create: inOrganization.corporate.create.handler(({ context, input }) =>
      accounts.createAccount(context.db, context.access, input),
    ),
    update: inOrganization.corporate.update.handler(({ context, input }) =>
      accounts.updateAccount(context.db, context.access, input),
    ),
    setCredit: inOrganization.corporate.setCredit.handler(({ context, input }) =>
      accounts.setCredit(context.db, context.access, input),
    ),
    archive: inOrganization.corporate.archive.handler(({ context, input }) =>
      accounts.archiveAccount(context.db, context.access, input),
    ),
    restore: inOrganization.corporate.restore.handler(({ context, input }) =>
      accounts.restoreAccount(context.db, context.access, input),
    ),
    linkPlan: inOrganization.corporate.linkPlan.handler(({ context, input }) =>
      plans.linkPlan(context.db, context.access, input),
    ),
    unlinkPlan: inOrganization.corporate.unlinkPlan.handler(({ context, input }) =>
      plans.unlinkPlan(context.db, context.access, input),
    ),
    linkablePlans: inOrganization.corporate.linkablePlans.handler(({ context, input }) =>
      plans.linkablePlans(context.db, context.access, input),
    ),
  },
  travelAgents: {
    list: inOrganization.travelAgents.list.handler(({ context, input }) =>
      agentsRead.listAgents(context.db, context.access, input),
    ),
    search: inOrganization.travelAgents.search.handler(({ context, input }) =>
      agentsRead.searchAgents(context.db, context.access, input),
    ),
    get: inOrganization.travelAgents.get.handler(({ context, input }) =>
      agentsRead.getAgent(context.db, context.access, input),
    ),
    contact: inOrganization.travelAgents.contact.handler(async ({ context, input }) => {
      return agentsRead.agentContact(context.db, context.access, input, context.resHeaders)
    }),
    bookings: inOrganization.travelAgents.bookings.handler(({ context, input }) =>
      agentsRead.agentBookings(context.db, context.access, input),
    ),
    create: inOrganization.travelAgents.create.handler(({ context, input }) =>
      agents.createAgent(context.db, context.access, input),
    ),
    update: inOrganization.travelAgents.update.handler(({ context, input }) =>
      agents.updateAgent(context.db, context.access, input),
    ),
    archive: inOrganization.travelAgents.archive.handler(({ context, input }) =>
      agents.archiveAgent(context.db, context.access, input),
    ),
    setPlanAgents: inOrganization.travelAgents.setPlanAgents.handler(({ context, input }) =>
      agentPlans.setPlanAgents(context.db, context.access, input),
    ),
  },
  ledger: {
    overview: inOrganization.ledger.overview.handler(({ context }) =>
      ledgerWorkflow.ledgerOverview(context.db, context.access),
    ),
    accounts: inOrganization.ledger.accounts.handler(({ context, input }) =>
      ledgerAccounts.listAccounts(context.db, context.access, input),
    ),
    createAccount: inOrganization.ledger.createAccount.handler(({ context, input }) =>
      ledgerAccounts.createAccount(context.db, context.access, input),
    ),
    updateAccount: inOrganization.ledger.updateAccount.handler(({ context, input }) =>
      ledgerAccounts.updateAccount(context.db, context.access, input),
    ),
    archiveAccount: inOrganization.ledger.archiveAccount.handler(({ context, input }) =>
      ledgerAccounts.archiveAccount(context.db, context.access, input),
    ),
    mappings: inOrganization.ledger.mappings.handler(({ context, input }) =>
      ledgerMappings.listMappings(context.db, context.access, input),
    ),
    setMapping: inOrganization.ledger.setMapping.handler(({ context, input }) =>
      ledgerMappings.setMapping(context.db, context.access, input),
    ),
    journals: inOrganization.ledger.journals.handler(({ context, input }) =>
      ledgerJournals.listJournals(context.db, context.access, input),
    ),
    journal: inOrganization.ledger.journal.handler(({ context, input }) =>
      ledgerJournals.getJournal(context.db, context.access, input),
    ),
    draftJournal: inOrganization.ledger.draftJournal.handler(({ context, input }) =>
      ledgerJournals.draftJournal(context.db, context.access, input),
    ),
    updateJournal: inOrganization.ledger.updateJournal.handler(({ context, input }) =>
      ledgerJournals.updateJournal(context.db, context.access, input),
    ),
    discardJournal: inOrganization.ledger.discardJournal.handler(({ context, input }) =>
      ledgerJournals.discardJournal(context.db, context.access, input),
    ),
    approvers: inOrganization.ledger.approvers.handler(({ context, input }) =>
      ledgerWorkflow.journalApprovers(context.db, context.access, input),
    ),
    submitJournal: inOrganization.ledger.submitJournal.handler(({ context, input }) =>
      ledgerWorkflow.submitJournal(context.db, context.access, input),
    ),
    reverseJournal: inOrganization.ledger.reverseJournal.handler(({ context, input }) =>
      ledgerWorkflow.reverseJournal(context.db, context.access, input),
    ),
    months: inOrganization.ledger.months.handler(({ context, input }) =>
      ledgerPeriods.listMonths(context.db, context.access, input),
    ),
    lockMonth: inOrganization.ledger.lockMonth.handler(({ context, input }) =>
      ledgerPeriods.lockMonth(context.db, context.access, input),
    ),
    // Stage 5 brick 2: the company's dates the lock held back post once it reopens.
    reopenMonth: inOrganization.ledger.reopenMonth.handler(async ({ context, input }) => {
      const month = await ledgerPeriods.reopenMonth(context.db, context.access, input)
      await queueBackfill(context.payments.queue, {
        organizationId: context.access.organizationId,
        entityId: input.entityId,
      })
      return month
    }),
  },
  // Stage 5 brick 6: suppliers, bills and petty cash. Vento records payments; it moves no money.
  suppliers: {
    list: inOrganization.suppliers.list.handler(({ context, input }) =>
      suppliers.listSuppliers(context.db, context.access, input),
    ),
    get: inOrganization.suppliers.get.handler(({ context, input }) =>
      suppliers.getSupplier(context.db, context.access, input.supplierId),
    ),
    reveal: inOrganization.suppliers.reveal.handler(async ({ context, input }) => {
      return suppliers.revealSupplier(context.db, context.access, input, context.resHeaders)
    }),
    create: inOrganization.suppliers.create.handler(({ context, input }) =>
      suppliers.createSupplier(context.db, context.access, input),
    ),
    update: inOrganization.suppliers.update.handler(({ context, input }) =>
      suppliers.updateSupplier(
        { db: context.db, email: context.email, webOrigin: context.webOrigin },
        context.access,
        input,
      ),
    ),
    archive: inOrganization.suppliers.archive.handler(({ context, input }) =>
      suppliers.archiveSupplier(context.db, context.access, input),
    ),
    restore: inOrganization.suppliers.restore.handler(({ context, input }) =>
      suppliers.restoreSupplier(context.db, context.access, input),
    ),
  },
  bank: {
    accounts: inOrganization.bank.accounts.handler(({ context }) =>
      bankReconcile.listBankAccounts(context.db, context.access),
    ),
    reconciliation: inOrganization.bank.reconciliation.handler(({ context, input }) =>
      bankReconcile.getReconciliation(context.db, context.access, input),
    ),
    setClosing: inOrganization.bank.setClosing.handler(({ context, input }) =>
      bankReconcile.setClosing(context.db, context.access, input),
    ),
    signOff: inOrganization.bank.signOff.handler(({ context, input }) =>
      bankReconcile.signOff(context.db, context.access, input),
    ),
    moneyOut: {
      list: inOrganization.bank.moneyOut.list.handler(({ context, input }) =>
        moneyOut.listMoneyOut(context.db, context.access, input),
      ),
      candidates: inOrganization.bank.moneyOut.candidates.handler(({ context, input }) =>
        moneyOut.debitCandidates(context.db, context.access, input),
      ),
      chargeOptions: inOrganization.bank.moneyOut.chargeOptions.handler(({ context, input }) =>
        moneyOut.chargeOptions(context.db, context.access, input),
      ),
      match: inOrganization.bank.moneyOut.match.handler(({ context, input }) =>
        bankLinks.matchDebit(context.db, context.access, input),
      ),
      charge: inOrganization.bank.moneyOut.charge.handler(({ context, input }) =>
        bankLinks.postCharge(context.db, context.access, input),
      ),
      undo: inOrganization.bank.moneyOut.undo.handler(({ context, input }) =>
        bankLinks.undoDebit(context.db, context.access, input),
      ),
    },
  },
  stores: {
    overview: inOrganization.stores.overview.handler(({ context, input }) =>
      storesRead.storesOverview(context.db, context.access, input.propertyId),
    ),
    get: inOrganization.stores.get.handler(({ context, input }) =>
      storesRead.storeDetail(context.db, context.access, input.storeId),
    ),
    create: inOrganization.stores.create.handler(({ context, input }) =>
      storesSetup.createStore(context.db, context.access, input),
    ),
    update: inOrganization.stores.update.handler(({ context, input }) =>
      storesSetup.updateStore(context.db, context.access, input),
    ),
    archive: inOrganization.stores.archive.handler(({ context, input }) =>
      storesSetup.archiveStore(context.db, context.access, input),
    ),
    items: inOrganization.stores.items.handler(({ context, input }) =>
      storesRead.listItems(context.db, context.access, input),
    ),
    createItem: inOrganization.stores.createItem.handler(({ context, input }) =>
      storesSetup.createItem(context.db, context.access, input),
    ),
    updateItem: inOrganization.stores.updateItem.handler(({ context, input }) =>
      storesSetup.updateItem(context.db, context.access, input),
    ),
    archiveItem: inOrganization.stores.archiveItem.handler(({ context, input }) =>
      storesSetup.archiveItem(context.db, context.access, input),
    ),
    addItem: inOrganization.stores.addItem.handler(({ context, input }) =>
      storesSetup.addItem(context.db, context.access, input),
    ),
    setLevels: inOrganization.stores.setLevels.handler(({ context, input }) =>
      storesSetup.setLevels(context.db, context.access, input),
    ),
    setOpening: inOrganization.stores.setOpening.handler(({ context, input }) =>
      storesSetup.setOpening(context.db, context.access, input),
    ),
    countSheet: inOrganization.stores.countSheet.handler(({ context, input }) =>
      storeCount.countSheet(context.db, context.access, input.storeId),
    ),
    submitCount: inOrganization.stores.submitCount.handler(({ context, input }) =>
      storeCount.submitCount(
        context.db,
        context.access,
        input,
        (tx, countId, approverMemberId, idempotencyKey) =>
          approvals.requestApproval(
            tx,
            context.access,
            { kind: 'stock_count', count: { countId }, approverMemberId, idempotencyKey },
            null,
          ),
      ),
    ),
    count: inOrganization.stores.count.handler(({ context, input }) =>
      storeCount.countView(context.db, context.access, input.countId),
    ),
    cancelCount: inOrganization.stores.cancelCount.handler(({ context, input }) =>
      storeCount.cancelCount(context.db, context.access, input),
    ),
    setCountLimit: inOrganization.stores.setCountLimit.handler(({ context, input }) =>
      storesSetup.setCountLimit(context.db, context.access, input),
    ),
  },
  // Stage 5 brick 10: purchase orders and receiving.
  purchaseOrders: {
    list: inOrganization.purchaseOrders.list.handler(({ context, input }) =>
      poView.listOrders(context.db, context.access, input),
    ),
    get: inOrganization.purchaseOrders.get.handler(({ context, input }) =>
      poView.orderView(context.db, context.access, input.orderId),
    ),
    options: inOrganization.purchaseOrders.options.handler(({ context, input }) =>
      poView.orderOptions(context.db, context.access, input.propertyId),
    ),
    create: inOrganization.purchaseOrders.create.handler(({ context, input }) =>
      poOrders.createOrder(context.db, context.access, input),
    ),
    update: inOrganization.purchaseOrders.update.handler(({ context, input }) =>
      poOrders.updateOrder(context.db, context.access, input),
    ),
    submit: inOrganization.purchaseOrders.submit.handler(({ context, input }) =>
      poOrders.submitOrder(
        context.db,
        context.access,
        input,
        (tx, orderId, approverMemberId, idempotencyKey) =>
          approvals.requestApproval(
            tx,
            context.access,
            { kind: 'purchase_order', order: { orderId }, approverMemberId, idempotencyKey },
            null,
          ),
      ),
    ),
    send: inOrganization.purchaseOrders.send.handler(({ context, input }) =>
      poSend.sendOrder({ db: context.db, email: context.messages.email }, context.access, input),
    ),
    printLink: inOrganization.purchaseOrders.printLink.handler(({ context, input }) => {
      context.resHeaders?.set('cache-control', 'no-store')
      return poSend.printLink(context.db, context.access, context.cardSecret, input.orderId)
    }),
    cancel: inOrganization.purchaseOrders.cancel.handler(({ context, input }) =>
      poOrders.cancelOrder(context.db, context.access, input),
    ),
    close: inOrganization.purchaseOrders.close.handler(({ context, input }) =>
      poOrders.closeOrder(context.db, context.access, input),
    ),
    receive: inOrganization.purchaseOrders.receive.handler(({ context, input }) =>
      poReceive.receiveGoods(
        { db: context.db, privateStorage: context.privateStorage },
        context.access,
        input,
      ),
    ),
    receiptPhoto: inOrganization.purchaseOrders.receiptPhoto.handler(({ context, input }) => {
      context.resHeaders?.set('cache-control', 'no-store')
      return poReceive.receiptPhotoLink(
        { db: context.db, privateStorage: context.privateStorage },
        context.access,
        input.receiptId,
      )
    }),
  },
  // Stage 5 brick 11: requisitions, issues and transfers.
  requisitions: {
    list: inOrganization.requisitions.list.handler(({ context, input }) =>
      rqView.listRequisitions(context.db, context.access, input),
    ),
    get: inOrganization.requisitions.get.handler(({ context, input }) =>
      rqView.requisitionView(context.db, context.access, input.requisitionId),
    ),
    options: inOrganization.requisitions.options.handler(({ context, input }) =>
      rqView.requisitionOptions(context.db, context.access, input.propertyId),
    ),
    create: inOrganization.requisitions.create.handler(({ context, input }) =>
      rqRequisitions.createRequisition(context.db, context.access, input),
    ),
    update: inOrganization.requisitions.update.handler(({ context, input }) =>
      rqRequisitions.updateRequisition(context.db, context.access, input),
    ),
    submit: inOrganization.requisitions.submit.handler(({ context, input }) =>
      rqRequisitions.submitRequisition(context.db, context.access, input),
    ),
    approve: inOrganization.requisitions.approve.handler(({ context, input }) =>
      rqRequisitions.approveRequisition(context.db, context.access, input),
    ),
    decline: inOrganization.requisitions.decline.handler(({ context, input }) =>
      rqRequisitions.declineRequisition(context.db, context.access, input),
    ),
    cancel: inOrganization.requisitions.cancel.handler(({ context, input }) =>
      rqRequisitions.cancelRequisition(context.db, context.access, input),
    ),
    issue: inOrganization.requisitions.issue.handler(({ context, input }) =>
      rqIssue.issueStock(context.db, context.access, input),
    ),
    checkStock: inOrganization.requisitions.checkStock.handler(({ context, input }) =>
      rqStockCheck.checkStock(context.db, context.access, input),
    ),
  },
  transfers: {
    list: inOrganization.transfers.list.handler(({ context, input }) =>
      rqView.listTransfers(context.db, context.access, input),
    ),
    get: inOrganization.transfers.get.handler(({ context, input }) =>
      rqView.transferView(context.db, context.access, input.transferId),
    ),
    options: inOrganization.transfers.options.handler(({ context, input }) =>
      rqView.transferOptions(context.db, context.access, input.propertyId),
    ),
    send: inOrganization.transfers.send.handler(({ context, input }) =>
      rqTransfers.sendTransfer(context.db, context.access, input),
    ),
    receive: inOrganization.transfers.receive.handler(({ context, input }) =>
      rqTransfers.receiveTransfer(context.db, context.access, input),
    ),
    cancel: inOrganization.transfers.cancel.handler(({ context, input }) =>
      rqTransfers.cancelTransfer(context.db, context.access, input),
    ),
  },
  employees: {
    list: inOrganization.employees.list.handler(async ({ context, input }) => {
      // Phone and email searches are counted (privacy gaps); names aren't.
      await takeContactSearch(context.db, context.access, input.search)
      return employeeView.listEmployees(context.db, context.access, input)
    }),
    get: inOrganization.employees.get.handler(({ context, input }) =>
      employeeView.employeeView(context.db, context.access, input.employeeId),
    ),
    reveal: inOrganization.employees.reveal.handler(async ({ context, input }) => {
      return revealEmployee(context.db, context.access, input, context.resHeaders)
    }),
    options: inOrganization.employees.options.handler(({ context, input }) =>
      employeeView.employeeOptions(context.db, context.access, input),
    ),
    create: inOrganization.employees.create.handler(({ context, input }) =>
      employeeWrite.createEmployee(context.db, context.access, input),
    ),
    update: inOrganization.employees.update.handler(({ context, input }) =>
      employeeWrite.updateEmployee(context.db, context.access, input),
    ),
    changeBank: inOrganization.employees.changeBank.handler(({ context, input }) =>
      employeePay.changeBank(context.db, context.access, input),
    ),
    changePay: inOrganization.employees.changePay.handler(({ context, input }) =>
      employeePay.changePay(context.db, context.access, input),
    ),
    setYtd: inOrganization.employees.setYtd.handler(({ context, input }) =>
      employeePay.setYtd(context.db, context.access, input),
    ),
    setShareTerms: inOrganization.employees.setShareTerms.handler(({ context, input }) =>
      employeePay.setShareTerms(context.db, context.access, input),
    ),
    markLeft: inOrganization.employees.markLeft.handler(({ context, input }) =>
      employeeWrite.markLeft(context.db, context.access, input),
    ),
    archive: inOrganization.employees.archive.handler(({ context, input }) =>
      employeeWrite.archiveEmployee(context.db, context.access, input),
    ),
    linkMember: inOrganization.employees.linkMember.handler(({ context, input }) =>
      employeeWrite.linkMember(context.db, context.access, input),
    ),
  },
  payroll: {
    rules: inOrganization.payroll.rules.handler(({ context }) =>
      payrollSetup.payrollRulesView(context.db, context.access),
    ),
    addRule: inOrganization.payroll.addRule.handler(({ context, input }) =>
      payrollSetup.addPayrollRule(context.db, context.access, input),
    ),
    verifyRule: inOrganization.payroll.verifyRule.handler(({ context, input }) =>
      payrollSetup.verifyPayrollRule(context.db, context.access, input),
    ),
    addComponent: inOrganization.payroll.addComponent.handler(({ context, input }) =>
      payrollSetup.addPayComponent(context.db, context.access, input),
    ),
    updateComponent: inOrganization.payroll.updateComponent.handler(({ context, input }) =>
      payrollSetup.updatePayComponent(context.db, context.access, input),
    ),
  },
  payrollRuns: {
    list: inOrganization.payrollRuns.list.handler(({ context, input }) =>
      payrollView.listRuns(context.db, context.access, input),
    ),
    get: inOrganization.payrollRuns.get.handler(({ context, input }) =>
      payrollView.runView(context.db, context.access, input.runId),
    ),
    prepare: inOrganization.payrollRuns.prepare.handler(({ context, input }) =>
      payrollPrepare.prepareRun(context.db, context.access, input),
    ),
    recalculate: inOrganization.payrollRuns.recalculate.handler(({ context, input }) =>
      payrollPrepare.recalculateRun(context.db, context.access, input),
    ),
    addLine: inOrganization.payrollRuns.addLine.handler(({ context, input }) =>
      payrollPrepare.addLine(context.db, context.access, input),
    ),
    removeLine: inOrganization.payrollRuns.removeLine.handler(({ context, input }) =>
      payrollPrepare.removeLine(context.db, context.access, input),
    ),
    discard: inOrganization.payrollRuns.discard.handler(({ context, input }) =>
      payrollPrepare.discardRun(context.db, context.access, input),
    ),
    setDays: inOrganization.payrollRuns.setDays.handler(({ context, input }) =>
      payrollPrepare.setDays(context.db, context.access, input),
    ),
    submit: inOrganization.payrollRuns.submit.handler(({ context, input }) =>
      payrollApprove.submitRun(
        context.db,
        context.access,
        input,
        (tx, runId, approverMemberId, idempotencyKey) =>
          approvals.requestApproval(
            tx,
            context.access,
            { kind: 'payroll_run', run: { runId }, approverMemberId, idempotencyKey },
            null,
          ),
      ),
    ),
    markPaid: inOrganization.payrollRuns.markPaid.handler(({ context, input }) =>
      payrollPay.markPaid(
        { db: context.db, email: context.messages.email, queue: context.payments.queue },
        context.access,
        input,
      ),
    ),
    bankSchedule: inOrganization.payrollRuns.bankSchedule.handler(({ context, input }) =>
      payrollFiles.bankSchedule(context.db, context.access, input),
    ),
    remittanceSchedules: inOrganization.payrollRuns.remittanceSchedules.handler(
      ({ context, input }) => payrollFiles.remittanceSchedules(context.db, context.access, input),
    ),
    payslip: inOrganization.payrollRuns.payslip.handler(({ context, input }) =>
      payrollFiles.payslip(context.db, context.access, input),
    ),
    payslipPdf: inOrganization.payrollRuns.payslipPdf.handler(({ context, input }) =>
      payrollFiles.payslipPdf(context.db, context.access, input),
    ),
    printPayslips: inOrganization.payrollRuns.printPayslips.handler(({ context, input }) =>
      payrollFiles.printPayslips(context.db, context.access, input),
    ),
    serviceCharge: inOrganization.payrollRuns.serviceCharge.handler(({ context }) =>
      payrollServiceCharge.serviceChargeSettingsView(context.db, context.access),
    ),
    setRetained: inOrganization.payrollRuns.setRetained.handler(({ context, input }) =>
      payrollServiceCharge.setRetained(context.db, context.access, input),
    ),
  },
  tax: {
    month: inOrganization.tax.month.handler(({ context, input }) =>
      taxMonth.getTaxMonth(context.db, context.access, input),
    ),
    lines: inOrganization.tax.lines.handler(({ context, input }) =>
      taxMonth.getTaxLines(context.db, context.access, input),
    ),
    file: inOrganization.tax.file.handler(({ context, input }) =>
      taxFile.fileReturn(context.db, context.access, input),
    ),
    unfile: inOrganization.tax.unfile.handler(({ context, input }) =>
      taxFile.unfileReturn(context.db, context.access, input),
    ),
    pay: inOrganization.tax.pay.handler(({ context, input }) =>
      taxPay.recordPayment(
        { db: context.db, privateStorage: context.privateStorage },
        context.access,
        input,
      ),
    ),
    reverse: inOrganization.tax.reverse.handler(({ context, input }) =>
      taxPay.reversePayment(context.db, context.access, input),
    ),
    verifyDue: inOrganization.tax.verifyDue.handler(({ context, input }) =>
      taxRules.verifyDueRule(context.db, context.access, input),
    ),
    verifyWht: inOrganization.tax.verifyWht.handler(({ context, input }) =>
      taxRules.verifyWhtRule(context.db, context.access, input),
    ),
    receipt: inOrganization.tax.receipt.handler(({ context, input }) => {
      context.resHeaders?.set('cache-control', 'no-store')
      return taxPay.receiptLink(
        { db: context.db, privateStorage: context.privateStorage },
        context.access,
        input.paymentId,
      )
    }),
  },
  bills: {
    list: inOrganization.bills.list.handler(({ context, input }) =>
      listBills(context.db, context.access, input),
    ),
    get: inOrganization.bills.get.handler(({ context, input }) =>
      getBill(context.db, context.access, input.billId),
    ),
    options: inOrganization.bills.options.handler(({ context, input }) =>
      billOptions(context.db, context.access, input.propertyId),
    ),
    approvers: inOrganization.bills.approvers.handler(async ({ context, input }) => {
      payBills.requireEnter(context.access)
      await loadBookingHotel(context.db, context.access, input.propertyId)
      return approvals.billApproverList(context.db, context.access, input.propertyId, input.total)
    }),
    create: inOrganization.bills.create.handler(({ context, input }) =>
      payBills.createBill(context.db, context.access, input),
    ),
    update: inOrganization.bills.update.handler(({ context, input }) =>
      payBills.updateBill(context.db, context.access, input),
    ),
    numberTaken: inOrganization.bills.numberTaken.handler(({ context, input }) =>
      payBills.checkBillNumber(context.db, context.access, input),
    ),
    // Stage 5 brick 10: bills against a goods received note.
    receipts: inOrganization.bills.receipts.handler(({ context, input }) =>
      receiptBills.unbilledReceipts(context.db, context.access, input.propertyId),
    ),
    createFromReceipt: inOrganization.bills.createFromReceipt.handler(({ context, input }) =>
      receiptBills.createReceiptBill(context.db, context.access, input),
    ),
    updateFromReceipt: inOrganization.bills.updateFromReceipt.handler(({ context, input }) =>
      receiptBills.updateReceiptBill(context.db, context.access, input),
    ),
    discard: inOrganization.bills.discard.handler(({ context, input }) =>
      payBills.discardBill(context.db, context.access, input.billId),
    ),
    approve: inOrganization.bills.approve.handler(({ context, input }) =>
      payBills.approveBill(context.db, context.access, input),
    ),
    submit: inOrganization.bills.submit.handler(({ context, input }) =>
      payBills.submitBill(
        context.db,
        context.access,
        input,
        (tx, billId, approverMemberId, idempotencyKey) =>
          approvals.requestApproval(
            tx,
            context.access,
            { kind: 'bill', bill: { billId }, approverMemberId, idempotencyKey },
            null,
          ),
      ),
    ),
    void: inOrganization.bills.void.handler(({ context, input }) =>
      payBills.voidBill(context.db, context.access, input),
    ),
    whtPreview: inOrganization.bills.whtPreview.handler(({ context, input }) =>
      payments.whtPreview(context.db, context.access, input),
    ),
    pay: inOrganization.bills.pay.handler(({ context, input }) =>
      payments.recordPayment(context.db, context.access, input),
    ),
    reversePayment: inOrganization.bills.reversePayment.handler(({ context, input }) =>
      payments.reversePayment(context.db, context.access, input),
    ),
  },
  finance: {
    overview: inOrganization.finance.overview.handler(({ context, input }) =>
      financeOverview(context.db, context.access, input),
    ),
  },
  analytics: {
    overview: inOrganization.analytics.overview.handler(({ context, input }) =>
      analyticsOverview(context.db, context.access, input),
    ),
    onTheBooks: inOrganization.analytics.onTheBooks.handler(({ context, input }) =>
      analyticsOnTheBooks(context.db, context.access, input),
    ),
  },
  askVento: {
    ask: inOrganization.askVento.ask.handler(({ context, input }) =>
      askVento(
        { db: context.db, model: context.askVento, support: context.askVentoSupport },
        context.access,
        input,
      ),
    ),
    conversation: inOrganization.askVento.conversation.handler(({ context, input }) =>
      conversation(context.db, context.access, input),
    ),
    recent: inOrganization.askVento.recent.handler(({ context, input }) =>
      recentQuestions(context.db, context.access, input),
    ),
  },
  pettyCash: {
    get: inOrganization.pettyCash.get.handler(({ context, input }) =>
      pettyCash.getPettyCash(context.db, context.access, input.propertyId),
    ),
    entries: inOrganization.pettyCash.entries.handler(({ context, input }) =>
      pettyCash.listEntries(context.db, context.access, input),
    ),
    setUp: inOrganization.pettyCash.setUp.handler(({ context, input }) =>
      pettyCash.setUpPettyCash(context.db, context.access, input),
    ),
    expense: inOrganization.pettyCash.expense.handler(({ context, input }) =>
      pettyCash.recordExpense(
        { db: context.db, privateStorage: context.privateStorage },
        context.access,
        input,
      ),
    ),
    topUp: inOrganization.pettyCash.topUp.handler(({ context, input }) =>
      pettyCash.topUp(context.db, context.access, input),
    ),
    count: inOrganization.pettyCash.count.handler(({ context, input }) =>
      pettyCash.countCash(context.db, context.access, input),
    ),
    receipt: inOrganization.pettyCash.receipt.handler(({ context, input }) => {
      context.resHeaders?.set('cache-control', 'no-store')
      return pettyCash.receiptLink(
        { db: context.db, privateStorage: context.privateStorage },
        context.access,
        input.entryId,
      )
    }),
  },
  cityLedger: {
    suggestAccounts: inOrganization.cityLedger.suggestAccounts.handler(({ context, input }) =>
      receipts.suggestAccounts(context.db, context.access, input),
    ),
    lines: inOrganization.cityLedger.lines.handler(({ context, input }) =>
      receipts.receivableLines(context.db, context.access, input),
    ),
    preview: inOrganization.cityLedger.preview.handler(({ context, input }) =>
      receipts.previewReceipt(context.db, context.access, input),
    ),
    receive: inOrganization.cityLedger.receive.handler(({ context, input }) =>
      receipts.receive(context.db, context.access, input),
    ),
    undoReceipt: inOrganization.cityLedger.undoReceipt.handler(({ context, input }) =>
      receipts.undoReceipt(context.db, context.access, input),
    ),
    reverseReceipt: inOrganization.cityLedger.reverseReceipt.handler(({ context, input }) =>
      receipts.reverseReceipt(context.db, context.access, input),
    ),
    settleFolio: inOrganization.cityLedger.settleFolio.handler(({ context, input }) =>
      settleFolio(context.db, context.access, input),
    ),
    allocation: inOrganization.cityLedger.allocation.handler(({ context, input }) =>
      allocations.allocationPanel(context.db, context.access, input),
    ),
    allocate: inOrganization.cityLedger.allocate.handler(({ context, input }) =>
      allocations.allocate(context.db, context.access, input),
    ),
    addCertificate: inOrganization.cityLedger.addCertificate.handler(({ context, input }) =>
      allocations.addCertificate(context.db, context.access, input),
    ),
    creditNotePreview: inOrganization.cityLedger.creditNotePreview.handler(({ context, input }) =>
      creditNotes.previewCreditNote(context.db, context.access, input),
    ),
    creditNoteApprovers: inOrganization.cityLedger.creditNoteApprovers.handler(
      ({ context, input }) =>
        creditNotes.creditNoteApprovers(context.db, context.access, input, (propertyId, value) =>
          approvals.creditNoteApproverList(context.db, context.access, propertyId, value),
        ),
    ),
    draftCreditNote: inOrganization.cityLedger.draftCreditNote.handler(({ context, input }) =>
      creditNotes.draftCreditNote(
        context.db,
        context.access,
        input,
        (tx, creditNoteId, approverMemberId, idempotencyKey) =>
          approvals.requestApproval(
            tx,
            context.access,
            { kind: 'credit_note', creditNote: { creditNoteId }, approverMemberId, idempotencyKey },
            null,
          ),
      ),
    ),
    withdrawCreditNote: inOrganization.cityLedger.withdrawCreditNote.handler(({ context, input }) =>
      creditNotes.withdrawCreditNote(context.db, context.access, input),
    ),
    // Stage 5 brick 4: statements and reminders. Send now emails through the raw provider (the
    // PDF can't ride the email queue), by the send job when jobs run.
    messages: inOrganization.cityLedger.messages.handler(({ context, input }) =>
      reminders.listMessages(context.db, context.access, input),
    ),
    setAccountReminders: inOrganization.cityLedger.setAccountReminders.handler(
      ({ context, input }) => reminders.setAccountReminders(context.db, context.access, input),
    ),
    setCompanyReminders: inOrganization.cityLedger.setCompanyReminders.handler(
      ({ context, input }) => reminders.setCompanyReminders(context.db, context.access, input),
    ),
    sendStatement: inOrganization.cityLedger.sendStatement.handler(({ context, input }) =>
      reminders.sendStatementNow(
        { db: context.db, email: context.messages.email, queue: context.payments.queue },
        context.access,
        input,
      ),
    ),
  },
  ruleSets: {
    current: inOrganization.ruleSets.current.handler(async ({ context, input }) => {
      requireReservationRead(context.access)
      const hotel = await loadBookingHotel(context.db, context.access, input.propertyId)
      return ruleSetFor(
        context.db,
        {
          organizationId: context.access.organizationId,
          propertyId: hotel.id,
          stateCode: hotel.stateCode,
        },
        hotel.businessDate,
      )
    }),
  },
  fxRates: {
    summary: inOrganization.fxRates.summary.handler(({ context }) =>
      fx.fxSummary(context.db, context.access),
    ),
    list: inOrganization.fxRates.list.handler(({ context, input }) =>
      fx.listFxRates(context.db, context.access, input),
    ),
    enter: inOrganization.fxRates.enter.handler(({ context, input }) =>
      fx.enterFxRates(context.db, context.access, input),
    ),
    forHotel: inOrganization.fxRates.forHotel.handler(({ context, input }) =>
      fx.fxRateForHotel(context.db, context.access, input),
    ),
    enterMarket: inOrganization.fxRates.enterMarket.handler(({ context, input }) =>
      fx.enterMarketRate(context.db, context.access, input),
    ),
  },
  folios: {
    get: inOrganization.folios.get.handler(({ context, input }) =>
      getFolio(context.db, context.access, input),
    ),
    watch: inOrganization.folios.watch.handler(({ context, input }) =>
      watchFolio(context.db, context.access, input),
    ),
    addB: inOrganization.folios.addB.handler(async ({ context, input }) => {
      await posting.addFolioB(context.db, context.access, input)
      return folioSummaryOf(context.db, context.access, input.stayId, 'B')
    }),
    setPayer: inOrganization.folios.setPayer.handler(async ({ context, input }) => {
      await posting.setPayer(context.db, context.access, input)
      return folioSummaryById(context.db, context.access, input.folioId)
    }),
    setRoomCharges: inOrganization.folios.setRoomCharges.handler(async ({ context, input }) => {
      await posting.setRoomCharges(context.db, context.access, input)
      const { stay } = await getFolio(context.db, context.access, { stayId: input.stayId })
      return stay
    }),
    setRouting: inOrganization.folios.setRouting.handler(async ({ context, input }) => {
      await posting.setRouting(context.db, context.access, input)
      const { stay } = await getFolio(context.db, context.access, { stayId: input.stayId })
      return stay
    }),
    print: inOrganization.folios.print.handler(({ context, input }) =>
      printFolio(context.db, context.access, input),
    ),
  },
  postings: {
    quote: inOrganization.postings.quote.handler(({ context, input }) =>
      posting.quoteCharge(context.db, context.access, input),
    ),
    charge: inOrganization.postings.charge.handler(({ context, input }) =>
      posting.postCharge(context.db, context.access, input),
    ),
    undo: inOrganization.postings.undo.handler(({ context, input }) =>
      posting.undoPosting(context.db, context.access, input),
    ),
    void: inOrganization.postings.void.handler(({ context, input }) =>
      posting.voidPosting(context.db, context.access, input),
    ),
    move: inOrganization.postings.move.handler(({ context, input }) =>
      posting.movePostings(context.db, context.access, input),
    ),
  },
  payments: {
    options: inOrganization.payments.options.handler(({ context, input }) =>
      paymentOptions(context.db, context.access, input),
    ),
    take: inOrganization.payments.take.handler(({ context, input }) =>
      takePayment(context.db, context.access, input),
    ),
    void: inOrganization.payments.void.handler(({ context, input }) =>
      posting.voidPayment(context.db, context.access, input),
    ),
    confirmTransfer: inOrganization.payments.confirmTransfer.handler(({ context, input }) =>
      confirmTransfer(context.db, context.access, input),
    ),
    refund: inOrganization.payments.refund.handler(({ context, input }) =>
      refund(context.db, context.access, input),
    ),
    receipt: inOrganization.payments.receipt.handler(({ context, input }) =>
      paymentReceipt(context.db, context.access, input),
    ),
  },
  paystack: {
    connection: {
      get: inOrganization.paystack.connection.get.handler(({ context, input }) =>
        paystackCard(pay(context), context.access, input),
      ),
      connect: inOrganization.paystack.connection.connect.handler(({ context, input }) =>
        paystack.connectPaystack(pay(context), context.access, input),
      ),
      changeKey: inOrganization.paystack.connection.changeKey.handler(({ context, input }) =>
        paystack.changeKey(pay(context), context.access, input),
      ),
      update: inOrganization.paystack.connection.update.handler(({ context, input }) =>
        paystack.updateConnection(pay(context), context.access, input),
      ),
      rotateWebhook: inOrganization.paystack.connection.rotateWebhook.handler(
        ({ context, input }) => paystack.rotateWebhook(pay(context), context.access, input),
      ),
      addFeeRate: inOrganization.paystack.connection.addFeeRate.handler(({ context, input }) =>
        paystack.addFeeRate(pay(context), context.access, input),
      ),
      disconnect: inOrganization.paystack.connection.disconnect.handler(({ context, input }) =>
        paystack.disconnectPaystack(pay(context), context.access, input),
      ),
    },
  },
  paymentRequests: {
    create: inOrganization.paymentRequests.create.handler(({ context, input }) =>
      createPaymentRequest(pay(context), context.access, input),
    ),
    get: inOrganization.paymentRequests.get.handler(({ context, input }) =>
      getPaymentRequest(context.db, context.access, input),
    ),
    stop: inOrganization.paymentRequests.stop.handler(({ context, input }) =>
      stopRequest(pay(context), context.access, input),
    ),
    check: inOrganization.paymentRequests.check.handler(({ context, input }) =>
      checkNow(pay(context), context.access, input),
    ),
    demo: inOrganization.paymentRequests.demo.handler(({ context, input }) =>
      demoOutcome(pay(context), context.access, input),
    ),
  },
  deposits: {
    list: inOrganization.deposits.list.handler(({ context, input }) =>
      listDeposits(context.db, context.access, input),
    ),
    forfeit: inOrganization.deposits.forfeit.handler(({ context, input }) =>
      forfeitDeposit(context.db, context.access, input),
    ),
  },
  matching: {
    summary: inOrganization.matching.summary.handler(({ context, input }) =>
      matchingSummary(context.db, context.access, input),
    ),
    lines: {
      list: inOrganization.matching.lines.list.handler(({ context, input }) =>
        listLines(context.db, context.access, input),
      ),
    },
    payments: {
      list: inOrganization.matching.payments.list.handler(({ context, input }) =>
        listPayments(context.db, context.access, input),
      ),
    },
    candidates: inOrganization.matching.candidates.handler(({ context, input }) =>
      candidates(context.db, context.access, input),
    ),
    settlements: inOrganization.matching.settlements.handler(({ context, input }) =>
      settlementOptions(context.db, context.access, input),
    ),
    matched: {
      list: inOrganization.matching.matched.list.handler(({ context, input }) =>
        listMatched(context.db, context.access, input),
      ),
    },
    setAside: {
      list: inOrganization.matching.setAside.list.handler(({ context, input }) =>
        listSetAside(context.db, context.access, input),
      ),
    },
    imports: {
      list: inOrganization.matching.imports.list.handler(({ context, input }) =>
        listImports(context.db, context.access, input),
      ),
    },
    match: inOrganization.matching.match.handler(({ context, input }) =>
      matchPayment(context.db, context.access, input),
    ),
    undo: inOrganization.matching.undo.handler(({ context, input }) =>
      undoMatch(context.db, context.access, input),
    ),
    unmatch: inOrganization.matching.unmatch.handler(({ context, input }) =>
      unmatch(context.db, context.access, input),
    ),
    setAsideLine: inOrganization.matching.setAsideLine.handler(({ context, input }) =>
      setAsideLine(context.db, context.access, input),
    ),
    bringBack: inOrganization.matching.bringBack.handler(({ context, input }) =>
      bringBack(context.db, context.access, input),
    ),
    aged: inOrganization.matching.aged.handler(({ context, input }) =>
      agedUnmatched(context.db, context.access, input),
    ),
  },
  imports: {
    statement: {
      sources: inOrganization.imports.statement.sources.handler(({ context, input }) =>
        importSources(context.db, context.access, input),
      ),
      create: inOrganization.imports.statement.create.handler(({ context, input }) =>
        createImport(context.db, context.access, context.privateStorage, input),
      ),
      mapping: inOrganization.imports.statement.mapping.handler(({ context, input }) =>
        saveMapping(context.db, context.access, input),
      ),
    },
    get: inOrganization.imports.get.handler(({ context, input }) =>
      getImport(context.db, context.access, input),
    ),
    errors: inOrganization.imports.errors.handler(({ context, input }) =>
      importErrors(context.db, context.access, input),
    ),
    apply: inOrganization.imports.apply.handler(({ context, input }) =>
      // Brick 11b: Paystack's latest settlements first (at most 3 seconds), so the matcher can set
      // them aside.
      syncBeforeImport(pay(context), context.access.organizationId).then(() =>
        applyImport(context.db, context.access, input),
      ),
    ),
    undo: inOrganization.imports.undo.handler(({ context, input }) =>
      undoImport(context.db, context.access, input),
    ),
  },
  dataImport: {
    create: inOrganization.dataImport.create.handler(({ context, input }) =>
      createDataImport(context.db, context.access, context.privateStorage, input),
    ),
    get: inOrganization.dataImport.get.handler(({ context, input }) =>
      getDataImport(context.db, context.access, input),
    ),
    list: inOrganization.dataImport.list.handler(({ context, input }) =>
      listDataImports(context.db, context.access, input),
    ),
    apply: inOrganization.dataImport.apply.handler(({ context, input }) =>
      applyDataImport(context.db, context.access, input),
    ),
    undoPlan: inOrganization.dataImport.undoPlan.handler(({ context, input }) =>
      dataUndoPlan(context.db, context.access, input),
    ),
    undo: inOrganization.dataImport.undo.handler(({ context, input }) =>
      undoDataImport(context.db, context.access, input),
    ),
    problems: inOrganization.dataImport.problems.handler(({ context, input }) =>
      dataImportProblems(context.db, context.access, input),
    ),
    template: inOrganization.dataImport.template.handler(({ context, input }) =>
      dataImportTemplate(context.db, context.access, input),
    ),
  },
  matchingSettings: {
    get: inOrganization.matchingSettings.get.handler(({ context, input }) =>
      getMatchingSettings(context.db, context.access, input),
    ),
    update: inOrganization.matchingSettings.update.handler(({ context, input }) =>
      updateMatchingSettings(context.db, context.access, input),
    ),
  },
  checkOut: {
    prepare: inOrganization.checkOut.prepare.handler(({ context, input }) =>
      prepareCheckOut(context.db, context.access, input),
    ),
    checkOut: inOrganization.checkOut.checkOut.handler(({ context, input }) =>
      checkOut(context.db, context.access, input),
    ),
    reverse: inOrganization.checkOut.reverse.handler(({ context, input }) =>
      reverseCheckOut(context.db, context.access, input),
    ),
  },
})
export type Router = typeof router
