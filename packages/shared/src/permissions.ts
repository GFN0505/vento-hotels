// The permissions matrix from docs/DOMAIN.md, as data. These are the seed defaults; an organization
// can override any role × permission (allowed and limit) through `permissions.set`.
// Keep this file and the DOMAIN.md table in step.
import { z } from 'zod'
import type { MemberRole } from './roles.ts'

// What a limit measures. `percent` is a discount or override %, `amount_ngn` a naira amount.
export type LimitKind = 'percent' | 'amount_ngn'

type PermissionDefinition = {
  label: string
  limit?: LimitKind
}

export const PERMISSIONS = {
  // Setup (Stage 0)
  'setup.manage': { label: 'Manage companies, properties, people and their access' },
  // Rooms have their own row so a GM can set them up without managing people (spec, decision 1).
  'rooms.setup': { label: 'Set up room types and rooms' },
  // GMs change their hotels' times without managing people or companies (hotels spec, question 1).
  'property.operating_times': { label: "Edit a hotel's check-in and check-out times" },
  // Finance sets these up without managing people (taxes and payments spec, decision 5).
  'finance.setup': {
    label: 'Set up taxes, payment methods, bank accounts, POS terminals and Paystack',
  },
  'permissions.manage': { label: 'Change permissions or limits' },
  'audit.view': { label: 'View the audit log' },
  // Brick 17: bring records from another system or spreadsheets; each kind also needs its own
  // permission (rooms.setup, reservation.manage, corporate.manage, corporate.credit). Personal sign-in.
  'data.import': { label: 'Import data from another system or spreadsheets' },
  // Front office
  'reservation.manage': { label: 'Create, modify or cancel a reservation; mark a no-show' },
  // Works in a PIN session, and offline for arrivals already in a room (front desk spec).
  'stay.check_in': { label: 'Check in a guest' },
  'stay.check_in_reverse': { label: 'Reverse a check-in (same business date)' },
  // Brick 13b: check in, walk in or extend with an amount not covered, with a reason; works in a
  // PIN session, needs a connection; nobody approves their own (kind pay_later).
  'stay.pay_later': { label: 'Pay later: check in or extend with an amount not covered' },
  // Needs a connection and a reason; logged (spec question 4).
  // Privacy gaps (Stage 6): changing a known guest's phone or email, on the profile or while
  // booking. Without it a booking keeps the phone and email on file (a typed one is ignored).
  'guest.edit': { label: "Change a guest's phone or email" },
  'guest.id_view': { label: "See a guest's full ID or passport number, or their ID photo" },
  'guest.id_skip': { label: 'Check in without the required ID photo' },
  // Fix brief D53 (decision 0048): a passport that expired before arrival blocks check-in unless a
  // manager accepts it with a reason; audited.
  'guest.expired_passport': { label: 'Check in a guest whose passport expired before arrival' },
  // Brick 15: the guest register on screen, and its print or download (a reason every time,
  // recorded; ID numbers stay masked). Works in a PIN session; exporting needs a connection.
  'guest_register.export': { label: 'View and export the guest register' },
  'stay.rate_override': { label: 'Rate override / discount on a stay', limit: 'percent' },
  'penalty.waive': { label: 'Waive cancellation / no-show penalty' },
  'room.move': { label: 'Assign or move a room (from the business date on)' },
  // Works in a PIN session and offline (tape chart spec).
  'room.status': { label: 'Mark a room clean or dirty' },
  // Not the front desk: the people selling rooms shouldn't also take them off sale (Open question 1).
  'room.out_of_order': { label: 'Put a room out of order' },
  // Brick 10: post desk charges, move postings between a stay's folios, add Folio B, print a folio.
  'folio.post': { label: "Post a charge or move postings between a stay's folios" },
  // With your own open cashier shift at the hotel; works in a PIN session and offline.
  'payment.take': { label: 'Take a payment or deposit' },
  // Never a transfer you took yourself (spec question 1).
  'payment.confirm_transfer': { label: 'Confirm a transfer was received' },
  // Matching queue (brick 11): import statements, match, unmatch and set aside lines. Never a
  // payment you took; importing needs a personal sign-in.
  'payment.match': { label: 'Import statements and match payments' },
  'stay.check_out': { label: 'Check out a guest' },
  'stay.check_out_reverse': { label: 'Reverse a check-out (same business date)' },
  // Needs a personal sign-in, never a PIN session.
  'deposit.forfeit': { label: 'Forfeit a deposit' },
  'folio.void_own_same_day': { label: 'Void own folio posting, same business date' },
  'folio.void_same_day': { label: 'Void any folio posting, same business date' },
  'folio.correct_after_audit': { label: 'Correct folio posting after night audit' },
  refund: { label: 'Refund', limit: 'amount_ngn' },
  'room_night.comp': { label: 'Comp room night' },
  'city_ledger.settle': { label: 'Settle to city ledger (within credit limit)' },
  'credit_limit.exceed': { label: "Exceed a corporate account's credit limit" },
  // Brick 12: corporate accounts and their negotiated rates (sales, revenue, GMs, finance).
  'corporate.manage': { label: 'Manage corporate accounts and their rates' },
  // Whole-group access and a personal sign-in; a reason every time.
  'corporate.credit': { label: "Set a corporate account's credit limit and terms" },
  // From an imported bank line only; access to every hotel of the company; personal sign-in.
  'city_ledger.receive': { label: 'Receive a payment to the city ledger' },
  // Stage 5 brick 3: draft a credit note against a stay invoice, with a reason; approved from the
  // inbox by finance or the owner who didn't draft it (kind credit_note). Personal sign-in.
  'city_ledger.credit_note': { label: 'Draft a credit note' },
  // Stage 5 brick 4: the Send reminders switches (company and account) and Send now. Behind the
  // finance switch; personal sign-in.
  'city_ledger.remind': { label: 'Send statements and reminders' },
  'cashier_shift.operate': { label: 'Open, count and close own cashier shift' },
  // Measured on the shift's total difference in naira (cashier shifts spec).
  'cashier_shift.variance': {
    label: 'Close a cashier shift with a difference',
    limit: 'amount_ngn',
  },
  // Brick 13: an absent cashier's shift, counted blind and closed by someone else with a reason;
  // their own variance limit applies; always an exception on the owner's report. GM and finance
  // only (owner, 30 Nov 2026); owner and group admin keep it as every permission.
  'cashier_shift.close_other': { label: "Close another person's cashier shift" },
  'rates.edit': { label: 'Edit rates and restrictions' },
  'night_audit.run': { label: 'Run night audit' },
  // Housekeeping (Stage 2 brick 2, plan ⚑ 10): give attendants their rooms for the shift on the
  // board, and set room credits per room type in Housekeeping settings. Needs a connection.
  'housekeeping.assign': { label: 'Assign rooms to attendants and set room credits' },
  // Stage 2 brick 3, plan ⚑ 10: Start, Done and Do not disturb on your own rooms from My rooms.
  // Works in a PIN session and offline.
  'housekeeping.clean': { label: 'Work my rooms: start, done, do not disturb' },
  // Stage 2 brick 4, plan ⚑ 10: pass a cleaned room (inspected) or send it back with notes. Works
  // in a PIN session and offline; nobody inspects a room they cleaned.
  'housekeeping.inspect': { label: 'Inspect cleaned rooms: pass or send back' },
  // Stage 2 brick 7, plan ⚑ 10: report a fault from wherever you work (a PIN session and offline
  // too); work the maintenance board (assign, start, resolve, reopen, close). Putting the room out
  // of order from a work order also needs room.out_of_order.
  'work_order.report': { label: 'Report a fault' },
  'work_order.manage': { label: 'Work the maintenance board: assign, start, resolve, close' },
  // Stage 2 brick 8, plan ⚑ 10: walk a floor at the check times and mark each room (a PIN session
  // and offline too); resolve a discrepancy with a reason (never your own room check).
  'room_check.do': { label: 'Do room checks' },
  'room_discrepancy.resolve': { label: 'Resolve a room discrepancy' },
  // Stage 2 brick 10, plan ⚑ 10 and ⚑ 14: post what a guest used from the minibar to their folio
  // (a PIN session and offline too). No limit: every posting names its poster and the desk can void
  // it with a reason.
  'minibar.post': { label: "Post minibar items to a guest's folio" },
  // Stage 2 brick 11: log a found item with its photo (a PIN session and offline too), and see the
  // list; manage items (guest contacted, move, returned, dispose) with a personal sign-in. Nobody
  // disposes an item they logged.
  'lost_found.log': { label: 'Log found items' },
  'lost_found.manage': { label: 'Manage lost and found: contact, return, dispose' },
  // Stage 2 brick 12: log each business date's power and diesel readings and keep the hotel's
  // generators (online, or from the phone's outbox); see the log; set the diesel target per
  // occupied room.
  'power_log.manage': { label: 'Log power and diesel readings and keep the generators' },
  'power_log.view': { label: 'See the power and diesel log' },
  'power_log.target': { label: 'Set the diesel target per occupied room' },
  // Restaurant & bar
  // Stage 3 brick 1: outlets, tables, stations and the menu (prices, modifiers, Available).
  // Personal sign-in, except Available, which may be flipped in a PIN session on the tablet.
  'pos.setup': { label: 'Set up outlets, tables, stations and the menu' },
  // Stage 3 brick 2: open checks, add lines, covers and Send, in a PIN session and offline too.
  'pos.order': { label: 'Take orders: open checks, add items, send to the kitchen' },
  'pos.post_to_room': { label: 'Post POS bill to a room' },
  'pos.void_before_send': { label: 'POS void before ticket sent' },
  'pos.void_after_send': { label: 'POS void after ticket sent / comp item' },
  'pos.discount': { label: 'POS discount on a bill', limit: 'percent' },
  'pos.reopen_bill': { label: 'Reopen a closed POS bill' },
  // Guests & sales (Stage 4 brick 3): turn guest messages on, edit their texts and the review
  // link, connect WhatsApp. Personal sign-in. The message log and Send again come with reading
  // reservations at the hotel.
  'guest_messages.setup': { label: 'Set up guest messages' },
  // Stage 4 brick 6: read and answer the hotel's WhatsApp chats, take one over, hand it back or
  // assign it. Quick replies and Delete chat come with guest_messages.setup.
  'inbox.answer': { label: 'Answer guest chats' },
  // Stage 4 brick 8: turn the hotel's booking assistant on or off, write what guests should know,
  // set its daily limit and read its recent answers. Personal sign-in.
  'assistant.setup': { label: 'Set up booking assistant' },
  // Stage 4 brick 9: blacklist a guest and lift it (a reason each time), merge two duplicate
  // profiles, and turn on Block blacklisted guests at a hotel. Personal sign-in.
  'guest.blacklist_merge': { label: 'Blacklist and merge guests' },
  // Back office and owner
  // Stage 5 brick 1: each company's ledger. Reading it (chart, mapping, journals, months, trial
  // balance) needs access to every hotel of the company; all four need a personal sign-in.
  'ledger.view': { label: "View a company's ledger and trial balance" },
  'ledger.setup': { label: 'Set up the chart of accounts, mapping and opening balances' },
  // Every manual journal and reversal is approved by someone else (kind manual_journal).
  'journal.post': { label: 'Draft, submit and reverse manual journals' },
  // Reopening a locked month is the owner's alone, with a reason.
  'period.lock': { label: 'Lock a month' },
  // Stage 5 brick 2 (plan ⚑ 4): the P&L in Reports, for the hotels within access; the company
  // total only with access to every hotel of the company.
  'pnl.view': { label: 'View the P&L of your hotels' },
  // Stage 5 brick 6: suppliers (group-wide), each hotel's supplier bills and petty cash. All need a
  // personal sign-in. Approving a bill has a naira limit (plan ⚑ 10); nobody approves their own
  // above it. Paying records a payment made at the bank (plan ⚑ 12); it also sets up and tops up
  // petty cash.
  'supplier.manage': { label: 'Add and change suppliers' },
  'bill.enter': { label: 'Enter supplier bills' },
  'bill.approve': { label: 'Approve supplier bills', limit: 'amount_ngn' },
  'bill.pay': { label: 'Record bill payments and top up petty cash' },
  'petty_cash.spend': { label: 'Spend and count petty cash' },
  // Stage 5 brick 7: each company bank account's money out, bank charges and the monthly
  // reconciliation and its sign off. Personal sign-in; access to every hotel of the company.
  'bank.reconcile': { label: 'Reconcile bank accounts and post bank charges' },
  // Stage 5 brick 8: file each company's tax returns and record their payments. Personal sign-in;
  // access to every hotel of the company.
  'tax.remit': { label: 'File tax returns and record tax payments' },
  // Stage 5 brick 9: stores, the group's items, levels and opening stock (also the storekeeper);
  // counting a store blind (a PIN session on a shared device too); and approving a count whose
  // difference is above the hotel's count approval limit, never your own count.
  'stock.setup': { label: 'Set up stores, items, levels and opening stock' },
  'stock.count': { label: 'Count a store' },
  'stock.approve_count': {
    label: "Approve a stock count above the hotel's limit",
    limit: 'amount_ngn',
  },
  // Stage 5 brick 10: raising, submitting, sending, cancelling and closing purchase orders; approving
  // one above the raiser's own limit (never their own; plan ⚑ 10); receiving deliveries at the gate
  // (a PIN session on a shared device too).
  'purchase_order.raise': { label: 'Raise, send and close purchase orders' },
  'purchase_order.approve': { label: 'Approve purchase orders', limit: 'amount_ngn' },
  'stock.receive': { label: 'Receive deliveries into a store' },
  // Stage 5 brick 11: a department asks a store (raise), someone else approves (never the raiser; the
  // F&B manager for kitchen and bar only), and the storekeeper issues (never the raiser); stock sent
  // between stores and hotels of one company, and received.
  'requisition.raise': { label: 'Raise requisitions' },
  'requisition.approve': { label: 'Approve requisitions' },
  'stock.issue': { label: 'Issue stock on requisitions' },
  'stock.transfer': { label: 'Send and receive stock transfers' },
  'fx.enter': { label: 'Enter FX rates' },
  // Stage 5 brick 12: employees (members or not) with their pay, bank and statutory numbers; who
  // sees pay and bank details; and the group's pay components and statutory pay rules. All need a
  // personal sign-in.
  'employee.manage': { label: 'Add, change, import and mark employees as left' },
  'employee.pay_view': { label: "See employees' pay, bank and tax details" },
  'payroll.setup': { label: 'Set up pay components and statutory pay rules' },
  'payroll.approve': { label: 'Approve payroll run' },
  // Stage 5 brick 13: prepare a company's monthly run (never approved by its preparer, the owner
  // apart); export the bank and remittance schedules and mark it paid.
  'payroll.prepare': { label: 'Prepare payroll runs' },
  'payroll.pay': { label: 'Export payroll bank and remittance schedules, and mark runs paid' },
  // Stage 5 brick 14 (behind Rosters & attendance): draft and publish a department's week of shifts
  // (any department at their hotels); correct someone else's clock times with a reason, and keep the
  // hotel's shift times and grace.
  'roster.manage': { label: 'Draft and publish rosters' },
  'attendance.correct': { label: "Correct attendance and set the hotel's shift times" },
  // Stage 5 brick 16 (behind Rosters & attendance): enter leave for an employee (staff never enter
  // their own), and approve or decline it (never what they entered, never their own leave) and keep
  // the company's leave entitlements.
  'leave.enter': { label: 'Enter leave for employees' },
  'leave.approve': { label: "Approve leave and set the company's leave entitlements" },
  'leakage.view': { label: "View owner's daily report and leakage alerts" },
  // Stage 6 brick 1: the Analytics page (KPIs, hotels, channels, on the books) for the hotels within
  // access. Read only; its own permission, so the revenue manager and viewer see KPIs without the
  // exceptions or the P&L.
  'analytics.view': { label: 'View analytics for your hotels' },
  // Stage 2 brick 9: notes on any exception (one may ask the hotel's GM), Mark reviewed, Reopen.
  'exception.review': { label: 'Add notes to exceptions and mark them reviewed' },
} as const satisfies Record<string, PermissionDefinition>

export type Permission = keyof typeof PERMISSIONS

// How the permissions grid groups rows (design #26).
export const PERMISSION_GROUPS: readonly { label: string; permissions: readonly Permission[] }[] = [
  {
    label: 'Setup',
    permissions: [
      'setup.manage',
      'rooms.setup',
      'property.operating_times',
      'finance.setup',
      'permissions.manage',
      'audit.view',
      'data.import',
    ],
  },
  {
    label: 'Front office',
    permissions: [
      'reservation.manage',
      'stay.check_in',
      'stay.check_in_reverse',
      'stay.pay_later',
      'guest.edit',
      'guest.id_view',
      'guest.id_skip',
      'guest.expired_passport',
      'guest_register.export',
      'stay.rate_override',
      'penalty.waive',
      'room.move',
      'room.status',
      'room.out_of_order',
      'stay.check_out',
      'stay.check_out_reverse',
      'folio.post',
      'payment.take',
      'payment.confirm_transfer',
      'payment.match',
      'deposit.forfeit',
      'folio.void_own_same_day',
      'folio.void_same_day',
      'folio.correct_after_audit',
      'refund',
      'room_night.comp',
      'city_ledger.settle',
      'credit_limit.exceed',
      'corporate.manage',
      'corporate.credit',
      'city_ledger.receive',
      'city_ledger.credit_note',
      'city_ledger.remind',
      'cashier_shift.operate',
      'cashier_shift.variance',
      'cashier_shift.close_other',
      'rates.edit',
      'night_audit.run',
    ],
  },
  {
    label: 'Housekeeping & maintenance',
    permissions: [
      'housekeeping.assign',
      'housekeeping.clean',
      'housekeeping.inspect',
      'work_order.report',
      'work_order.manage',
      'room_check.do',
      'room_discrepancy.resolve',
      'minibar.post',
      'lost_found.log',
      'lost_found.manage',
      'power_log.manage',
      'power_log.view',
      'power_log.target',
    ],
  },
  {
    label: 'Restaurant & bar',
    permissions: [
      'pos.setup',
      'pos.order',
      'pos.post_to_room',
      'pos.void_before_send',
      'pos.void_after_send',
      'pos.discount',
      'pos.reopen_bill',
    ],
  },
  {
    label: 'Guests & sales',
    permissions: [
      'guest_messages.setup',
      'inbox.answer',
      'assistant.setup',
      'guest.blacklist_merge',
    ],
  },
  {
    label: 'Back office',
    permissions: [
      'ledger.view',
      'ledger.setup',
      'journal.post',
      'period.lock',
      'pnl.view',
      'supplier.manage',
      'bill.enter',
      'bill.approve',
      'bill.pay',
      'petty_cash.spend',
      'bank.reconcile',
      'tax.remit',
      'stock.setup',
      'stock.count',
      'stock.approve_count',
      'purchase_order.raise',
      'purchase_order.approve',
      'stock.receive',
      'requisition.raise',
      'requisition.approve',
      'stock.issue',
      'stock.transfer',
      'fx.enter',
      'employee.manage',
      'employee.pay_view',
      'payroll.setup',
      'payroll.approve',
      'payroll.prepare',
      'payroll.pay',
      'roster.manage',
      'attendance.correct',
      'leave.enter',
      'leave.approve',
      'leakage.view',
      'exception.review',
      'analytics.view',
    ],
  },
]
export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as Permission[]

// Reading rate plans and the rate calendar comes with any of these (rates spec): read-only for the
// last two, so the front desk can quote by phone. Only rates.edit changes them.
export const RATES_READERS: readonly Permission[] = [
  'rates.edit',
  'rooms.setup',
  'reservation.manage',
]
// Reading reservations (list, detail) comes with any of these: read-only for the last two, so
// finance and the night auditor see bookings and deposits due without making them.
export const RESERVATION_READERS: readonly Permission[] = [
  'reservation.manage',
  'night_audit.run',
  'leakage.view',
]
// Reading guest profiles (Stage 4 brick 9): reservation readers, as the reservation detail shows
// the booked guest. Editing a profile's details, preferences, notes and VIP needs
// reservation.manage, as correcting a guest while booking does.
export const GUEST_READERS: readonly Permission[] = RESERVATION_READERS
// Reading the tape chart (and the phone day list): reservation readers, and housekeeping and
// maintenance through their room permissions (they see bars without opening reservations).
export const TAPE_CHART_READERS: readonly Permission[] = [
  ...RESERVATION_READERS,
  'room.status',
  'room.out_of_order',
]
// Reading a folio and the Departures balances: reservation readers, and anyone who takes payments.
export const FOLIO_READERS: readonly Permission[] = [...RESERVATION_READERS, 'payment.take']
// Reading corporate accounts (names, account numbers, Pays for, rates and a credit status badge):
// reservation readers, the people who manage accounts or settle to them, and the owner's report.
export const CORPORATE_READERS: readonly Permission[] = [
  ...RESERVATION_READERS,
  'corporate.manage',
  'city_ledger.settle',
  'leakage.view',
]
// Reading balances, invoices, receipts and ageing; invoices only at hotels within access.
export const CITY_LEDGER_READERS: readonly Permission[] = [
  'corporate.manage',
  'corporate.credit',
  'city_ledger.receive',
  'leakage.view',
]
// Reading a hotel's menu as a POS device keeps it (outlets, tables, items, prices): whoever sets it
// up or works the POS (brick 2 added pos.order).
export const POS_MENU_READERS: readonly Permission[] = [
  'pos.setup',
  'pos.order',
  'pos.post_to_room',
  'pos.void_before_send',
]
// Reading suppliers (Stage 5 brick 6): whoever keeps them, enters bills or pays them.
export const SUPPLIER_READERS: readonly Permission[] = ['supplier.manage', 'bill.enter', 'bill.pay']
// Reading a hotel's bills: whoever enters, approves or pays them.
export const BILL_READERS: readonly Permission[] = ['bill.enter', 'bill.approve', 'bill.pay']
// Reading a hotel's petty cash: whoever spends it or tops it up.
export const PETTY_CASH_READERS: readonly Permission[] = ['petty_cash.spend', 'bill.pay']
// Reading a hotel's stores (Stage 5 brick 9): whoever sets them up, counts or approves counts, and
// finance through the ledger. Quantities and values only for STOCK_VALUE_READERS.
export const STORE_READERS: readonly Permission[] = [
  'stock.setup',
  'stock.count',
  'stock.approve_count',
  'ledger.view',
]
// Seeing quantities on hand, average cost and values (store pages, count results, the Stock &
// variance report): only those who approve counts or read the ledger. The storekeeper and F&B
// manager count and set up stores, so the count stays blind to them too.
export const STOCK_VALUE_READERS: readonly Permission[] = ['stock.approve_count', 'ledger.view']
// Reading a hotel's purchase orders and receipts (Stage 5 brick 10): whoever raises, approves or
// receives them, and finance through the ledger. Prices and receipt values show to all of them.
export const PURCHASE_ORDER_READERS: readonly Permission[] = [
  'purchase_order.raise',
  'purchase_order.approve',
  'stock.receive',
  'ledger.view',
]
// Reading a hotel's requisitions (Stage 5 brick 11): whoever raises, approves or issues them, and
// those who read stock values. Values show only with STOCK_VALUE_READERS.
export const REQUISITION_READERS: readonly Permission[] = [
  'requisition.raise',
  'requisition.approve',
  'stock.issue',
  'stock.approve_count',
  'ledger.view',
]
// Reading transfers from or to a hotel: whoever sends or receives stock, and those who read values.
export const TRANSFER_READERS: readonly Permission[] = [
  'stock.transfer',
  'stock.receive',
  'stock.approve_count',
  'ledger.view',
]
// Reading Employees (Stage 5 brick 12): whoever manages employees or sees their pay. Pay, bank and
// statutory numbers only with `employee.pay_view`.
export const EMPLOYEE_READERS: readonly Permission[] = ['employee.manage', 'employee.pay_view']
// Reading payroll runs and payslips (Stage 5 brick 13): any payroll permission, and always
// `employee.pay_view` too (checked separately).
export const PAYROLL_READERS: readonly Permission[] = [
  'payroll.prepare',
  'payroll.approve',
  'payroll.pay',
]
// Reading rosters and attendance (Stage 5 brick 14): whoever rosters or corrects attendance.
export const ROSTER_READERS: readonly Permission[] = ['roster.manage', 'attendance.correct']
// Reading leave and balances (Stage 5 brick 16): whoever enters or approves it.
export const LEAVE_READERS: readonly Permission[] = ['leave.enter', 'leave.approve']
export const permissionSchema = z.enum(PERMISSION_KEYS as [Permission, ...Permission[]])

export function limitKindOf(permission: Permission): LimitKind | undefined {
  const definition: PermissionDefinition = PERMISSIONS[permission]
  return definition.limit
}

// A rule for one role and permission. `limit` is a decimal string (e.g. "10" for 10%,
// "100000" for ₦100,000); null means no limit. Only permissions with a limit kind use it.
export type PermissionRule = { allowed: boolean; limit: string | null }

const yes: PermissionRule = { allowed: true, limit: null }
const upTo = (limit: string): PermissionRule => ({ allowed: true, limit })

type RoleDefaults = Partial<Record<Permission, PermissionRule>>

const ownerAll = Object.fromEntries(PERMISSION_KEYS.map((key) => [key, yes])) as RoleDefaults
// Changing permissions stays with the owner alone, so an admin can't widen their own access.
const groupAdminAll = Object.fromEntries(
  PERMISSION_KEYS.filter((key) => key !== 'permissions.manage').map((key) => [key, yes]),
) as RoleDefaults

// Anything missing is not allowed.
export const DEFAULT_MATRIX: Record<MemberRole, RoleDefaults> = {
  owner: ownerAll,
  group_admin: groupAdminAll,
  general_manager: {
    'rooms.setup': yes,
    'data.import': yes,
    'property.operating_times': yes,
    'audit.view': yes,
    'reservation.manage': yes,
    'guest.edit': yes,
    'stay.check_in': yes,
    'stay.check_in_reverse': yes,
    'stay.pay_later': yes,
    'guest.id_view': yes,
    'guest.id_skip': yes,
    'guest.expired_passport': yes,
    'guest_register.export': yes,
    'stay.rate_override': upTo('50'),
    'penalty.waive': yes,
    'room.move': yes,
    'room.status': yes,
    'room.out_of_order': yes,
    'stay.check_out': yes,
    'stay.check_out_reverse': yes,
    'folio.post': yes,
    'payment.take': yes,
    'payment.confirm_transfer': yes,
    'payment.match': yes,
    'deposit.forfeit': yes,
    'folio.void_own_same_day': yes,
    'folio.void_same_day': yes,
    refund: upTo('100000'),
    'room_night.comp': yes,
    'city_ledger.settle': yes,
    'credit_limit.exceed': yes,
    'corporate.manage': yes,
    'city_ledger.receive': yes,
    'city_ledger.credit_note': yes,
    'cashier_shift.operate': yes,
    'cashier_shift.variance': upTo('100000'),
    'rates.edit': yes,
    'cashier_shift.close_other': yes,
    'night_audit.run': yes,
    'housekeeping.assign': yes,
    'housekeeping.inspect': yes,
    'work_order.report': yes,
    'lost_found.log': yes,
    'work_order.manage': yes,
    'room_discrepancy.resolve': yes,
    'minibar.post': yes,
    'lost_found.manage': yes,
    'power_log.manage': yes,
    'power_log.view': yes,
    'power_log.target': yes,
    'fx.enter': yes,
    // Stage 5 brick 2: their own hotels' P&L only (plan ⚑ 4).
    'pnl.view': yes,
    'pos.setup': yes,
    'pos.order': yes,
    'pos.post_to_room': yes,
    'pos.void_before_send': yes,
    'pos.void_after_send': yes,
    'pos.discount': upTo('50'),
    'pos.reopen_bill': yes,
    'leakage.view': yes,
    'exception.review': yes,
    // Stage 6 brick 1.
    'analytics.view': yes,
    'guest_messages.setup': yes,
    'inbox.answer': yes,
    'assistant.setup': yes,
    'guest.blacklist_merge': yes,
    // Stage 5 brick 6 (plan ⚑ 10).
    'supplier.manage': yes,
    'bill.enter': yes,
    'bill.approve': upTo('500000'),
    'petty_cash.spend': yes,
    // Stage 5 brick 9.
    'stock.setup': yes,
    'stock.approve_count': yes,
    // Stage 5 brick 10 (plan ⚑ 10).
    'purchase_order.raise': yes,
    'purchase_order.approve': upTo('500000'),
    'stock.receive': yes,
    // Stage 5 brick 11.
    'requisition.raise': yes,
    // Stage 5 brick 14.
    'roster.manage': yes,
    'attendance.correct': yes,
    // Stage 5 brick 16: enters and approves leave.
    'leave.enter': yes,
    'leave.approve': yes,
    'requisition.approve': yes,
    'stock.issue': yes,
    'stock.transfer': yes,
  },
  revenue_manager: {
    'reservation.manage': yes,
    // Reservations are taken by the revenue manager's team (Stage 4 brick 6).
    'inbox.answer': yes,
    'stay.rate_override': upTo('25'),
    'penalty.waive': yes,
    'room.move': yes,
    'rates.edit': yes,
    'corporate.manage': yes,
    // Stage 6 brick 1: channel mix and pace.
    'analytics.view': yes,
  },
  front_desk: {
    'reservation.manage': yes,
    'guest.edit': yes,
    'stay.check_in': yes,
    'guest_register.export': yes,
    'stay.rate_override': upTo('10'),
    'room.move': yes,
    'room.status': yes,
    'stay.check_out': yes,
    'folio.post': yes,
    'payment.take': yes,
    'folio.void_own_same_day': yes,
    // Unused incidental deposits at check-out (spec question 3).
    refund: upTo('20000'),
    'city_ledger.settle': yes,
    'cashier_shift.operate': yes,
    'cashier_shift.variance': upTo('5000'),
    // Only for night-shift front desk; the shift check arrives with rosters.
    'night_audit.run': yes,
    'work_order.report': yes,
    'lost_found.log': yes,
    'lost_found.manage': yes,
    'inbox.answer': yes,
  },
  finance: {
    'finance.setup': yes,
    'data.import': yes,
    'fx.enter': yes,
    'audit.view': yes,
    // Brick 13b: Pay later approvals come to finance as well as the GM.
    'stay.pay_later': yes,
    'folio.post': yes,
    'payment.take': yes,
    'payment.confirm_transfer': yes,
    'payment.match': yes,
    'deposit.forfeit': yes,
    'folio.void_own_same_day': yes,
    'folio.void_same_day': yes,
    'folio.correct_after_audit': yes,
    refund: yes,
    'city_ledger.settle': yes,
    'credit_limit.exceed': yes,
    'corporate.manage': yes,
    'corporate.credit': yes,
    'city_ledger.receive': yes,
    'city_ledger.credit_note': yes,
    'city_ledger.remind': yes,
    'cashier_shift.operate': yes,
    'cashier_shift.variance': yes,
    'cashier_shift.close_other': yes,
    'night_audit.run': yes,
    'payroll.approve': yes,
    // Stage 5 brick 12: reads pay and bank details; keeps the statutory pay rules.
    'employee.pay_view': yes,
    'payroll.setup': yes,
    // Stage 5 brick 13: prepares runs too, exports the schedules and marks runs paid.
    'payroll.prepare': yes,
    'payroll.pay': yes,
    'leakage.view': yes,
    'exception.review': yes,
    // Stage 6 brick 1.
    'analytics.view': yes,
    // Stage 5 brick 1.
    'ledger.view': yes,
    'ledger.setup': yes,
    'journal.post': yes,
    'period.lock': yes,
    // Stage 5 brick 2.
    'pnl.view': yes,
    // Stage 5 brick 6 (plan ⚑ 10).
    'supplier.manage': yes,
    'bill.enter': yes,
    'bill.approve': upTo('5000000'),
    'bill.pay': yes,
    'petty_cash.spend': yes,
    // Stage 5 brick 7.
    'bank.reconcile': yes,
    // Stage 5 brick 8.
    'tax.remit': yes,
    // Stage 5 brick 9: approves count differences above the hotel's limit.
    'stock.approve_count': yes,
    // Stage 5 brick 10 (plan ⚑ 10).
    'purchase_order.raise': yes,
    'purchase_order.approve': upTo('5000000'),
  },
  cashier: {
    'pos.order': yes,
    'pos.post_to_room': yes,
    'pos.void_before_send': yes,
    'pos.discount': upTo('5'),
    'folio.post': yes,
    'payment.take': yes,
    refund: upTo('20000'),
    'cashier_shift.operate': yes,
    'cashier_shift.variance': upTo('5000'),
    'work_order.report': yes,
    'lost_found.log': yes,
  },
  waiter: {
    'pos.order': yes,
    'pos.post_to_room': yes,
    'pos.void_before_send': yes,
    'work_order.report': yes,
    'lost_found.log': yes,
  },
  fnb_manager: {
    'pos.setup': yes,
    'pos.order': yes,
    'pos.post_to_room': yes,
    'pos.void_before_send': yes,
    'pos.void_after_send': yes,
    'pos.discount': upTo('20'),
    'pos.reopen_bill': yes,
    'payment.take': yes,
    'cashier_shift.operate': yes,
    'cashier_shift.variance': upTo('20000'),
    'work_order.report': yes,
    'lost_found.log': yes,
    // Stage 5 brick 9.
    'stock.setup': yes,
    'stock.count': yes,
    // Stage 5 brick 10.
    'purchase_order.raise': yes,
    'stock.receive': yes,
    // Stage 5 brick 11: approves kitchen and bar requisitions only.
    'requisition.raise': yes,
    // Stage 5 brick 14: rosters the kitchen, bar and service; brick 16: enters their leave.
    'roster.manage': yes,
    'leave.enter': yes,
    'requisition.approve': yes,
    'stock.issue': yes,
    'stock.transfer': yes,
  },
  // Their own modules' permissions arrive with those modules.
  // Corporate accounts and their rates (brick 12); their own module's other rows arrive in Stage 4.
  sales: { 'corporate.manage': yes, 'inbox.answer': yes },
  // Their own modules' other permissions arrive with Stage 2.
  housekeeping_supervisor: {
    'room.status': yes,
    'room.out_of_order': yes,
    'housekeeping.assign': yes,
    'housekeeping.clean': yes,
    'housekeeping.inspect': yes,
    'work_order.report': yes,
    'lost_found.log': yes,
    'room_check.do': yes,
    'minibar.post': yes,
    'lost_found.manage': yes,
    // Stage 5 brick 9: counts the housekeeping store.
    'stock.count': yes,
    // Stage 5 brick 11: asks the store for what housekeeping needs.
    'requisition.raise': yes,
    // Stage 5 brick 14: rosters housekeeping; brick 16: enters their leave.
    'roster.manage': yes,
    'leave.enter': yes,
  },
  room_attendant: {
    'room.status': yes,
    'housekeeping.clean': yes,
    'work_order.report': yes,
    'lost_found.log': yes,
    'room_check.do': yes,
    'minibar.post': yes,
  },
  maintenance: {
    'room.out_of_order': yes,
    'work_order.report': yes,
    'lost_found.log': yes,
    'work_order.manage': yes,
    'power_log.manage': yes,
    'power_log.view': yes,
    // Stage 5 brick 11: asks the store for what maintenance needs.
    'requisition.raise': yes,
  },
  storekeeper: {
    'work_order.report': yes,
    'lost_found.log': yes,
    // Stage 5 brick 6: keeps suppliers and enters bills, which always need a GM or above.
    'supplier.manage': yes,
    'bill.enter': yes,
    // Stage 5 brick 9: keeps the stores and counts them.
    'stock.setup': yes,
    'stock.count': yes,
    // Stage 5 brick 10: raises purchase orders (approved by a GM or above) and receives deliveries.
    'purchase_order.raise': yes,
    'stock.receive': yes,
    // Stage 5 brick 11: issues approved requisitions and sends and receives transfers.
    'stock.issue': yes,
    'stock.transfer': yes,
  },
  // Stage 5 brick 12: keeps the employees, sees their pay, and imports the staff list at go-live.
  hr: {
    'data.import': yes,
    'employee.manage': yes,
    'employee.pay_view': yes,
    // Stage 5 brick 13: prepares the month's runs and sends them for approval.
    'payroll.prepare': yes,
    // Stage 5 brick 14: rosters every department, corrects attendance and sets clock-in PINs.
    'roster.manage': yes,
    'attendance.correct': yes,
    // Stage 5 brick 16: enters and approves leave.
    'leave.enter': yes,
    'leave.approve': yes,
  },
  // Stage 6 brick 1: the KPIs, read only.
  viewer: { 'analytics.view': yes },
}

export function defaultRule(role: MemberRole, permission: Permission): PermissionRule {
  return DEFAULT_MATRIX[role][permission] ?? { allowed: false, limit: null }
}
