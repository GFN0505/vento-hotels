// The ledger (spec: docs/specs/stage-5-chart-of-accounts.md): each company's chart of accounts, its
// mapping, journals and months. Behind the finance feature. Reading needs `ledger.view` and access to
// every active hotel of the company; the chart, mapping and opening balances need `ledger.setup`;
// journals `journal.post` and an approval by someone else; locking `period.lock`, reopening the
// owner alone. No input carries an organizationId.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { calendarDateSchema } from '../dates.ts'
import { idSchema } from '../ids.ts'
import {
  ACCOUNT_ROLES,
  accountTypeSchema,
  journalDraftSchema,
  journalSourceSchema,
  journalStatusSchema,
  LEDGER_REASON_MIN,
  ledgerAccountFieldsSchema,
  ledgerDepartmentSchema,
  MAPPING_KINDS,
  mappingKindSchema,
  monthSchema,
  PERIOD_STATUSES,
} from '../ledger.ts'
import { pageQuerySchema, pageSchema } from '../pagination.ts'
import { approverSchema } from './approvals.ts'

// `data.code` on errors from these procedures, so the web app can react.
export const LEDGER_ERROR_CODES = [
  'FEATURE_OFF',
  'COMPANY_NOT_FOUND',
  'COMPANY_ACCESS_REQUIRED',
  'ACCOUNT_CONTROLLED', // Stage 5 brick 6: a payables control account in a manual journal
  'PERSONAL_SIGN_IN',
  'ACCOUNT_NOT_FOUND',
  'ACCOUNT_NUMBER_TAKEN',
  'ACCOUNT_NAME_TAKEN',
  'ACCOUNT_ARCHIVED',
  'ACCOUNT_SYSTEM', // a system account can't be archived or retyped
  'ACCOUNT_HAS_LINES', // its type can't change
  'ACCOUNT_MAPPED', // archive refused while items post to it
  'ACCOUNT_CHANGED', // data: { byName, at }
  'MAPPING_TYPE',
  'MAPPING_ITEM_NOT_FOUND',
  'JOURNAL_NOT_FOUND',
  'JOURNAL_NOT_DRAFT',
  'JOURNAL_CHANGED',
  'JOURNAL_UNBALANCED', // data: { difference }
  'JOURNAL_DATE_LATE', // data: { latest }
  'JOURNAL_ALREADY_REVERSED', // data: { number }
  'JOURNAL_NOT_POSTED',
  'HOTEL_NOT_OF_COMPANY',
  'MONTH_LOCKED', // data: { month }
  'MONTH_ORDER', // data: { month }
  'MONTH_PENDING', // data: { count }
  'MONTH_FUTURE',
  'OWNER_ONLY',
  'NUMBERING_MISSING',
  'SELF_APPROVAL',
  'APPROVER_NOT_ELIGIBLE',
  'APPROVER_REQUIRED', // decision 0041: anyone but the owner picks who approves
] as const
export type LedgerErrorCode = (typeof LEDGER_ERROR_CODES)[number]

const entityInput = z.object({ entityId: idSchema })

export const ledgerCompanySchema = z.object({
  id: idSchema,
  name: z.string(),
  // The company's invoice prefix (KHL): its journals' numbers use it; null until it is set.
  prefix: z.string().nullable(),
  hotels: z.array(z.object({ id: idSchema, name: z.string(), businessDate: calendarDateSchema })),
  // The latest business date of its hotels: no journal is dated after it.
  latestDate: calendarDateSchema,
  // The latest locked month, if any (YYYY-MM).
  lockedThrough: monthSchema.nullable(),
  accounts: z.number().int(),
  // Items not mapped to an account (posting would use Suspense).
  unmapped: z.number().int(),
  waiting: z.number().int(),
  // Stage 5 brick 2: what the night audit journals left in Suspense (the credit balance; a debit
  // balance is negative), the distinct items behind it still not mapped, and whether they are all
  // charge codes ("map 2 charge codes") or not ("map 3 items").
  suspense: z.object({
    balance: z.string(),
    items: z.number().int(),
    chargeCodesOnly: z.boolean(),
  }),
})
export type LedgerCompany = z.infer<typeof ledgerCompanySchema>

export const ledgerOverviewSchema = z.object({
  companies: z.array(ledgerCompanySchema),
  can: z.object({
    setup: z.boolean(),
    post: z.boolean(),
    lock: z.boolean(),
    reopen: z.boolean(),
  }),
})
export type LedgerOverview = z.infer<typeof ledgerOverviewSchema>

// --- Accounts --------------------------------------------------------------------------------------

export const ledgerAccountSchema = z.object({
  id: idSchema,
  entityId: idSchema,
  number: z.string(),
  name: z.string(),
  type: accountTypeSchema,
  department: ledgerDepartmentSchema.nullable(),
  role: z.enum(ACCOUNT_ROLES).nullable(),
  archived: z.boolean(),
  // Lines posted to it (its type is then fixed), and items mapped to it.
  hasLines: z.boolean(),
  mapped: z.number().int(),
  version: z.number().int(),
})
export type LedgerAccount = z.infer<typeof ledgerAccountSchema>

export const listLedgerAccountsSchema = pageQuerySchema.extend({
  entityId: idSchema,
  segment: z.enum(['active', 'archived']).default('active'),
  q: z.string().trim().max(80).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).default(100),
})
export type ListLedgerAccountsInput = z.input<typeof listLedgerAccountsSchema>

export const createLedgerAccountSchema = ledgerAccountFieldsSchema.extend({ entityId: idSchema })
export type CreateLedgerAccountInput = z.input<typeof createLedgerAccountSchema>
export const updateLedgerAccountSchema = ledgerAccountFieldsSchema
  .omit({ number: true })
  .extend({ id: idSchema, version: z.number().int().min(1) })
export type UpdateLedgerAccountInput = z.input<typeof updateLedgerAccountSchema>

// --- Mapping ---------------------------------------------------------------------------------------

export const mappingRowSchema = z.object({
  kind: mappingKindSchema,
  // The item's key: a charge code, a tax id, "{hotelId}:{method}", a bank account or terminal id;
  // empty for the city ledger and deposits.
  key: z.string(),
  label: z.string(),
  hotelName: z.string().nullable(),
  account: z
    .object({ id: idSchema, number: z.string(), name: z.string(), archived: z.boolean() })
    .nullable(),
})
export type MappingRow = z.infer<typeof mappingRowSchema>

export const mappingListSchema = z.object({
  items: z.array(mappingRowSchema),
  unmapped: z.number().int(),
})
export type MappingList = z.infer<typeof mappingListSchema>

export const setMappingSchema = z.object({
  entityId: idSchema,
  kind: z.enum(MAPPING_KINDS),
  key: z.string().max(80),
  accountId: idSchema,
})
export type SetMappingInput = z.input<typeof setMappingSchema>

// --- Journals --------------------------------------------------------------------------------------

export const journalRowSchema = z.object({
  id: idSchema,
  // Null until posted.
  number: z.string().nullable(),
  date: calendarDateSchema,
  source: journalSourceSchema,
  memo: z.string(),
  // Total debits.
  amount: z.string(),
  status: journalStatusSchema,
  draftedByName: z.string(),
  // Who it waits for, or who approved it.
  approverName: z.string().nullable(),
  reversedByNumber: z.string().nullable(),
})
export type JournalRow = z.infer<typeof journalRowSchema>

export const listJournalsSchema = pageQuerySchema.extend({
  entityId: idSchema,
  source: journalSourceSchema.optional(),
  status: journalStatusSchema.optional(),
})
export type ListJournalsInput = z.input<typeof listJournalsSchema>

export const journalLineSchema = z.object({
  id: idSchema,
  accountId: idSchema,
  accountNumber: z.string(),
  accountName: z.string(),
  accountArchived: z.boolean(),
  propertyId: idSchema.nullable(),
  hotelName: z.string().nullable(),
  department: ledgerDepartmentSchema.nullable(),
  debit: z.string(),
  credit: z.string(),
  memo: z.string().nullable(),
})
export type JournalLine = z.infer<typeof journalLineSchema>

export const journalDetailSchema = journalRowSchema.extend({
  entityId: idSchema,
  companyName: z.string(),
  // A night audit journal's hotel and the business date it closes (Stage 5 brick 2); else null.
  hotelName: z.string().nullable(),
  businessDate: calendarDateSchema.nullable(),
  lines: z.array(journalLineSchema),
  totals: z.object({ debit: z.string(), credit: z.string(), balanced: z.boolean() }),
  version: z.number().int(),
  // A reversal names what it reverses and why; a reversed journal names its reversal.
  reverses: z.object({ id: idSchema, number: z.string().nullable() }).nullable(),
  reversedBy: z.object({ id: idSchema, number: z.string().nullable() }).nullable(),
  reason: z.string().nullable(),
  approval: z
    .object({
      id: idSchema,
      status: z.string(),
      approverName: z.string().nullable(),
      expiresAt: z.iso.datetime(),
    })
    .nullable(),
  // The last answer that sent it back to draft.
  rejected: z.object({ byName: z.string(), comment: z.string(), at: z.iso.datetime() }).nullable(),
  postedAt: z.iso.datetime().nullable(),
  draftedAt: z.iso.datetime(),
  can: z.object({
    edit: z.boolean(),
    submit: z.boolean(),
    discard: z.boolean(),
    reverse: z.boolean(),
  }),
})
export type JournalDetail = z.infer<typeof journalDetailSchema>

export const draftJournalSchema = journalDraftSchema.extend({
  entityId: idSchema,
  // A double tap or a retry returns the same draft.
  idempotencyKey: z.uuidv7(),
})
export type DraftJournalInput = z.input<typeof draftJournalSchema>
export const updateJournalSchema = journalDraftSchema.extend({
  id: idSchema,
  version: z.number().int().min(1),
})
export type UpdateJournalInput = z.input<typeof updateJournalSchema>

export const submitJournalSchema = z.object({
  id: idSchema,
  // Not sent by the owner, whose journal posts at once (decision 0041).
  approverMemberId: idSchema.optional(),
  idempotencyKey: z.uuidv7(),
})
export type SubmitJournalInput = z.input<typeof submitJournalSchema>

const reason = z
  .string()
  .trim()
  .min(LEDGER_REASON_MIN, 'Say why')
  .max(500, 'Use 500 characters or fewer')

export const reverseJournalSchema = z.object({
  id: idSchema,
  date: calendarDateSchema,
  reason,
  approverMemberId: idSchema.optional(),
  idempotencyKey: z.uuidv7(),
})
export type ReverseJournalInput = z.input<typeof reverseJournalSchema>

export const journalApproversSchema = z.object({
  approvers: z.array(approverSchema),
  withoutPin: z.array(z.string()),
})
export type JournalApprovers = z.infer<typeof journalApproversSchema>

// --- Months ----------------------------------------------------------------------------------------

export const monthRowSchema = z.object({
  month: monthSchema,
  status: z.enum(PERIOD_STATUSES),
  journals: z.number().int(),
  waiting: z.number().int(),
  lockedByName: z.string().nullable(),
  lockedAt: z.iso.datetime().nullable(),
  reopenedByName: z.string().nullable(),
  reopenedAt: z.iso.datetime().nullable(),
  reopenReason: z.string().nullable(),
})
export type MonthRow = z.infer<typeof monthRowSchema>

export const monthListSchema = z.object({ items: z.array(monthRowSchema) })
export type MonthList = z.infer<typeof monthListSchema>

export const lockMonthSchema = z.object({ entityId: idSchema, month: monthSchema })
export const reopenMonthSchema = lockMonthSchema.extend({ reason })
export type ReopenMonthInput = z.input<typeof reopenMonthSchema>

export const ledgerContract = {
  ledger: {
    overview: oc.input(z.object({})).output(ledgerOverviewSchema),
    accounts: oc.input(listLedgerAccountsSchema).output(pageSchema(ledgerAccountSchema)),
    createAccount: oc.input(createLedgerAccountSchema).output(ledgerAccountSchema),
    updateAccount: oc.input(updateLedgerAccountSchema).output(ledgerAccountSchema),
    archiveAccount: oc
      .input(z.object({ id: idSchema, version: z.number().int().min(1) }))
      .output(ledgerAccountSchema),
    mappings: oc.input(entityInput).output(mappingListSchema),
    setMapping: oc.input(setMappingSchema).output(mappingRowSchema),
    journals: oc.input(listJournalsSchema).output(pageSchema(journalRowSchema)),
    journal: oc.input(z.object({ id: idSchema })).output(journalDetailSchema),
    draftJournal: oc.input(draftJournalSchema).output(journalDetailSchema),
    updateJournal: oc.input(updateJournalSchema).output(journalDetailSchema),
    discardJournal: oc
      .input(z.object({ id: idSchema, version: z.number().int().min(1) }))
      .output(journalDetailSchema),
    // With the journal, its drafter is left out (nobody approves a journal they drafted).
    approvers: oc
      .input(entityInput.extend({ journalId: idSchema.optional() }))
      .output(journalApproversSchema),
    submitJournal: oc.input(submitJournalSchema).output(journalDetailSchema),
    reverseJournal: oc.input(reverseJournalSchema).output(journalDetailSchema),
    months: oc.input(entityInput).output(monthListSchema),
    lockMonth: oc.input(lockMonthSchema).output(monthRowSchema),
    reopenMonth: oc.input(reopenMonthSchema).output(monthRowSchema),
  },
}
