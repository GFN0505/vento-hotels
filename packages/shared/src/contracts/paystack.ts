// Paystack at the desk (spec: docs/specs/stage-1-paystack-desk-payments.md). Behind front_desk. The
// connection belongs to a company and is read and changed through one of its hotels (as bank
// accounts); its secret key never comes back to any client. Payment requests belong to a hotel and a
// folio; the server works out the fee and the gross itself and records a payment only after
// Paystack verifies it.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { calendarDateSchema } from '../dates.ts'
import { folioLetterSchema, folioReasonSchema } from '../folios.ts'
import { idSchema } from '../ids.ts'
import { amountSchema } from '../money.ts'
import {
  deskRequestKindSchema,
  FEE_PAYERS,
  feePayerSchema,
  PAYMENT_REQUEST_KINDS,
  PAYMENT_REQUEST_STATUSES,
  PROVIDER_KINDS,
  PROVIDER_MODES,
  secretKeySchema,
} from '../paystack.ts'

export const PAYSTACK_ERROR_CODES = [
  'PAYSTACK_NOT_CONNECTED',
  'PAYSTACK_KEY_REJECTED',
  'PAYSTACK_TEST_MODE_LIVE_HOTEL',
  'PAYSTACK_UNAVAILABLE',
  'PAYSTACK_AMOUNT_TOO_SMALL',
  'PAYSTACK_AMOUNT_TOO_LARGE',
  'PAYSTACK_ONE_LINE_ONLY',
  'PAYSTACK_ALREADY_CONNECTED',
  'REQUEST_ALREADY_WAITING',
  'REQUEST_NOT_WAITING',
  'REQUEST_WAITING',
  'REQUEST_NOT_FOUND',
  'PAYSTACK_PAYMENT_NO_VOID',
  'CONNECTION_OUT_OF_ACCESS',
  'CHECK_TOO_SOON',
] as const
export type PaystackErrorCode = (typeof PAYSTACK_ERROR_CODES)[number]

const at = z.iso.datetime()
const amount = z.string()

const percentSchema = z
  .string()
  .trim()
  .regex(/^\d{1,2}(\.\d{1,4})?$/, 'Enter a percentage such as 1.5.')
  .refine((v) => Number.parseFloat(v) < 20, 'Enter a percentage under 20%.')

export const feeRateViewSchema = z.object({
  id: idSchema,
  percent: z.string(),
  flat: amount,
  flatWaivedBelow: amount,
  cap: amount,
  effectiveFrom: calendarDateSchema,
  source: z.string(),
  checkedOn: calendarDateSchema,
  // "1.5% + ₦100, ₦100 waived under ₦2,500, capped at ₦2,000"
  words: z.string(),
  inForce: z.boolean(),
})
export type FeeRateView = z.infer<typeof feeRateViewSchema>

export const paystackConnectionSchema = z.object({
  id: idSchema,
  provider: z.enum(PROVIDER_KINDS),
  mode: z.enum(PROVIDER_MODES),
  businessName: z.string(),
  keyLast4: z.string(),
  feePayer: z.enum(FEE_PAYERS),
  paysInto: z.object({ id: idSchema, label: z.string() }),
  feeRates: z.array(feeRateViewSchema),
  // Editors only: the URL to paste in Paystack.
  webhookUrl: z.string().nullable(),
  lastEventAt: at.nullable(),
  // A guest paid more than asked ("Pass fees to customers" left on in Paystack), the latest day.
  overpaidOn: calendarDateSchema.nullable(),
  // Requests still waiting: a disconnect waits for them.
  waiting: z.object({ count: z.number().int(), until: at }).nullable(),
  connectedAt: at,
  connectedByName: z.string(),
})
export type PaystackConnectionView = z.infer<typeof paystackConnectionSchema>

export const paystackCardSchema = z.object({
  // The hotel's business date: a new fee rate starts the day after it, never by the device clock.
  businessDate: calendarDateSchema,
  entityId: idSchema,
  entityName: z.string(),
  connection: paystackConnectionSchema.nullable(),
  // finance.setup, a personal sign-in and every active hotel of the company within access.
  canEdit: z.boolean(),
  // The company's active NGN accounts, for "Paystack pays into".
  bankAccounts: z.array(z.object({ id: idSchema, label: z.string() })),
  // Local and test servers only: "Connect demo Paystack".
  demoAvailable: z.boolean(),
  // Switched off for the whole server (PAYSTACK_ENABLED, decision 0056): nothing to connect.
  off: z.boolean(),
  // A hotel of the company is live: test keys are refused there.
  live: z.boolean(),
})
export type PaystackCard = z.infer<typeof paystackCardSchema>

const hotel = { propertyId: idSchema }

export const connectPaystackSchema = z.object({
  ...hotel,
  // Omitted with `demo` (local and test servers only).
  secretKey: secretKeySchema.optional(),
  demo: z.boolean().default(false),
  paysIntoBankAccountId: idSchema,
  feePayer: feePayerSchema.default('guest'),
})
export type ConnectPaystackInput = z.input<typeof connectPaystackSchema>

export const addFeeRateSchema = z.object({
  ...hotel,
  percent: percentSchema,
  flat: amountSchema,
  flatWaivedBelow: amountSchema,
  cap: amountSchema,
  effectiveFrom: calendarDateSchema,
  source: z.string().trim().min(3, 'Say where this rate comes from.').max(120),
})
export type AddFeeRateInput = z.input<typeof addFeeRateSchema>

export const paymentRequestViewSchema = z.object({
  id: idSchema,
  propertyId: idSchema,
  folioId: idSchema,
  stayId: idSchema,
  letter: folioLetterSchema,
  kind: z.enum(PAYMENT_REQUEST_KINDS),
  status: z.enum(PAYMENT_REQUEST_STATUSES),
  applied: amount,
  guestFee: amount,
  gross: amount,
  feePayer: z.enum(FEE_PAYERS),
  expiresAt: at,
  // A transfer: the one-time account as Paystack returned it.
  account: z.object({ number: z.string(), bank: z.string(), name: z.string() }).nullable(),
  // A card: the link and its QR code (an SVG made on the server).
  checkoutUrl: z.string().nullable(),
  qrSvg: z.string().nullable(),
  askedByName: z.string(),
  askedAt: at,
  stoppedByName: z.string().nullable(),
  stoppedAt: at.nullable(),
  // When it was paid: what Paystack received and what reached the folio.
  payment: z
    .object({
      id: idSchema,
      applied: amount,
      received: amount,
      differed: z.boolean(),
      late: z.boolean(),
    })
    .nullable(),
  // Check now is offered from this time (2 minutes after asking, then every 15 seconds).
  checkFrom: at,
  // Demo Paystack (local and test servers): the demo box is shown.
  demo: z.boolean(),
  hotelName: z.string(),
  roomNumber: z.string().nullable(),
  timeZone: z.string(),
  // Folio balance now (room nights post nightly, so before check-out it's often zero or credit).
  balance: amount,
  // What is left to pay on the booking: its stay total less what it has been paid, as the
  // reservation page shows it (negative when paid over). Bug report P1-1: the paid message used the
  // folio balance and said "Balance ₦0.00" with most of the stay still owed.
  stayLeft: amount,
})
export type PaymentRequestView = z.infer<typeof paymentRequestViewSchema>

export const createPaymentRequestSchema = z.object({
  idempotencyKey: z.uuidv7(),
  // The request's id, made on the device.
  id: z.uuidv7(),
  stayId: idSchema,
  letter: folioLetterSchema.default('A'),
  kind: deskRequestKindSchema,
  applied: amountSchema,
})
export type CreatePaymentRequestInput = z.input<typeof createPaymentRequestSchema>

const requestId = z.object({ id: idSchema })

export const paystackContract = {
  paystack: {
    connection: {
      get: oc.input(z.object(hotel)).output(paystackCardSchema),
      connect: oc.input(connectPaystackSchema).output(paystackCardSchema),
      changeKey: oc
        .input(z.object({ ...hotel, secretKey: secretKeySchema }))
        .output(paystackCardSchema),
      update: oc
        .input(z.object({ ...hotel, paysIntoBankAccountId: idSchema, feePayer: feePayerSchema }))
        .output(paystackCardSchema),
      rotateWebhook: oc.input(z.object(hotel)).output(paystackCardSchema),
      addFeeRate: oc.input(addFeeRateSchema).output(paystackCardSchema),
      disconnect: oc
        .input(z.object({ ...hotel, reason: folioReasonSchema }))
        .output(paystackCardSchema),
    },
  },
  paymentRequests: {
    create: oc.input(createPaymentRequestSchema).output(paymentRequestViewSchema),
    get: oc.input(requestId).output(paymentRequestViewSchema),
    stop: oc.input(requestId).output(paymentRequestViewSchema),
    check: oc.input(requestId).output(paymentRequestViewSchema),
    demo: oc
      .input(z.object({ id: idSchema, outcome: z.enum(['pay', 'pay_different', 'expire']) }))
      .output(paymentRequestViewSchema),
  },
}
