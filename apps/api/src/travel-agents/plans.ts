// Linking a hotel's plan to travel agents (spec: "Linking plans"), from the plan's Who can book it.
// Only a plan for linked accounts and agents (`corporate_only`) can be linked, so the booking site,
// channels and the assistant, which never sell those, never sell an agent's plan either. The call
// sets the plan's active agents to the list given; links to archived agents stay as they are.
// Removing a link affects future bookings only.
import { type SetPlanAgentsInput, setPlanAgentsSchema } from '@vento/shared'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { ratePlans } from '../db/schema/rates.ts'
import { travelAgentPlans, travelAgents } from '../db/schema/travel-agents.ts'
import type { MoneyDb } from '../folios/context.ts'
import type { Access } from '../tenancy/access.ts'
import { hotelNotFound } from '../tenancy/errors.ts'
import { requireAgentManage } from './access.ts'
import { agentArchivedForBooking, agentNotFound, planNotLinkable } from './errors.ts'

type Named = { id: string; name: string }

export async function setPlanAgents(
  db: MoneyDb,
  access: Access,
  raw: SetPlanAgentsInput,
): Promise<{ agents: Named[] }> {
  requireAgentManage(access)
  const input = setPlanAgentsSchema.parse(raw)
  const wanted = [...new Set(input.agentIds)].sort()
  return db.transaction(async (tx) => {
    // Two saves of one plan's agents queue here, so each reads the other's result.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`plan-agents:${input.ratePlanId}`}, 0))`,
    )
    const [plan] = await tx
      .select({
        id: ratePlans.id,
        name: ratePlans.name,
        propertyId: ratePlans.propertyId,
        bookableBy: ratePlans.bookableBy,
        archivedAt: ratePlans.archivedAt,
      })
      .from(ratePlans)
      .where(
        and(
          eq(ratePlans.id, input.ratePlanId),
          eq(ratePlans.organizationId, access.organizationId),
        ),
      )
    if (!plan || !(access.allProperties || access.propertyIds.includes(plan.propertyId))) {
      throw hotelNotFound()
    }
    if (plan.bookableBy !== 'corporate_only' || plan.archivedAt) throw planNotLinkable()
    // The agents asked for, FOR SHARE in id order so an archive can't slip in before the link.
    const picked = wanted.length
      ? await tx
          .select({
            id: travelAgents.id,
            name: travelAgents.name,
            archivedAt: travelAgents.archivedAt,
          })
          .from(travelAgents)
          .where(
            and(
              eq(travelAgents.organizationId, access.organizationId),
              inArray(travelAgents.id, wanted),
            ),
          )
          .orderBy(asc(travelAgents.id))
          .for('share')
      : []
    if (picked.length !== wanted.length) throw agentNotFound()
    const archived = picked.find((agent) => agent.archivedAt)
    if (archived) throw agentArchivedForBooking(archived.name)
    const before = await tx
      .select({ id: travelAgents.id, name: travelAgents.name, linkId: travelAgentPlans.id })
      .from(travelAgentPlans)
      .innerJoin(travelAgents, eq(travelAgents.id, travelAgentPlans.agentId))
      .where(
        and(
          eq(travelAgentPlans.organizationId, access.organizationId),
          eq(travelAgentPlans.ratePlanId, plan.id),
          isNull(travelAgents.archivedAt),
        ),
      )
      .orderBy(asc(travelAgents.name))
    const gone = before.filter((link) => !wanted.includes(link.id))
    const added = picked.filter((agent) => !before.some((link) => link.id === agent.id))
    if (gone.length === 0 && added.length === 0) {
      return { agents: before.map(({ id, name }) => ({ id, name })) }
    }
    if (gone.length) {
      await tx.delete(travelAgentPlans).where(
        inArray(
          travelAgentPlans.id,
          gone.map((link) => link.linkId),
        ),
      )
    }
    if (added.length) {
      await tx.insert(travelAgentPlans).values(
        added.map((agent) => ({
          organizationId: access.organizationId,
          agentId: agent.id,
          propertyId: plan.propertyId,
          ratePlanId: plan.id,
        })),
      )
    }
    const after = [...before.filter((link) => wanted.includes(link.id)), ...added]
      .map(({ id, name }) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name))
    await recordAudit(tx, access, {
      action: 'rate_plan.agents_linked',
      entityType: 'rate_plan',
      entityId: plan.id,
      propertyId: plan.propertyId,
      before: { agents: before.map(({ id, name }) => ({ id, name })) },
      after: { planName: plan.name, agents: after, futureBookingsOnly: gone.length > 0 },
    })
    return { agents: after }
  })
}
