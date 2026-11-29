// What a `credit_limit` approval is bound to (decision 0027, spec "Approval kind credit_limit"): the
// folio named (a company Folio B, or the stay's id while that folio is still to be made at
// check-out), the balance to settle, the account, the exposure before the settlement (what it owes
// plus in-house charges elsewhere) and the reason. Any charge, payment or receipt that changes them
// asks again.
import { createHash } from 'node:crypto'
import { toAmount } from '@vento/shared'

export const creditLimitBinding = (input: {
  folioId: string
  amount: string
  accountId: string
  exposureBefore: string
  reason: string
}) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        'credit_limit',
        input.folioId,
        toAmount(input.amount),
        input.accountId,
        toAmount(input.exposureBefore),
        input.reason.trim(),
      ]),
    )
    .digest('hex')
