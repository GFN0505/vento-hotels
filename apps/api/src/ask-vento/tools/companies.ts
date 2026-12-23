// Companies and travel agents (owner, 23 Dec 2026): the companies and agents that brought the most
// room nights and room revenue (before taxes) in a period, at the hotels in scope. A stay counts for
// the company or agent its reservation was booked for; each night is a room-night charge posted
// with a service date in the period (a reversed night drops out). Each part is gated as its page:
// companies as Corporate accounts (requireCorporateRead: the front desk switch and the corporate
// readers), agents as Travel agents (requireAgentRead: the guests & sales switch and the same
// readers). Naira follows the pages too: room revenue only for the city ledger's figure readers
// (seesFigures); everyone else gets room nights and bookings. An agent's commission % is the one on
// the agent; Vento doesn't keep commission owed.
import { sql } from 'drizzle-orm'
import { requireCorporateRead, seesFigures } from '../../corporate/scope.ts'
import { requireAgentRead } from '../../travel-agents/access.ts'
import { naira } from '../figures.ts'
import { type Period, type Scope, ScopeProblem } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { capped, linkTo, passes } from './common.ts'

type Top = {
  name: string
  room_nights: number
  bookings: number
  room_revenue: string
  commission: string | null
}

// One pass over the period's room-night charges at the hotels in scope, by who the booking was for.
async function topBy(
  ctx: ToolContext,
  ids: string[],
  period: Period,
  by: 'company' | 'agent',
  figures: boolean,
) {
  const who =
    by === 'company'
      ? sql`join corporate_accounts w on w.id = r.corporate_account_id`
      : sql`join travel_agents w on w.id = r.travel_agent_id`
  const commission = by === 'agent' ? sql`w.commission_percent::text` : sql`null::text`
  const result = await ctx.db.execute<Top>(sql`
    select w.name, ${commission} as commission,
      count(*) filter (where p.reverses_id is null and not exists (
        select 1 from folio_postings x where x.reverses_id = p.id))::int as room_nights,
      count(distinct r.id)::int as bookings,
      coalesce(sum(p.net), 0)::text as room_revenue
    from folio_postings p
    join folios f on f.id = p.folio_id
    join reservations r on r.id = f.reservation_id
    ${who}
    where p.organization_id = ${ctx.access.organizationId}::uuid
      and w.organization_id = ${ctx.access.organizationId}::uuid
      and p.property_id = any(${sql.param(ids)}::uuid[])
      and p.charge_code = 'room_night'
      and p.service_date between ${period.from}::date and ${period.to}::date
    group by w.id, w.name, commission
    -- Without the figures the order can't hint at revenue either.
    order by ${figures ? sql`sum(p.net)` : sql`room_nights`} desc, w.name`)
  return result.rows
}

export async function companiesAndAgents(
  ctx: ToolContext,
  scope: Scope,
  period: Period,
): Promise<ToolOutput> {
  const { access } = ctx
  const features = {
    companies: access.features.includes('front_desk'),
    agents: access.features.includes('guests_sales'),
  }
  if (!features.companies && !features.agents) {
    throw new ScopeProblem("You don't have companies and travel agents in Vento.")
  }
  const sees = {
    companies: features.companies && passes(access, requireCorporateRead),
    agents: features.agents && passes(access, requireAgentRead),
  }
  if (!sees.companies && !sees.agents) {
    throw new ScopeProblem("You don't have access to companies and travel agents.")
  }
  const ids = scope.hotels.map((h) => h.id)
  const figures = seesFigures(access)
  const none = (part: string) => `You don't have access to ${part}.`
  const [companies, agents] = await Promise.all([
    sees.companies && ids.length ? topBy(ctx, ids, period, 'company', figures) : null,
    sees.agents && ids.length ? topBy(ctx, ids, period, 'agent', figures) : null,
  ])
  const rows = (list: Top[] | null) =>
    capped(
      (list ?? []).map((r) => ({
        name: r.name,
        roomNights: r.room_nights,
        bookings: r.bookings,
        ...(figures ? { roomRevenueBeforeTaxes: naira(r.room_revenue) } : {}),
        ...(r.commission !== null ? { commissionPercent: r.commission } : {}),
      })),
    )
  const c = rows(companies)
  const a = rows(agents)
  return {
    output: {
      hotels: scope.name,
      dates: period.label,
      ...(figures ? {} : { roomRevenue: 'Not shown: the pages show you room nights, not naira.' }),
      companies: sees.companies ? { top: c.items, more: c.more } : none('corporate accounts'),
      travelAgents: sees.agents ? { top: a.items, more: a.more } : none('travel agents'),
    },
    links: [
      ...(sees.companies ? [linkTo('Open Corporate accounts', '/corporate', scope)] : []),
      ...(sees.agents ? [linkTo('Open Travel agents', '/guests/agents', scope)] : []),
    ],
  }
}
