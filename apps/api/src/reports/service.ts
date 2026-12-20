// reports.get (spec: docs/specs/stage-1-reports.md): one procedure for every report. The readers,
// the hotel and the dates are checked first (context.ts); then the report's own reads build the
// generic view. Reads only: nothing here writes, except the register's export (register.ts).
import { type ReportInput, type ReportView, reportInputSchema } from '@vento/shared'
import type { Database } from '../db/client.ts'
import { accountDetail } from '../ledger/account-detail.ts'
import { profitAndLoss } from '../ledger/pnl.ts'
import { trialBalance } from '../ledger/trial-balance.ts'
import type { Access } from '../tenancy/access.ts'
import { bankReconciliation } from './bank-reconciliation.ts'
import { flash, revenue, taxSummary } from './closes.ts'
import { type Body, datesOf, reportHotel, viewOf } from './context.ts'
import { discounts, noShows } from './control.ts'
import { leaveBalance } from './leave-balance.ts'
import { ageing, deposits, shifts } from './money.ts'
import { payables } from './payables.ts'
import { registerBody } from './register.ts'
import { stayReport } from './stays.ts'
import { stockVariance } from './stock-variance.ts'
import { taxReturnReport } from './tax-return.ts'

type Db = Pick<Database, 'select' | 'execute' | 'transaction'>

export async function getReport(db: Db, access: Access, raw: ReportInput): Promise<ReportView> {
  const input = reportInputSchema.parse(raw)
  const hotel = await reportHotel(db, access, input)
  const dates = await datesOf(db, access.organizationId, hotel, input)
  const foreignOnly = input.report === 'register' && (input.foreignOnly ?? false)
  const body: Body = await (() => {
    switch (input.report) {
      case 'flash':
        return flash(db, access, hotel, dates)
      case 'revenue':
        return revenue(db, access, hotel, dates)
      case 'tax':
        return taxSummary(db, access, hotel, dates)
      case 'arrivals':
      case 'departures':
      case 'in_house':
        return stayReport(db, access, hotel, input.report, dates)
      case 'register':
        return registerBody(db, access, hotel, dates, foreignOnly)
      case 'no_shows':
        return noShows(db, access, hotel, dates)
      case 'discounts':
        return discounts(db, access, hotel, dates)
      case 'shifts':
        return shifts(db, access, hotel, dates)
      case 'deposits':
        return deposits(db, access, hotel)
      case 'ageing':
        return ageing(db, access, hotel)
      case 'payables':
        return payables(db, access, hotel, dates.date as string)
      case 'trial_balance':
        return trialBalance(db, access, hotel, (dates.from as string).slice(0, 7))
      case 'profit_and_loss':
        return profitAndLoss(
          db,
          access,
          hotel,
          (dates.from as string).slice(0, 7),
          input.companyWide ?? false,
        )
      case 'account_detail':
        return accountDetail(db, access, hotel, (dates.from as string).slice(0, 7), input.accountId)
      case 'bank_reconciliation':
        return bankReconciliation(
          db,
          access,
          hotel,
          (dates.from as string).slice(0, 7),
          input.bankAccountId,
        )
      case 'stock_variance':
        return stockVariance(db, access, hotel, dates.from as string, dates.to as string)
      case 'leave_balance':
        return leaveBalance(db, access, hotel, dates.date as string)
      case 'tax_return':
        return taxReturnReport(
          db,
          access,
          hotel,
          (dates.from as string).slice(0, 7),
          input.taxReturn,
        )
    }
  })()
  return viewOf(input.report, hotel, dates, body, { foreignOnly })
}
