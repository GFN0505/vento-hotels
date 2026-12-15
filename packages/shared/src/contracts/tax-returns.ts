// Tax returns and remittances (spec: docs/specs/stage-5-tax-returns.md): Finance › Tax (a company's
// month of returns: VAT, consumption tax per state, WHT deducted per authority, WHT suffered), each
// figure's lines, Mark filed and Unfile, Record and Reverse payment, and verifying a due-day rule.
// Behind the finance switch; reading needs `tax.remit` or `ledger.view`, writing `tax.remit`, on a
// personal sign-in, with access to every hotel of the company. Nothing carries an organizationId.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { idSchema } from '../ids.ts'
import {
  fileReturnSchema,
  recordTaxPaymentSchema,
  reverseTaxPaymentSchema,
  taxLinesInputSchema,
  taxLinesSchema,
  taxMonthInputSchema,
  taxMonthViewSchema,
  unfileReturnSchema,
  verifyDueRuleSchema,
  verifyWhtRuleSchema,
} from '../tax-returns.ts'

export const TAX_ERROR_CODES = [
  'TAX_MONTH_NOT_OVER',
  'TAX_RULE_TO_VERIFY',
  'TAX_NOT_MAPPED',
  'TAX_ALREADY_FILED',
  'TAX_NOT_FILED',
  'TAX_HAS_PAYMENTS',
  'TAX_AMOUNT_REQUIRED',
  'TAX_AMOUNT_ABOVE_CAP',
  'TAX_NOTHING_TO_PAY',
  'TAX_MORE_THAN_LEFT',
  'TAX_PAID_BEFORE_MONTH',
  'TAX_MANY_ACCOUNTS',
  'SOURCE_REQUIRED',
  'TAX_NO_BANK',
  'JOURNAL_DATE_LATE',
  'TAX_PAYMENT_MATCHED',
  'TAX_PAYMENT_REVERSED',
  'TAX_RETURN_NOT_FOUND',
  // Stage 5 brick 13: a payroll remittance is the approved run's; it is never unfiled.
  'TAX_FROM_PAYROLL',
  'TAX_PAYMENT_NOT_FOUND',
  'TAX_RULE_NOT_FOUND',
  'TAX_RECEIPT_FILE',
  'TAX_RECEIPT_NOT_FOUND',
  'MONTH_LOCKED',
  'WRONG_PIN',
  'PIN_LOCKED',
  'PIN_NEEDS_RESET',
  'NEEDS_PIN',
  'PIN_SESSION_NOT_ALLOWED',
  'COMPANY_ACCESS_REQUIRED',
  'COMPANY_NOT_FOUND',
  'IDEMPOTENCY_CONFLICT',
  'FEATURE_OFF',
  'STORAGE_OFF',
] as const
export type TaxErrorCode = (typeof TAX_ERROR_CODES)[number]

const ok = z.object({ ok: z.boolean() })

export const taxReturnsContract = {
  tax: {
    month: oc.input(taxMonthInputSchema).output(taxMonthViewSchema),
    lines: oc.input(taxLinesInputSchema).output(taxLinesSchema),
    file: oc.input(fileReturnSchema).output(ok),
    unfile: oc.input(unfileReturnSchema).output(ok),
    pay: oc.input(recordTaxPaymentSchema).output(z.object({ journalNumber: z.string() })),
    reverse: oc.input(reverseTaxPaymentSchema).output(ok),
    verifyDue: oc.input(verifyDueRuleSchema).output(ok),
    verifyWht: oc.input(verifyWhtRuleSchema).output(ok),
    // A short link to a payment's receipt file (private bucket).
    receipt: oc
      .input(z.object({ paymentId: idSchema }))
      .output(
        z.object({ url: z.string(), contentType: z.string(), expiresInSeconds: z.number().int() }),
      ),
  },
}
