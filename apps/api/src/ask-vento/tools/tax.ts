// Tax owed (owner, 23 Dec 2026): each return the Tax page shows for a month (VAT, consumption tax by
// state, service charge, WHT and the rest), per company: what is due, filed or paid, what is left
// and the due date, from the same getTaxMonth. Gated as that page is (requireTaxRead: the finance
// switch, a personal sign-in and tax.remit or ledger.view). Returns are per company, so only the
// companies of the hotels in scope that the person sees whole (as the Tax page lists them).
import { readableCompanies, requireTaxRead } from '../../tax/context.ts'
import { getTaxMonth } from '../../tax/month.ts'
import { naira } from '../figures.ts'
import { type Period, type Scope, ScopeProblem } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { capped, guard, inBatches, linkTo } from './common.ts'

export async function taxOwed(ctx: ToolContext, scope: Scope, period: Period): Promise<ToolOutput> {
  const { access, db } = ctx
  if (!access.features.includes('finance')) throw new ScopeProblem("You don't have tax in Vento.")
  guard(access, 'tax', requireTaxRead)
  const inScope = new Set(scope.hotels.map((h) => h.entityId))
  const companies = (await readableCompanies(db, access)).filter((c) => inScope.has(c.id))
  if (companies.length === 0) {
    throw new ScopeProblem(
      "Tax returns are per company, and you don't see every hotel of the company these hotels belong to.",
    )
  }
  const month = period.to.slice(0, 7)
  const views = await inBatches(companies, (c) =>
    getTaxMonth(db, access, { entityId: c.id, month }),
  )
  const list = capped(
    views.map((v) => {
      const returns = capped(
        v.returns.map((r) => ({
          return: r.label,
          paidTo: r.authority,
          status: r.statusWords,
          due: r.due?.date ?? null,
          amount: naira(r.filed?.figures.toPay ?? r.live.toPay),
          asFiled: r.filed !== null,
          paid: naira(r.paid),
          left: naira(r.left),
        })),
      )
      return {
        company: v.company.name,
        month: v.month,
        // The month asked for runs past the company's latest business date: the latest one instead.
        ...(v.month !== month ? { askedFor: month } : {}),
        ...(v.preGoLive ? { beforeGoLive: true } : {}),
        returns: returns.items,
        moreReturns: returns.more,
      }
    }),
  )
  return {
    output: {
      month,
      // A return is the company's, every hotel in it, even when one hotel was asked about.
      covers: 'Each return covers the whole company, all its hotels.',
      companies: list.items,
      moreCompanies: list.more,
    },
    links: [linkTo('Open Tax', '/finance/tax', scope)],
  }
}
