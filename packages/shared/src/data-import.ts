// Data import (spec: docs/specs/stage-1-data-import.md): the kinds, their template columns and who
// may import them. The templates, the API's header matching and the docs all read these columns,
// so they never drift. Row checks that need the database (codes, duplicates, availability) live in
// the API; field checks reuse the screens' schemas (guestFieldsSchema, createAccountSchema).
import { z } from 'zod'
import { calendarDateSchema } from './dates.ts'
import type { Feature } from './features.ts'
import type { Permission } from './permissions.ts'

export const DATA_IMPORT_KINDS = [
  'rooms',
  'guests',
  'companies',
  'reservations',
  'opening_balances',
  // Stage 5 brick 1: the old system's trial balance, posted as one opening journal.
  'ledger_opening_balances',
  // Stage 5 brick 6: the group's suppliers, each row optionally with an open bill at the hotel.
  'suppliers',
  // Stage 5 brick 9: items stocked in the hotel's stores, with their opening stock.
  'stock_items',
  // Stage 5 brick 12: a company's employees with this year's pay and tax so far.
  'employees',
  // Stage 6 brick 1b: the old system's daily rooms and revenue before go-live, for Analytics.
  'past_figures',
] as const
export type DataImportKind = (typeof DATA_IMPORT_KINDS)[number]
export const dataImportKindSchema = z.enum(DATA_IMPORT_KINDS)

export type DataImportColumn = {
  key: string
  header: string
  required: boolean
  example: string
  note: string
}

type KindInfo = {
  label: string
  // "room" / "rooms", for counts.
  one: string
  many: string
  hint: string
  // Besides data.import (a credit limit in a companies file also needs corporate.credit).
  permission: Permission
  // Needed as well to import this kind (employees: their pay and bank details).
  alsoNeeds?: Permission
  fileName: string
  // The module it belongs to (decision 0021).
  feature: Feature
  // Asks for an as-of date with the file (the date its balances are at).
  asOf?: boolean
}

export const DATA_IMPORT_KIND_INFO: Record<DataImportKind, KindInfo> = {
  rooms: {
    label: 'Rooms',
    one: 'room',
    many: 'rooms',
    hint: 'by number, type and floor',
    permission: 'rooms.setup',
    fileName: 'rooms',
    feature: 'front_desk',
  },
  guests: {
    label: 'Guests',
    one: 'guest',
    many: 'guests',
    hint: 'names and contact details',
    permission: 'reservation.manage',
    fileName: 'guests',
    feature: 'front_desk',
  },
  companies: {
    label: 'Companies',
    one: 'company',
    many: 'companies',
    hint: 'corporate accounts with credit limits',
    permission: 'corporate.manage',
    fileName: 'companies',
    feature: 'front_desk',
  },
  reservations: {
    label: 'Future reservations',
    one: 'reservation',
    many: 'reservations',
    hint: 'with deposits already paid',
    permission: 'reservation.manage',
    fileName: 'future-reservations',
    feature: 'front_desk',
  },
  opening_balances: {
    label: 'Opening balances',
    one: 'opening balance',
    many: 'opening balances',
    hint: 'what companies still owe, by old invoice',
    permission: 'corporate.credit',
    fileName: 'opening-balances',
    feature: 'front_desk',
  },
  ledger_opening_balances: {
    label: 'Ledger opening balances',
    one: 'account',
    many: 'accounts',
    hint: "the old system's trial balance, for the hotel's company",
    permission: 'ledger.setup',
    fileName: 'ledger-opening-balances',
    feature: 'finance',
    asOf: true,
  },
  suppliers: {
    label: 'Suppliers',
    one: 'supplier',
    many: 'suppliers',
    hint: 'with bills still to pay at the hotel, as opening balances',
    permission: 'supplier.manage',
    fileName: 'suppliers',
    feature: 'finance',
  },
  stock_items: {
    label: 'Stock items',
    one: 'item',
    many: 'items',
    hint: "items in the hotel's stores, with their opening stock",
    permission: 'stock.setup',
    fileName: 'stock-items',
    feature: 'inventory',
  },
  employees: {
    label: 'Employees',
    one: 'employee',
    many: 'employees',
    hint: 'staff with their pay, bank details and pay and tax so far this year',
    permission: 'employee.manage',
    alsoNeeds: 'employee.pay_view',
    fileName: 'employees',
    feature: 'hr_payroll',
  },
  past_figures: {
    label: 'Past figures',
    one: 'day',
    many: 'days',
    hint: "the old system's daily rooms and revenue, for last year's comparisons",
    // Import data alone: the figures are counts and totals, no one's details.
    permission: 'data.import',
    fileName: 'past-figures',
    feature: 'analytics',
  },
}

const col = (
  key: string,
  header: string,
  required: boolean,
  example: string,
  note: string,
): DataImportColumn => ({ key, header, required, example, note })

export const DATA_IMPORT_COLUMNS: Record<DataImportKind, readonly DataImportColumn[]> = {
  rooms: [
    col('number', 'Room number', true, '701', 'Up to 10 letters and numbers, unique at the hotel.'),
    col('roomType', 'Room type code', true, 'DLK', 'The code of a room type set up at the hotel.'),
    col('floor', 'Floor', true, '7', 'A whole number; 0 is the ground floor, -1 a basement.'),
    col('features', 'Features', false, 'Sea view; Balcony', 'Separate several with ;'),
    col('accessible', 'Accessible', false, 'No', 'Yes or No.'),
  ],
  guests: [
    col('title', 'Title', false, 'Mrs', ''),
    col('firstName', 'First name', true, 'Amaka', ''),
    col('lastName', 'Last name', true, 'Eze', ''),
    col('phone', 'Phone', false, '0803 555 0101', 'Nigerian numbers as dialled, others with +.'),
    col('email', 'Email', false, 'amaka.eze@example.com', 'A phone or an email is needed.'),
    col(
      'nationality',
      'Nationality',
      false,
      'NG',
      'Two-letter country code. Empty is Not given: check-in asks.',
    ),
  ],
  companies: [
    col('name', 'Name', true, 'Lagoon Logistics Ltd', 'As on their invoices; unique in the group.'),
    col('tin', 'TIN', false, '20394857-0001', 'Needed for a credit limit.'),
    col('rcNumber', 'RC number', false, 'RC 1234567', ''),
    col('billingAddress', 'Billing address', false, '12 Wharf Road, Apapa, Lagos', ''),
    col('contactName', 'Contact name', false, 'Bisi Ade', ''),
    col('contactPhone', 'Contact phone', false, '0802 555 0199', ''),
    col('billingEmail', 'Billing email', false, 'accounts@example.com', ''),
    col('paysFor', 'Pays for', true, 'Room nights', 'Room nights, Everything or Nothing.'),
    col('creditLimit', 'Credit limit', false, '2,000,000.00', 'In naira. Empty is no credit.'),
    col('terms', 'Payment terms', false, '30', 'Days to pay an invoice. Empty is 30.'),
  ],
  reservations: [
    col('reference', 'Booking reference', true, 'OLD-10442', "The old system's number."),
    col('firstName', 'First name', true, 'Daniel', ''),
    col('lastName', 'Last name', true, 'Mensah', ''),
    col('phone', 'Phone', false, '+233 24 555 0123', 'A phone or an email is needed.'),
    col('email', 'Email', false, '', ''),
    col('arrival', 'Arrival', true, '25/12/2026', 'Day first: 25/12/2026, or 2026-12-25.'),
    col('departure', 'Departure', true, '28/12/2026', ''),
    col('roomType', 'Room type code', true, 'DLK', ''),
    col('ratePlan', 'Rate plan code', true, 'BAR', ''),
    col('adults', 'Adults', false, '2', 'Empty is 1.'),
    col('children', 'Children', false, '0', ''),
    col('rate', 'Rate per night', false, '', 'Only if lower than the plan: the agreed room price.'),
    col('company', 'Company', false, '', 'Account number (CL-0042) or exact name.'),
    col('deposit', 'Deposit', false, '150,000.00', 'Already paid on the old system, in naira.'),
    col('depositDate', 'Deposit date', false, '20/11/2026', ''),
    col('depositMethod', 'Deposit method', false, 'Transfer', 'Cash, Transfer, POS or Card.'),
    col('depositReference', 'Deposit reference', false, 'FT26112045', ''),
    col('notes', 'Notes', false, '', ''),
  ],
  opening_balances: [
    col('company', 'Company', true, 'CL-0001', 'Account number or exact name.'),
    col(
      'hotel',
      'Hotel',
      true,
      'Kora Victoria Island',
      "The hotel it's owed at, by its name in Vento: one of this company's hotels.",
    ),
    col('invoice', 'Old invoice number', true, 'VI/2610/0214', 'As printed on the old invoice.'),
    col('date', 'Invoice date', true, '12/10/2026', 'The old invoice date: ageing starts here.'),
    col('amount', 'Amount outstanding', true, '3,720,000.00', 'Still owed, not the invoice total.'),
  ],
  ledger_opening_balances: [
    col('account', 'Account number', true, '1110', 'A 4-digit account of the company, active.'),
    col('debit', 'Debit', false, '48,500,000.00', 'In naira. A debit or a credit on each row.'),
    col('credit', 'Credit', false, '', 'Debits must equal credits.'),
  ],
  suppliers: [
    col('name', 'Name', true, 'Bariga Fresh Fish Ltd', 'Unique among active suppliers.'),
    col('tin', 'TIN', false, '20394857-0001', 'Without one, WHT is at the higher rate.'),
    col('rcNumber', 'RC number', false, 'RC 1234567', ''),
    col('contactName', 'Contact name', false, 'Bisi Ade', ''),
    col('phone', 'Phone', false, '0802 555 0199', ''),
    col('email', 'Email', false, 'accounts@example.com', ''),
    col('address', 'Address', false, '4 Market Road, Bariga, Lagos', ''),
    col('bankName', 'Bank', false, 'Zenith Bank', 'Bank, account number and name together.'),
    col('accountNumber', 'Account number', false, '0123456789', '10 digits.'),
    col('accountName', 'Account name', false, 'Bariga Fresh Fish Ltd', ''),
    col(
      'whtCategory',
      'WHT category',
      true,
      'Supply of goods',
      'Supply of goods, Building and construction, Other contracts, Professional fees, Commission, Rent, Other services or No WHT.',
    ),
    col('payeeType', 'Payee type', false, 'Company', 'Company or Individual. Empty is Company.'),
    col(
      'invoice',
      'Open bill: invoice number',
      false,
      'INV-2033',
      "The supplier's number, if a bill is still to pay.",
    ),
    col('billDate', 'Bill date', false, '28/11/2026', 'Needed with an open bill.'),
    col('dueDate', 'Due date', false, '28/12/2026', 'Empty is the bill date + 30 days.'),
    col('openAmount', 'Amount still to pay', false, '640,000.00', 'In naira, not the bill total.'),
  ],
  stock_items: [
    col('store', 'Store', true, 'Kitchen store', 'The name of a store at the hotel.'),
    col('item', 'Item', true, 'Tilapia (whole)', 'Added to the group if new; unique in the group.'),
    col(
      'category',
      'Category',
      true,
      'Food',
      'Food, Beverage, Guest supplies, Cleaning, Engineering or Fuel.',
    ),
    col('purchaseUnit', 'Purchase unit', true, 'carton', 'What you buy it in.'),
    col('issueUnit', 'Issue unit', true, 'kg', 'What you count and issue it in.'),
    col('perPurchase', 'Issue units per purchase unit', true, '10', 'Like 24 bottles in a carton.'),
    col('par', 'Par', false, '40', 'In issue units. Empty is 0.'),
    col('reorder', 'Reorder at', false, '12', 'In issue units, at or below par. Empty is 0.'),
    col('quantity', 'Opening quantity', false, '25', 'In issue units, on the shelf at go-live.'),
    col(
      'unitCost',
      'Unit cost',
      false,
      '4,800.00',
      'Naira per issue unit; needed with a quantity.',
    ),
  ],
  employees: [
    col('staffNumber', 'Staff number', true, 'KHG-0026', 'Unique in the group.'),
    col('fullName', 'Full name', true, 'Peter Eko', ''),
    col('phone', 'Phone', true, '0803 555 0142', 'Nigerian numbers as dialled, others with +.'),
    col('email', 'Email', false, '', 'For payslips.'),
    col('company', 'Company', false, 'Kora Hospitality Ltd', "Empty is the hotel's company."),
    col(
      'hotels',
      'Hotels',
      false,
      'Kora Victoria Island',
      'Hotels of the company, separated by ;. Empty is the hotel you import into.',
    ),
    col(
      'department',
      'Department',
      true,
      'Rooms',
      'Rooms, Food, Beverage, Events, Laundry, Spa, Other operated, Administration, Sales and marketing, Maintenance or Utilities.',
    ),
    col('jobTitle', 'Job', true, 'Room attendant', ''),
    col('startDate', 'Start date', true, '10/10/2025', 'Day first: 10/10/2025, or 2025-10-10.'),
    col('engagement', 'Engagement', true, 'Salaried', 'Salaried or Casual.'),
    col('dailyRate', 'Daily rate', false, '', 'Casual staff only, in naira.'),
    col('state', 'State of residence', false, 'Lagos', 'For PAYE.'),
    col('taxId', 'Tax ID', false, '', ''),
    col('pfa', 'PFA', false, 'Stanbic IBTC Pension Managers', ''),
    col('pensionNumber', 'Pension number', false, 'PEN100012345678', 'The RSA PIN.'),
    col('nhfNumber', 'NHF number', false, '', ''),
    col('bankName', 'Bank', false, 'GTBank', 'Bank, account number and name together.'),
    col('accountNumber', 'Account number', false, '0123456789', '10 digits (NUBAN).'),
    col('accountName', 'Account name', false, 'Peter Eko', ''),
    col('basic', 'Basic', false, '95,000.00', 'Monthly, in naira. Salaried staff.'),
    col('housing', 'Housing', false, '40,000.00', 'Monthly.'),
    col('transport', 'Transport', false, '20,000.00', 'Monthly.'),
    col('ytdGross', 'YTD gross', false, '1,550,000.00', 'Pay this year before today, in naira.'),
    col('ytdPaye', 'YTD PAYE', false, '96,000.00', 'PAYE deducted this year.'),
    col('ytdPension', 'YTD pension', false, '124,000.00', 'Employee pension deducted this year.'),
    col('ytdMonths', 'YTD months', false, '10', 'Months of this year the figures cover, 0 to 12.'),
    // Stage 5 brick 16: leave already taken this year, for the opening balances.
    col('annualLeaveTaken', 'Annual leave taken', false, '4', 'Days taken this year before today.'),
    col('sickLeaveTaken', 'Sick leave taken', false, '0', 'Days taken this year before today.'),
  ],
  past_figures: [
    col('date', 'Date', true, '30/11/2025', 'A business date before the hotel went live on Vento.'),
    col('available', 'Rooms available', true, '120', 'Rooms that could be sold that night.'),
    col('occupied', 'Rooms occupied', true, '84', 'Rooms sold that night, up to rooms available.'),
    col('roomRevenue', 'Room revenue', true, '7,560,000.00', 'In naira, net of VAT and taxes.'),
    col('foodDrink', 'Food and drink revenue', false, '1,250,000.00', 'Net. Empty is ₦0.00.'),
    col(
      'other',
      'Other revenue',
      false,
      '180,000.00',
      'Laundry and the rest, net. Empty is ₦0.00.',
    ),
  ],
}

// "Room type code", "room_type_code" and "ROOM TYPE CODE" all match.
export const headerKey = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '')

export const DEPOSIT_METHODS = ['cash', 'transfer', 'pos', 'card'] as const
export type DepositMethod = (typeof DEPOSIT_METHODS)[number]
export const DEPOSIT_METHOD_LABELS: Record<DepositMethod, string> = {
  cash: 'Cash',
  transfer: 'Transfer',
  pos: 'POS',
  card: 'Card',
}

// One day of past figures once its cells are read (dates and money as the templates say): the
// API's check parses each row with this, so the rules sit beside the columns.
const pastAmount = z
  .string()
  .regex(/^\d+(\.\d{1,2})?$/, 'Enter ₦0.00 or more')
  .refine((v) => v.length <= 15, 'Too large an amount')
export const pastFiguresRowSchema = z
  .object({
    date: calendarDateSchema,
    available: z.number().int().min(0, 'Enter 0 or more').max(10_000, 'At most 10,000 rooms'),
    occupied: z.number().int().min(0, 'Enter 0 or more'),
    roomRevenue: pastAmount,
    foodDrinkRevenue: pastAmount,
    otherRevenue: pastAmount,
  })
  .refine((row) => row.occupied <= row.available, {
    path: ['occupied'],
    message: 'More rooms occupied than available',
  })
export type PastFiguresRow = z.infer<typeof pastFiguresRowSchema>

// --- Contract shapes -------------------------------------------------------------------------------

export const DATA_IMPORT_ROW_STATUSES = [
  'valid',
  'invalid',
  'duplicate',
  'skipped',
  'applied',
  'conflict',
  'undone',
] as const

export const dataImportProblemSchema = z.object({
  row: z.number().int(),
  // The template header, or null for the whole row.
  column: z.string().nullable(),
  value: z.string().nullable(),
  message: z.string(),
})
export type DataImportProblem = z.infer<typeof dataImportProblemSchema>

export const dataImportJobSchema = z.object({
  id: z.string(),
  kind: dataImportKindSchema,
  status: z.enum(['previewed', 'applied', 'undone']),
  propertyId: z.string(),
  fileName: z.string(),
  at: z.iso.datetime(),
  byName: z.string(),
  // The same file was imported before (same kind and hotel).
  sameFileAt: z.iso.datetime().nullable(),
  counts: z.object({
    rows: z.number().int(),
    ready: z.number().int(),
    duplicates: z.number().int(),
    problems: z.number().int(),
    applied: z.number().int(),
    conflicts: z.number().int(),
    kept: z.number().int(),
  }),
  // Rows applying while an import runs.
  progress: z.number().int(),
  // The first rows as they will be (or were) created, in words.
  preview: z.array(z.object({ row: z.number().int(), cells: z.array(z.string()) })),
  previewHeaders: z.array(z.string()),
  problems: z.array(dataImportProblemSchema),
  // Rows already in Vento, and guests to check (same name only).
  duplicates: z.array(z.object({ row: z.number().int(), message: z.string() })),
  conflicts: z.array(z.object({ row: z.number().int(), message: z.string() })),
  // What the import added, in words: "3,904 room nights · 26 Nov 2026 – 30 Jun 2027".
  summary: z.array(z.object({ label: z.string(), value: z.string() })),
  undoUntil: z.iso.datetime().nullable(),
  canUndo: z.boolean(),
  undo: z
    .object({
      at: z.iso.datetime(),
      byName: z.string(),
      reason: z.string(),
      removed: z.number().int(),
      kept: z.array(z.object({ row: z.number().int(), message: z.string() })),
    })
    .nullable(),
})
export type DataImportJob = z.infer<typeof dataImportJobSchema>

export const createDataImportSchema = z.object({
  propertyId: z.string().uuid(),
  kind: dataImportKindSchema,
  // Ledger opening balances: the date the balances are at (in an open month).
  asOf: calendarDateSchema.optional(),
  fileName: z.string().trim().min(1).max(200),
  // Base64 of the file (5 MB at most before encoding).
  content: z
    .string()
    .min(1)
    .max(7 * 1024 * 1024),
})
export type CreateDataImportInput = z.input<typeof createDataImportSchema>

// What undo would do, for its dialog.
export const dataImportUndoPlanSchema = z.object({
  removed: z.number().int(),
  kept: z.array(z.object({ row: z.number().int(), message: z.string() })),
  // "Deposits reversed": ₦47,862,500.00
  money: z.string().nullable(),
})
export type DataImportUndoPlan = z.infer<typeof dataImportUndoPlanSchema>
