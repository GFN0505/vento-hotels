// Guest profiles across the group (Stage 4 brick 9, spec: docs/specs/stage-4-guest-profiles.md):
// the Guests list, a profile with its stays, preferences and notes, VIP and Blacklisted, merging two
// duplicates, and the one rule that matches an incoming booking to a profile.
import { z } from 'zod'
import { calendarDateSchema } from './dates.ts'
import { guestCorrectionsSchema } from './guests.ts'
import { idSchema } from './ids.ts'
import { pageQuerySchema, pageSchema } from './pagination.ts'

export const PREFERENCES_MAX = 20
export const NOTE_MAX = 1000
export const BLACKLIST_REASON_MIN = 5
export const BLACKLIST_REASON_MAX = 500
// Possible duplicates are worked through in batches; more than this waits for the next look.
export const DUPLICATE_PAIRS_MAX = 100

export const preferenceSchema = z
  .string()
  .trim()
  .min(1, 'Enter a preference')
  .max(40, 'Use 40 characters or fewer')

export const preferencesSchema = z
  .array(preferenceSchema)
  .max(PREFERENCES_MAX, `Keep it to ${PREFERENCES_MAX} preferences`)
  .refine(
    (list) => new Set(list.map((p) => p.toLowerCase())).size === list.length,
    'That preference is already on the list',
  )

export const noteBodySchema = z
  .string()
  .trim()
  .min(1, 'Write the note')
  .max(NOTE_MAX, `Use ${NOTE_MAX.toLocaleString('en-GB')} characters or fewer`)

export const blacklistReasonSchema = z
  .string()
  .trim()
  .min(BLACKLIST_REASON_MIN, 'Say why, in a few words')
  .max(BLACKLIST_REASON_MAX, `Use ${BLACKLIST_REASON_MAX} characters or fewer`)

export const GUEST_LIST_FILTERS = ['all', 'vip', 'blacklisted'] as const
export const guestListFilterSchema = z.enum(GUEST_LIST_FILTERS)
export type GuestListFilter = z.infer<typeof guestListFilterSchema>

export const guestListInputSchema = pageQuerySchema.extend({
  q: z.string().trim().max(120).optional(),
  filter: guestListFilterSchema.default('all'),
})
export type GuestListInput = z.input<typeof guestListInputSchema>

const lastStaySchema = z.object({
  hotelName: z.string(),
  arrival: calendarDateSchema,
  departure: calendarDateSchema,
})

// One row of the list: contact details masked (NDPA 2023), the last stay and the stays count only
// at hotels the member may read.
export const guestListRowSchema = z.object({
  id: idSchema,
  title: z.string().nullable(),
  firstName: z.string(),
  lastName: z.string(),
  maskedPhone: z.string().nullable(),
  maskedEmail: z.string().nullable(),
  nationality: z.string().nullable(),
  vip: z.boolean(),
  blacklisted: z.boolean(),
  // The latest stay that happened and how many (bookings still to come aren't counted).
  lastStay: lastStaySchema.nullable(),
  stays: z.number().int(),
})
export type GuestListRow = z.infer<typeof guestListRowSchema>
export const guestListSchema = pageSchema(guestListRowSchema)

// Why two active profiles may be one person.
export const DUPLICATE_REASONS = ['phone', 'email', 'name'] as const
export type DuplicateReason = (typeof DUPLICATE_REASONS)[number]
export const DUPLICATE_REASON_LABELS: Record<DuplicateReason, string> = {
  phone: 'Same phone',
  email: 'Same email',
  name: 'Same name and nationality',
}

export const duplicatePairSchema = z.object({
  a: guestListRowSchema,
  b: guestListRowSchema,
  reasons: z.array(z.enum(DUPLICATE_REASONS)),
})
export type DuplicatePair = z.infer<typeof duplicatePairSchema>
export const duplicatePairsSchema = z.object({
  items: z.array(duplicatePairSchema),
  // True when there were more than DUPLICATE_PAIRS_MAX pairs.
  more: z.boolean(),
})

export const RESERVATION_STATUS_FOR_STAYS = [
  'tentative',
  'confirmed',
  'checked_in',
  'checked_out',
  'cancelled',
  'no_show',
] as const

export const guestStayRowSchema = z.object({
  reservationId: idSchema,
  number: z.string(),
  propertyId: idSchema,
  hotelName: z.string(),
  arrival: calendarDateSchema,
  departure: calendarDateSchema,
  roomTypes: z.string(),
  status: z.enum(RESERVATION_STATUS_FOR_STAYS),
  // NGN: the folio's charges once checked in, the quoted total before.
  total: z.string(),
})
export type GuestStayRow = z.infer<typeof guestStayRowSchema>
export const guestStaysInputSchema = pageQuerySchema.extend({ id: idSchema })
export const guestStaysSchema = pageSchema(guestStayRowSchema)

export const guestNoteSchema = z.object({
  id: idSchema,
  body: z.string(),
  byName: z.string(),
  at: z.iso.datetime(),
  mine: z.boolean(),
})
export type GuestNote = z.infer<typeof guestNoteSchema>

export const blacklistEventSchema = z.object({
  action: z.enum(['blacklisted', 'lifted']),
  reason: z.string(),
  byName: z.string(),
  at: z.iso.datetime(),
})
export type BlacklistEvent = z.infer<typeof blacklistEventSchema>

export const guestProfileSchema = z.object({
  id: idSchema,
  // The id that was asked for when it was merged into this one: the page replaces its address.
  mergedFromId: idSchema.nullable(),
  title: z.string().nullable(),
  firstName: z.string(),
  lastName: z.string(),
  maskedPhone: z.string().nullable(),
  maskedEmail: z.string().nullable(),
  nationality: z.string().nullable(),
  // The earlier of the profile's creation and its first stay.
  since: z.iso.datetime(),
  vip: z.boolean(),
  preferences: z.array(z.string()),
  // The reason is shown to everyone who opens the profile: it's a safety warning.
  blacklist: z.object({ reason: z.string(), at: z.iso.datetime() }).nullable(),
  blacklistHistory: z.array(blacklistEventSchema),
  // "ID on file" with the masked number, for people who see it at check-in.
  idOnFile: z.object({ type: z.string(), masked: z.string() }).nullable(),
  notes: z.array(guestNoteSchema),
  // Stays that happened (checked in or out, not bookings still to come) at the hotels the member
  // may read, and what was spent on them, in NGN.
  stays: z.number().int(),
  spent: z.string(),
  can: z.object({
    edit: z.boolean(),
    blacklist: z.boolean(),
    merge: z.boolean(),
    showContact: z.boolean(),
  }),
})
export type GuestProfile = z.infer<typeof guestProfileSchema>

export const guestIdInputSchema = z.object({ id: idSchema })

export const guestContactSchema = z.object({
  phone: z.string().nullable(),
  email: z.string().nullable(),
})

export const updateGuestInputSchema = z.object({
  id: idSchema,
  corrections: guestCorrectionsSchema,
})
export const setVipInputSchema = z.object({ id: idSchema, vip: z.boolean() })
export const setPreferencesInputSchema = z.object({ id: idSchema, preferences: preferencesSchema })
export const addNoteInputSchema = z.object({ id: idSchema, body: noteBodySchema })
export const archiveNoteInputSchema = z.object({ noteId: idSchema })
export const blacklistInputSchema = z.object({ id: idSchema, reason: blacklistReasonSchema })

// Merge: which profile's value each field keeps.
export const MERGE_FIELDS = ['title', 'names', 'phone', 'email', 'nationality'] as const
export type MergeField = (typeof MERGE_FIELDS)[number]
export const mergeChoiceSchema = z.enum(['kept', 'other'])
export const mergeGuestsInputSchema = z
  .object({
    keptId: idSchema,
    otherId: idSchema,
    fields: z.object({
      title: mergeChoiceSchema.default('kept'),
      names: mergeChoiceSchema.default('kept'),
      phone: mergeChoiceSchema.default('kept'),
      email: mergeChoiceSchema.default('kept'),
      nationality: mergeChoiceSchema.default('kept'),
    }),
  })
  .refine((v) => v.keptId !== v.otherId, {
    message: "A profile can't be merged into itself.",
    path: ['otherId'],
  })
export type MergeGuestsInput = z.input<typeof mergeGuestsInputSchema>

// One side of the compare view: the values a field choice keeps, masked.
export const mergeSideSchema = guestListRowSchema.extend({
  since: z.iso.datetime(),
  preferences: z.array(z.string()),
  blacklistReason: z.string().nullable(),
  idOnFile: z.boolean(),
  notes: z.number().int(),
  spent: z.string(),
})
export type MergeSide = z.infer<typeof mergeSideSchema>
export const mergeCompareSchema = z.object({ a: mergeSideSchema, b: mergeSideSchema })
export const mergeCompareInputSchema = z.object({ a: idSchema, b: idSchema })
export const mergeResultSchema = z.object({ id: idSchema })

// Block blacklisted guests, per hotel (the GM's switch).
export const blacklistBlockInputSchema = z.object({ propertyId: idSchema })
export const setBlacklistBlockInputSchema = z.object({ propertyId: idSchema, on: z.boolean() })
export const blacklistBlockSchema = z.object({ on: z.boolean(), canSet: z.boolean() })

export function blacklistedBookingMessage(hotelName: string): string {
  return `Blacklisted guests can't be booked at ${hotelName}. Ask the GM to lift it.`
}

// The matching rule's name test (first name and last name each): case, accents and spaces don't
// count, so "Nwókó" matches "nwoko" and "Da Silva" matches "DaSilva"; hyphens and other letters
// still do.
export function sameName(a: string, b: string): boolean {
  const plain = (value: string) =>
    value.normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, '').toLowerCase()
  return plain(a) === plain(b)
}
