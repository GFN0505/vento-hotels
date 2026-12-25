// The data each printed document is built from (printing skill): the builders take one of these and
// never query. Stage 1: the registration card (#21). Every ID number here is already masked.
import { z } from 'zod'
import { calendarDateSchema } from './dates.ts'

const line = z.object({ label: z.string(), value: z.string() })

export const registrationCardDataSchema = z.object({
  hotel: z.object({
    name: z.string(),
    // The owning company's legal name, RC number and TIN.
    company: z.string(),
    address: z.string().nullable(),
    phone: z.string().nullable(),
  }),
  cardNumber: z.string(),
  bookingNumber: z.string(),
  // 1 for the first print; later prints say "REPRINT · copy 2".
  copy: z.number().int().min(1),
  guest: z.array(line),
  stay: z.array(line),
  // Only for a non-Nigerian lead guest.
  foreign: z.array(line).nullable(),
  // Other guests in the room, by name.
  companions: z.array(z.string()),
  terms: z.array(z.string()),
  checkedInBy: z.string(),
  businessDate: calendarDateSchema,
  printedLine: z.string(),
})
export type RegistrationCardData = z.infer<typeof registrationCardDataSchema>

// A blank card for the paper-first desk ("Print blank cards"): the filled card's layout with lines
// and boxes to write in, the hotel's name, company and address, the terms and the NDPA notice.
export const blankRegistrationCardDataSchema = z.object({
  hotel: registrationCardDataSchema.shape.hotel,
  copies: z.number().int().min(1).max(50),
  terms: z.array(z.string()),
  printedLine: z.string(),
})
export type BlankRegistrationCardData = z.infer<typeof blankRegistrationCardDataSchema>

// Stage 1 terms are fixed defaults (no editor; spec "Registration card").
export function registrationCardTerms(checkOutTime: string): string[] {
  return [
    `Check-out is ${checkOutTime}. Late check-out is subject to availability and may be charged.`,
    'The hotel is not responsible for valuables left outside the in-room safe.',
    'Your personal data is processed under the Nigeria Data Protection Act 2023 for registration, legal reporting and billing. Identity numbers are stored securely and shown only to authorised staff.',
  ]
}

// "RC-VI-26-000147": per hotel per year, gaps allowed (not a financial document).
export const registrationCardNumber = (prefix: string, year: string, sequence: number) =>
  `RC-${prefix}-${year.slice(-2)}-${String(sequence).padStart(6, '0')}`

// --- City ledger (brick 12) -----------------------------------------------------------------------

const payTo = z.object({ bank: z.string(), accountNumber: z.string(), accountName: z.string() })

// An invoice's frozen content (spec: "Frozen"): written once when the invoice is issued, hashed
// (SHA-256 of its canonical JSON) and never changed; every print renders from it, so a reprint is
// the same document. The copy number and the VOID stamp are not part of it: they come with each
// print. Money is signed naira as stored; taxes are the stored tax lines summed, never recomputed.
export const invoiceDataSchema = z.object({
  number: z.string(),
  issueDate: calendarDateSchema,
  dueDate: calendarDateSchema,
  termsDays: z.number().int(),
  lpoNumber: z.string().nullable(),
  issuer: z.object({
    hotelName: z.string(),
    hotelAddress: z.string().nullable(),
    entityName: z.string(),
    rcNumber: z.string().nullable(),
    tin: z.string().nullable(),
    // As on the issue date (brick 0's scheduled change rule).
    vatRegistered: z.boolean(),
  }),
  billTo: z.object({
    name: z.string(),
    accountNumber: z.string(),
    billingAddress: z.string().nullable(),
    tin: z.string().nullable(),
    rcNumber: z.string().nullable(),
    contactName: z.string().nullable(),
  }),
  stay: z.object({
    guestName: z.string(),
    roomNumber: z.string().nullable(),
    roomTypeName: z.string(),
    arrival: calendarDateSchema,
    departure: calendarDateSchema,
    nights: z.number().int(),
    bookingNumber: z.string(),
    folioNumber: z.string(),
    // "Folio B · Acme Energy Ltd"
    folioLabel: z.string(),
  }),
  // The folio's charges in business-date order: voids as their own negative lines, moves in as
  // "Moved from Folio A".
  lines: z.array(
    z.object({
      date: calendarDateSchema,
      description: z.string(),
      qty: z.number().int().nullable(),
      amount: z.string(),
    }),
  ),
  // Payments already on the folio before the city ledger settlement (positive amounts paid).
  payments: z.array(
    z.object({ date: calendarDateSchema, description: z.string(), amount: z.string() }),
  ),
  total: z.string(),
  // Summed per tax from the stored lines, in bill order.
  taxes: z.array(z.object({ name: z.string(), ratePercent: z.string(), amount: z.string() })),
  pricesIncludeTaxes: z.boolean(),
  paid: z.string(),
  totalDue: z.string(),
  amountInWords: z.string(),
  // The hotel's guest transfer account.
  payTo: payTo.nullable(),
  issuedBy: z.string(),
  issuedAt: z.iso.datetime(),
  timeZone: z.string(),
})
export type InvoiceData = z.infer<typeof invoiceDataSchema>

// A credit note (Stage 5 brick 3), frozen when approved like an invoice: the invoice it credits, the
// lines reversed in proportion (net per charge code and each tax) and the reason. Rendered from the
// snapshot only.
export const creditNoteDataSchema = z.object({
  number: z.string(),
  issueDate: calendarDateSchema,
  invoice: z.object({ number: z.string(), issueDate: calendarDateSchema, amount: z.string() }),
  issuer: invoiceDataSchema.shape.issuer,
  billTo: invoiceDataSchema.shape.billTo,
  guestName: z.string(),
  stayLabel: z.string(),
  reason: z.string(),
  // Net per charge code, then each tax: positive amounts credited.
  lines: z.array(z.object({ description: z.string(), amount: z.string() })),
  total: z.string(),
  amountInWords: z.string(),
  draftedBy: z.string(),
  approvedBy: z.string(),
  approvedAt: z.iso.datetime(),
  timeZone: z.string(),
})
export type CreditNoteData = z.infer<typeof creditNoteDataSchema>

// A statement of account, built when it is printed (not stored): per account per company for a
// period, from the opening balance (before From) through invoices, voids and receipts.
export const statementDataSchema = z.object({
  issuer: z.object({
    entityName: z.string(),
    rcNumber: z.string().nullable(),
    tin: z.string().nullable(),
  }),
  account: z.object({
    name: z.string(),
    number: z.string(),
    billingAddress: z.string().nullable(),
    contactName: z.string().nullable(),
    creditLimit: z.string(),
    termsDays: z.number().int(),
  }),
  from: calendarDateSchema,
  to: calendarDateSchema,
  issuedOn: calendarDateSchema,
  openingBalance: z.string(),
  lines: z.array(
    z.object({
      date: calendarDateSchema,
      reference: z.string(),
      detail: z.string(),
      charges: z.string().nullable(),
      payments: z.string().nullable(),
      balance: z.string(),
    }),
  ),
  closingBalance: z.string(),
  ageing: z.object({
    d0_30: z.string(),
    d31_60: z.string(),
    d61_90: z.string(),
    d90: z.string(),
    pastTerms: z.string(),
    credit: z.string(),
    total: z.string(),
  }),
  // One block per transfer account; hotels sharing one account share the block.
  payTo: z.array(payTo.extend({ hotels: z.array(z.string()) })),
  generatedLine: z.string(),
  timeZone: z.string(),
})
export type StatementData = z.infer<typeof statementDataSchema>

// The most lines a statement prints (spec: STATEMENT_TOO_LONG).
export const STATEMENT_MAX_LINES = 500
