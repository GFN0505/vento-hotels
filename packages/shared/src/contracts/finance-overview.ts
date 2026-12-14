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

const profitFiguresSchema = z.object({
  moneyIn: amountSchema,
  moneyOut: amountSchema,
  // Negative for a loss.
  profit: amountSchema,
})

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
    })
    .nullable(),
  cash: z
    .object({
      // Ledger balance of the bank accounts as of the period's end, per company. `balance` null:
      // not available, because the company has a hotel outside the member's access.
      bank: z
        .object({
          companies: z.array(
            z.object({ entityId: idSchema, name: z.string(), balance: amountSchema.nullable() }),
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
