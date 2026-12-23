// Finance overview (spec: docs/specs/stage-5-finance-home.md): the money at a glance for one hotel
// or All hotels the member may see. Read only, behind the finance feature. The overview needs
// `ledger.view` or `pnl.view` (a GM reads their own hotels); each section is null when the member
// can't read it. No input carries an organizationId.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { calendarDateSchema } from '../dates.ts'
import { idSchema } from '../ids.ts'
import { monthSchema } from '../ledger.ts'
import { amountSchema } from '../money.ts'
import type { Permission } from '../permissions.ts'

// Who may open the overview at all; the sections then check their own readers.
export const FINANCE_OVERVIEW_READERS: readonly Permission[] = ['ledger.view', 'pnl.view']

export const financeOverviewInputSchema = z.object({
  // Null: every hotel the member may see.
  propertyId: idSchema.nullable(),
})
export type FinanceOverviewInput = z.infer<typeof financeOverviewInputSchema>

const rangeSchema = z.object({
  month: monthSchema,
  from: calendarDateSchema,
  to: calendarDateSchema,
})

// Earned and incurred (accrual), not cash received or paid. Shown as Sales and Costs.
const profitFiguresSchema = z.object({
  moneyIn: amountSchema,
  moneyOut: amountSchema,
  // Negative for a loss.
  profit: amountSchema,
})

// The standard chart's wage accounts (HOTEL_CHART: Salaries and wages, Employer pension). Until
// payroll posts, wages reach the books only by a manual journal; with none in the period the
// overview says profit is before wages.
export const WAGE_ACCOUNT_NUMBERS: readonly string[] = ['6010', '6020']

export const financeOverviewSchema = z.object({
  propertyId: idSchema.nullable(),
  currency: z.literal('NGN'),
  // The hotels counted, for names and drill-downs.
  hotels: z.array(z.object({ id: idSchema, name: z.string(), entityId: idSchema })),
  // Their companies; `wholeCompany` when every active hotel of it is within the member's access
  // (the P&L report's company total, and the bank balance, need that).
  companies: z.array(z.object({ id: idSchema, name: z.string(), wholeCompany: z.boolean() })),
  period: rangeSchema.extend({
    // Before the first night audit of the month: last month in full.
    wholeMonth: z.boolean(),
    // The same days of the month before (the whole month when `wholeMonth`).
    previous: rangeSchema,
  }),
  profitAndLoss: z
    .object({
      current: profitFiguresSchema,
      previous: profitFiguresSchema,
      // Any posted income or expense line in the period ("Nothing in the books…" when false).
      posted: z.boolean(),
      // Any in the comparison period: with none, there is nothing to compare against (go-live).
      previousPosted: z.boolean(),
      // The first date any journal in scope is posted on (opening balances included): the books
      // start there, so a comparison before it says so rather than "nothing" (fix brief D14:
      // Analytics compares with the old system's figures from before go-live, the books can't).
      booksStart: calendarDateSchema.nullable(),
      // Income held in Suspense in the period (unmapped charge codes), not in Sales: the net credit
      // of the period's Suspense lines in scope, if any. `entityId`: the company holding most of it,
      // for the link to its mapping.
      suspense: z.object({ amount: amountSchema, entityId: idSchema }).nullable(),
      // Opening-balance journals on income or expense accounts dated in the month: left out of
      // these figures but in the P&L report they open, so the overview says so.
      openingLeftOut: z.boolean(),
      // Costs the data shows are missing, so profit isn't read as final: no wages posted in the
      // period; food and drink sales with no cost of food or drink against them.
      missing: z.object({ wages: z.boolean(), costOfSales: z.boolean() }),
    })
    .nullable(),
  cash: z
    .object({
      // Ledger balance of the bank accounts per company, every posted journal to the company's
      // current business date (bank payments, charges and remittances post on their own date, not
      // at night audit). `balance` null: not available, because the company has a hotel outside
      // the member's access.
      bank: z
        .object({
          companies: z.array(
            z.object({
              entityId: idSchema,
              name: z.string(),
              balance: amountSchema.nullable(),
              // The last day of the latest month every mapped bank account the balance reads (active,
              // or archived with money in its ledger account) is signed off (Finance › Bank); null
              // when any has no signed month.
              reconciledTo: calendarDateSchema.nullable(),
              // The company's business date the balance runs to; null when not available.
              asOf: calendarDateSchema.nullable(),
            }),
          ),
          // Of the companies available.
          total: amountSchema,
        })
        .nullable(),
      // Now; `floats` = how many of the hotels have petty cash set up.
      pettyCash: z.object({ balance: amountSchema, floats: z.number().int() }).nullable(),
    })
    .nullable(),
  owedToUs: z.object({ total: amountSchema, overdue: amountSchema }).nullable(),
  weOwe: z
    .object({
      total: amountSchema,
      dueThisWeek: amountSchema,
      overdue: amountSchema,
      // The calendar date the Bills page counts due dates from.
      today: calendarDateSchema,
    })
    .nullable(),
})
export type FinanceOverview = z.infer<typeof financeOverviewSchema>

export const financeOverviewContract = {
  finance: {
    overview: oc.input(financeOverviewInputSchema).output(financeOverviewSchema),
  },
}
