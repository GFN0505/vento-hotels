// Bank reconciliation (spec: docs/specs/stage-5-bank-reconciliation.md): Finance › Bank (company
// bank accounts, a month's reconciliation, the closing balance, Sign off) and Matching › Money out
// (debits matched to bill payments and petty cash top-ups, or posted as bank charges). Behind the
// finance switch; `bank.reconcile` on a personal sign-in; access to every hotel of the account's
// company. Nothing carries an organizationId: the server takes it from the session.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import {
  bankAccountsSchema,
  chargeOptionsSchema,
  debitCandidateSchema,
  debitLineViewSchema,
  matchDebitSchema,
  postChargeSchema,
  reconciliationViewSchema,
  setClosingSchema,
  signOffSchema,
  undoDebitSchema,
} from '../bank.ts'
import { idSchema } from '../ids.ts'
import { pageSchema } from '../pagination.ts'

export const BANK_ERROR_CODES = [
  'BANK_ACCOUNT_NOT_FOUND',
  'BANK_NOT_MAPPED',
  'BANK_FOREIGN',
  'BANK_NO_STATEMENT',
  'BANK_CLOSING_MISSING',
  'BANK_DIFFERENCE',
  'BANK_LINES_WAITING',
  'BANK_EARLIER_MONTH',
  'BANK_MONTH_NOT_OVER',
  'BANK_MONTH_SIGNED',
  'BANK_ALREADY_SIGNED',
  'BANK_RECORD_NOT_FOUND',
  'BANK_RECORD_TAKEN',
  'BANK_LINE_TAKEN',
  'BANK_AMOUNTS_DIFFER',
  'BANK_WRONG_ACCOUNT',
  'BANK_LINE_LATE',
  'OUT_OF_WINDOW_REASON_REQUIRED',
  'LINE_NOT_FOUND',
  'NOT_MATCHED',
  'WRONG_PIN',
  'PIN_LOCKED',
  'PIN_NEEDS_RESET',
  'NEEDS_PIN',
  'PIN_SESSION_NOT_ALLOWED',
  'COMPANY_ACCESS_REQUIRED',
  'IDEMPOTENCY_CONFLICT',
  'FEATURE_OFF',
] as const
export type BankErrorCode = (typeof BANK_ERROR_CODES)[number]

const page = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
}
const search = z.string().trim().max(60).optional()
const ok = z.object({ ok: z.boolean() })

export const bankContract = {
  bank: {
    accounts: oc.input(z.object({})).output(bankAccountsSchema),
    reconciliation: oc
      .input(
        z.object({
          bankAccountId: idSchema,
          month: z
            .string()
            .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
            .optional(),
        }),
      )
      .output(reconciliationViewSchema),
    setClosing: oc.input(setClosingSchema).output(reconciliationViewSchema),
    signOff: oc.input(signOffSchema).output(reconciliationViewSchema),
    moneyOut: {
      list: oc
        .input(
          z.object({
            propertyId: idSchema,
            // Waiting: not matched or posted yet. Done: matched or posted.
            state: z.enum(['waiting', 'done']).default('waiting'),
            ...page,
            search,
          }),
        )
        .output(pageSchema(debitLineViewSchema)),
      candidates: oc
        .input(z.object({ propertyId: idSchema, lineId: idSchema, search }))
        .output(z.object({ items: z.array(debitCandidateSchema) })),
      chargeOptions: oc
        .input(z.object({ propertyId: idSchema, lineId: idSchema }))
        .output(chargeOptionsSchema),
      match: oc.input(matchDebitSchema).output(ok),
      charge: oc.input(postChargeSchema).output(z.object({ journalNumber: z.string() })),
      // Unmatch a matched debit, or reverse a posted bank charge (both with a reason).
      undo: oc.input(undoDebitSchema).output(ok),
    },
  },
}
