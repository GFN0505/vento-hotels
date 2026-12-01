// Corporate accounts (spec: docs/specs/stage-1-city-ledger.md): the fields, what an account pays
// for and how that becomes a stay's routing, the account number, and the credit meter's words.
// Money is a decimal string; every sum goes through `dec` and rounds once with `toAmount`.
import { z } from 'zod'
import { rcNumberSchema, tinSchema } from './company-ids.ts'
import { emailField, phoneField } from './guests.ts'
import { amountSchema, dec, toAmount } from './money.ts'

// What an account pays for by default; copied to each stay's routing at booking.
export const PAYS_FOR = ['room_nights', 'everything', 'nothing'] as const
export type PaysFor = (typeof PAYS_FOR)[number]
export const paysForSchema = z.enum(PAYS_FOR)
export const PAYS_FOR_LABELS: Record<PaysFor, string> = {
  room_nights: 'Room nights',
  everything: 'Everything',
  nothing: 'Nothing (rates only)',
}
// "Pays for room nights" in a sentence.
export const PAYS_FOR_WORDS: Record<PaysFor, string> = {
  room_nights: 'pays for room nights',
  everything: 'pays for everything',
  nothing: 'rates only',
}

// What Folio B pays on a stay (replaces brick 10's "Room nights to").
export const ROUTINGS = ['none', 'room_nights', 'everything'] as const
export type Routing = (typeof ROUTINGS)[number]
export const routingSchema = z.enum(ROUTINGS)
export const ROUTING_LABELS: Record<Routing, string> = {
  none: 'Nothing',
  room_nights: 'Room nights',
  everything: 'Everything',
}

export function routingFor(paysFor: PaysFor): Routing {
  return paysFor === 'nothing' ? 'none' : paysFor
}

// Room nights (and their meal allocation lines) go to Folio B with either routing but none.
export const roomNightsLetter = (routing: Routing): 'A' | 'B' => (routing === 'none' ? 'A' : 'B')
// Where a stay's routed charges go: Folio B, or the group's master folio (Folio M of the group's
// first stay) when its reservation has one (brick 14, decision 0038).
export const routedLetter = (routing: Routing, masterFolio: boolean): 'A' | 'B' | 'M' =>
  routing === 'none' ? 'A' : masterFolio ? 'M' : 'B'

// Why routing changed while the guest is in house (pills).
export const ROUTING_REASONS = ['Company confirmed', 'Guest request', 'Booked wrong'] as const
// Why a settlement goes over the limit (pills).
export const CREDIT_REASONS = [
  'Company confirmed payment',
  'Long-standing account',
  'Other',
] as const

// "CL-0001": given in order per group, never reused, the payment reference.
export function formatAccountNumber(number: number): string {
  return `CL-${String(number).padStart(4, '0')}`
}

// "CL-0001", "cl 1", "CL0001" → 1; anything else → null.
export function parseAccountNumber(text: string): number | null {
  const match = /\bCL[\s-]?0*(\d{1,6})\b/i.exec(text)
  return match ? Number(match[1]) : null
}

export const MAX_CREDIT_LIMIT = '999999999999.99'
export const MAX_PAYMENT_TERMS_DAYS = 120
export const DEFAULT_PAYMENT_TERMS_DAYS = 30
// The meter turns amber at this share of the limit (a fixed rule, spec).
export const NEAR_LIMIT_PERCENT = 80

export type CreditStatus = 'rates_only' | 'within' | 'near' | 'over'
export const creditStatusSchema = z.enum(['rates_only', 'within', 'near', 'over'])
export const CREDIT_STATUS_LABELS: Record<CreditStatus, string> = {
  rates_only: 'Rates only',
  within: 'Within limit',
  near: 'Near the limit',
  over: 'Over limit',
}

// Credit status from exposure and limit: no limit = rates only; over = exposure above the limit.
export function creditStatus(exposure: string, limit: string): CreditStatus {
  const max = dec(limit)
  if (max.lessThanOrEqualTo(0)) return 'rates_only'
  const used = dec(exposure)
  if (used.greaterThan(max)) return 'over'
  if (used.times(100).greaterThanOrEqualTo(max.times(NEAR_LIMIT_PERCENT))) return 'near'
  return 'within'
}

// The meter's fill, 0–100 (whole percent, capped), for a limit above ₦0.00.
export function creditUsedPercent(exposure: string, limit: string): number {
  const max = dec(limit)
  if (max.lessThanOrEqualTo(0)) return 0
  const percent = dec(exposure).times(100).dividedBy(max)
  if (percent.lessThanOrEqualTo(0)) return 0
  return Math.min(100, percent.floor().toNumber())
}

// What is left of the limit (negative when over).
export const creditLeft = (exposure: string, limit: string) => toAmount(dec(limit).minus(exposure))

// --- Field rules -------------------------------------------------------------------------------------

export const corporateNameSchema = z
  .string()
  .trim()
  .min(2, 'Enter the company name')
  .max(120, 'Use 120 characters or fewer')

const optionalText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, message)
    .transform((value) => (value === '' ? undefined : value))

export const billingAddressSchema = optionalText(200, 'Use 200 characters or fewer')
export const contactNameSchema = optionalText(80, 'Use 80 characters or fewer')

export const creditLimitSchema = amountSchema
  .refine((value) => !value.startsWith('-'), 'Enter ₦0.00 or more.')
  .refine((value) => dec(value).lessThanOrEqualTo(MAX_CREDIT_LIMIT), 'That limit is too large.')

export const paymentTermsSchema = z
  .number()
  .int('Use whole days')
  .min(0, 'Use 0 to 120 days')
  .max(MAX_PAYMENT_TERMS_DAYS, 'Use 0 to 120 days')

export const accountReasonSchema = z
  .string()
  .trim()
  .min(5, 'Say why, in a few words')
  .max(200, 'Use 200 characters or fewer')

export const lpoNumberSchema = z.string().trim().max(30, 'Use 30 characters or fewer')

// The account's details as typed in the account sheet (credit and terms are set apart, by finance).
export const accountFieldsSchema = z.object({
  name: corporateNameSchema,
  tin: tinSchema.optional(),
  rcNumber: rcNumberSchema.optional(),
  billingAddress: billingAddressSchema.optional(),
  contactName: contactNameSchema.optional(),
  contactPhone: phoneField.optional(),
  billingEmail: emailField.optional(),
  paysFor: paysForSchema.default('room_nights'),
})
export type AccountFields = z.infer<typeof accountFieldsSchema>
export type AccountFieldsInput = z.input<typeof accountFieldsSchema>
