// The API contract: one object per module. The API implements it and the web app calls it through
// the typed oRPC client, so request and response types are defined once, here (non-negotiable 7).
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { analyticsContract } from './analytics.ts'
import { approvalsContract } from './approvals.ts'
import { askVentoContract } from './ask-vento.ts'
import { assistantContract } from './assistant.ts'
import { bankContract } from './bank.ts'
import { bookingSiteContract } from './booking-site.ts'
import { cashContract } from './cash.ts'
import { changesContract } from './changes.ts'
import { channelsContract } from './channels.ts'
import { corporateContract } from './corporate.ts'
import { dataImportContract } from './data-import.ts'
import { devicesContract } from './devices.ts'
import { employeesContract } from './employees.ts'
import { exceptionsContract } from './exceptions.ts'
import { financeContract } from './finance.ts'
import { financeOverviewContract } from './finance-overview.ts'
import { enterMarketRateSchema, foliosContract } from './folios.ts'
import { frontDeskContract } from './front-desk.ts'
import { governanceContract } from './governance.ts'
import { groupsContract } from './groups.ts'
import { guestMessagesContract } from './guest-messages.ts'
import { guestProfilesContract } from './guest-profiles.ts'
import { homeContract } from './home.ts'
import { housekeepingContract } from './housekeeping.ts'
import { inboxContract } from './inbox.ts'
import { kitchenContract } from './kitchen.ts'
import { leaveContract } from './leave.ts'
import { ledgerContract } from './ledger.ts'
import { lostItemsContract } from './lost-and-found.ts'
import { matchingContract } from './matching.ts'
import { minibarContract } from './minibar.ts'
import { nightAuditContract } from './night-audit.ts'
import { notificationsContract } from './notifications.ts'
import { ownerReportContract } from './owner-report.ts'
import { payablesContract } from './payables.ts'
import { payrollRunsContract } from './payroll-runs.ts'
import { paystackContract } from './paystack.ts'
import { posContract } from './pos.ts'
import { powerLogContract } from './power-log.ts'
import { purchaseOrdersContract } from './purchase-orders.ts'
import { ratesContract } from './rates.ts'
import { reportsContract } from './reports.ts'
import { requisitionsContract } from './requisitions.ts'
import { reservationsContract } from './reservations.ts'
import { roomChecksContract } from './room-checks.ts'
import { roomsContract } from './rooms.ts'
import { rostersContract } from './rosters.ts'
import { storesContract } from './stores.ts'
import { systemContract } from './system.ts'
import { tapeChartContract } from './tape-chart.ts'
import { taxReturnsContract } from './tax-returns.ts'
import { teamContract } from './team.ts'
import { tenancyContract } from './tenancy.ts'
import { bookingTransfersContract } from './transfer-holds.ts'
import { travelAgentsContract } from './travel-agents.ts'
import { workOrdersContract } from './work-orders.ts'

const foliosMarket = oc
  .input(enterMarketRateSchema)
  .output(z.object({ currency: z.string(), rateDate: z.string(), rate: z.string() }))

export const contract = {
  system: systemContract,
  ...tenancyContract,
  ...governanceContract,
  members: { ...tenancyContract.members, ...teamContract.members },
  invitations: teamContract.invitations,
  ...devicesContract,
  ...roomsContract,
  rooms: { ...roomsContract.rooms, ...tapeChartContract.rooms },
  ...financeContract,
  ...ratesContract,
  ...reservationsContract,
  reservations: { ...reservationsContract.reservations, ...changesContract.reservations },
  guests: { ...reservationsContract.guests, ...guestProfilesContract.guests },
  penalties: changesContract.penalties,
  ...approvalsContract,
  ...notificationsContract,
  tapeChart: tapeChartContract.tapeChart,
  stays: tapeChartContract.stays,
  ...cashContract,
  ...frontDeskContract,
  ...foliosContract,
  ...matchingContract,
  corporate: corporateContract.corporate,
  cityLedger: corporateContract.cityLedger,
  ...bookingTransfersContract,
  ...travelAgentsContract,
  documents: { ...frontDeskContract.documents, ...corporateContract.documents },
  ...paystackContract,
  ...nightAuditContract,
  ...groupsContract,
  ...guestMessagesContract,
  ...inboxContract,
  ...channelsContract,
  ...reportsContract,
  ...ownerReportContract,
  ...exceptionsContract,
  ...homeContract,
  ...housekeepingContract,
  ...dataImportContract,
  ...workOrdersContract,
  ...roomChecksContract,
  ...minibarContract,
  ...kitchenContract,
  ...lostItemsContract,
  ...powerLogContract,
  ...posContract,
  ...bookingSiteContract,
  ...assistantContract,
  ...ledgerContract,
  ...payablesContract,
  ...financeOverviewContract,
  ...bankContract,
  ...taxReturnsContract,
  ...storesContract,
  ...purchaseOrdersContract,
  ...requisitionsContract,
  ...employeesContract,
  ...payrollRunsContract,
  ...rostersContract,
  ...leaveContract,
  ...analyticsContract,
  ...askVentoContract,
  fxRates: { ...financeContract.fxRates, enterMarket: foliosMarket },
}
export type Contract = typeof contract

export * from './analytics.ts'
export * from './approvals.ts'
export * from './bank.ts'
export * from './booking-site.ts'
export * from './cash.ts'
export * from './changes.ts'
export * from './corporate.ts'
export * from './devices.ts'
export * from './employees.ts'
export * from './exceptions.ts'
export * from './finance.ts'
export * from './finance-overview.ts'
export * from './folios.ts'
export * from './front-desk.ts'
export * from './governance.ts'
export * from './groups.ts'
export * from './home.ts'
export * from './home-work.ts'
export * from './housekeeping.ts'
export * from './leave.ts'
export * from './ledger.ts'
export * from './lost-and-found.ts'
export * from './matching.ts'
export * from './minibar.ts'
export * from './night-audit.ts'
export * from './notifications.ts'
export * from './owner-report.ts'
export * from './payables.ts'
export * from './payroll-runs.ts'
export * from './paystack.ts'
export * from './power-log.ts'
export * from './purchase-orders.ts'
export * from './rates.ts'
export * from './reports.ts'
export * from './requisitions.ts'
export * from './reservations.ts'
export * from './room-checks.ts'
export * from './rooms.ts'
export * from './rosters.ts'
export * from './stores.ts'
export * from './system.ts'
export * from './tape-chart.ts'
export * from './tax-returns.ts'
export * from './team.ts'
export * from './tenancy.ts'
export * from './travel-agents.ts'
export * from './work-orders.ts'
