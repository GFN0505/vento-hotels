// The minimal group-wide guest (spec: stage-1-availability-and-reservations.md, "Guest step"): title,
// names, phone (E.164) or email, nationality. One record across the group; ID, address and the
// foreign national details are taken at check-in (brick 8); merging duplicates is Stage 4.
import { z } from 'zod'

export const GUEST_TITLES = [
  'Mr',
  'Mrs',
  'Ms',
  'Miss',
  'Dr',
  'Prof',
  'Chief',
  'Alhaji',
  'Alhaja',
  'Engr',
  'Barr',
] as const

export const PHONE_MESSAGE =
  'Enter the phone number with its country code, e.g. +44 7700 900123, or a Nigerian number starting 0.'
export const CONTACT_MESSAGE = 'Enter a phone number or an email, so the hotel can reach the guest.'

// Calling codes of one or two digits; everything else is three (ITU E.164 assignments).
const ONE = new Set(['1', '7'])
const TWO = new Set([
  '20',
  '27',
  '30',
  '31',
  '32',
  '33',
  '34',
  '36',
  '39',
  '40',
  '41',
  '43',
  '44',
  '45',
  '46',
  '47',
  '48',
  '49',
  '51',
  '52',
  '53',
  '54',
  '55',
  '56',
  '57',
  '58',
  '60',
  '61',
  '62',
  '63',
  '64',
  '65',
  '66',
  '81',
  '82',
  '84',
  '86',
  '90',
  '91',
  '92',
  '93',
  '94',
  '95',
  '98',
])

function callingCode(digits: string): string {
  if (ONE.has(digits.slice(0, 1))) return digits.slice(0, 1)
  if (TWO.has(digits.slice(0, 2))) return digits.slice(0, 2)
  return digits.slice(0, 3)
}

// A phone as typed → E.164, or null when it can't be one. "0803 456 4567" → "+2348034564567";
// "+44 7700 900123" → "+447700900123". No country library: a Nigerian number starting 0 is the
// one local form accepted, everything else needs its country code.
export function normalizePhone(input: string): string | null {
  const trimmed = input.trim()
  const plus = trimmed.startsWith('+') || trimmed.startsWith('00')
  const digits = trimmed.replace(/\D/g, '')
  if (!plus && /^0[789]\d{9}$/.test(digits)) return `+234${digits.slice(1)}`
  if (!plus && /^234[789]\d{9}$/.test(digits)) return `+${digits}`
  if (!plus) return null
  const international = trimmed.startsWith('00') ? digits.slice(2) : digits
  if (!/^[1-9]\d{7,14}$/.test(international)) return null
  return `+${international}`
}

function split(e164: string): { code: string; national: string } {
  const digits = e164.replace(/\D/g, '')
  const code = callingCode(digits)
  return { code, national: digits.slice(code.length) }
}

// "+234 803 456 4567", "+44 7700 900123".
export function formatPhone(e164: string): string {
  const { code, national } = split(e164)
  if (code === '234' && national.length === 10) {
    return `+234 ${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`
  }
  return `+${code} ${national.slice(0, 4)} ${national.slice(4)}`.trim()
}

// Phone search (privacy gaps, NDPA 2023): only the whole number or its last 7 or more digits,
// never any part of it, so a masked number can't be worked out by searching a digit at a time.
// Spaces, dashes, brackets and the +234 or 0 prefix are ignored. Returns the digits the stored
// number must end with, or null when the text isn't a phone search.
export const PHONE_SEARCH_MIN_DIGITS = 7
export const PHONE_SEARCH_HELP =
  'Search a phone by the whole number or its last 7 digits or more, or an email by the whole address.'
export function phoneSearchKey(text: string): string | null {
  const trimmed = text.trim()
  if (!/^[\d\s+\-().]+$/.test(trimmed)) return null
  const digits = trimmed.replace(/\D/g, '')
  // "0803 456 4567" is +234 803 456 4567 and "00 44…" is +44…: their national part ends the stored
  // number. Any other 0 is a digit of the number ("0900123", the last 7 of +44 7700 900123).
  const key = digits.startsWith('00')
    ? digits.slice(2)
    : /^0\d{10}$/.test(digits)
      ? digits.slice(1)
      : digits
  return key.length >= PHONE_SEARCH_MIN_DIGITS ? key : null
}

// Email search (privacy gaps): only a whole address, ignoring capitals, so part of a masked email
// ("s•••@example.com") can't be worked out a letter at a time. Returns the lower-case address, or
// null when the text isn't one.
export function emailSearchKey(text: string): string | null {
  const trimmed = text.trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) ? trimmed : null
}

// "+234 803 ••• 4567": enough to tell two guests apart in a list, not enough to read out.
export function maskPhone(e164: string): string {
  const { code, national } = split(e164)
  return `+${code} ${national.slice(0, 3)} ••• ${national.slice(-4)}`
}

// "s•••@example.com": enough to recognise, not enough to use.
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@')
  return `${local.slice(0, 1)}•••@${domain}`
}

const nameField = (label: string) =>
  z.string().trim().min(1, `Enter the ${label}`).max(60, 'Use 60 characters or fewer')

export const phoneField = z
  .string()
  .trim()
  .max(30)
  .transform((value, ctx) => {
    if (value === '') return undefined
    const phone = normalizePhone(value)
    if (!phone) {
      ctx.addIssue({ code: 'custom', message: PHONE_MESSAGE })
      return z.NEVER
    }
    return phone
  })

export const emailField = z
  .string()
  .trim()
  .max(254)
  .transform((value) => (value === '' ? undefined : value))
  .pipe(z.email('Enter an email like name@example.com').toLowerCase().optional())

const titleField = z
  .string()
  .trim()
  .max(20, 'Use 20 characters or fewer')
  .transform((value) => (value === '' ? undefined : value))

export const nationalitySchema = z.string().regex(/^[A-Z]{2}$/, 'Choose a nationality')

const guestShape = {
  title: titleField.optional(),
  firstName: nameField('first name'),
  lastName: nameField('last name'),
  phone: phoneField.optional(),
  email: emailField.optional(),
  // Not given unless someone chose it: check-in asks for it (B6).
  nationality: nationalitySchema.nullable().default(null),
}

const hasContact = (guest: { phone?: string | undefined; email?: string | undefined }) =>
  Boolean(guest.phone || guest.email)

// The fields without the contact rule: a guest booked from a WhatsApp chat, whose number the
// server takes from the conversation (the device only has it masked, D45).
export const chatGuestFieldsSchema = z.object(guestShape)

export const guestFieldsSchema = z
  .object(guestShape)
  .refine(hasContact, { message: CONTACT_MESSAGE, path: ['phone'] })
export type GuestFields = z.infer<typeof guestFieldsSchema>
export type GuestFieldsInput = z.input<typeof guestFieldsSchema>

// Corrections to a picked guest: only what the agent typed. Contact details are never sent to the
// device in full (NDPA 2023), so an empty field keeps what the record holds.
export const guestCorrectionsSchema = z.object({
  title: titleField.optional(),
  firstName: nameField('first name').optional(),
  lastName: nameField('last name').optional(),
  phone: phoneField.optional(),
  email: emailField.optional(),
  nationality: nationalitySchema.optional(),
})
export type GuestCorrections = z.infer<typeof guestCorrectionsSchema>

export const guestSearchInputSchema = z.object({
  q: z.string().trim().min(3, 'Type at least 3 characters').max(120),
})

export const guestMatchSchema = z.object({
  id: z.string(),
  title: z.string().nullable(),
  firstName: z.string(),
  lastName: z.string(),
  // Masked only (NDPA 2023): full contact details stay on the server. The agent confirms them with
  // the guest and types any change as a correction.
  maskedPhone: z.string().nullable(),
  maskedEmail: z.string().nullable(),
  // Null: not given yet (booked online); check-in asks.
  nationality: z.string().nullable(),
  // Stage 4 brick 9: the blacklist's reason, shown as a warning wherever the guest is picked.
  blacklistReason: z.string().nullable(),
})
export type GuestMatch = z.infer<typeof guestMatchSchema>

export function guestName(guest: { firstName: string; lastName: string }): string {
  return `${guest.firstName} ${guest.lastName}`
}
