// Reading a travel agent inside a booking: FOR SHARE in the booking's transaction (at the corporate
// account's step 2e, before any inventory lock, so it queues behind an archive's lock and never
// beside it), or without a lock for Room & rate and the quote. Another group's id is "not found";
// an archived agent can't be picked. Booking with an agent needs the guests & sales module.
import { and, eq, ne, notInArray, sql } from 'drizzle-orm'
import { reservations } from '../db/schema/reservations.ts'
import { travelAgentPlans, travelAgents } from '../db/schema/travel-agents.ts'
import type { Reader, Tx } from '../folios/context.ts'
import { type Access, requireFeature } from '../tenancy/access.ts'
import { agentArchivedForBooking, agentNotFound, referenceTaken } from './errors.ts'

export type AgentRow = typeof travelAgents.$inferSelect

type Scope = Pick<Access, 'organizationId' | 'features'>

export async function shareActiveAgent(tx: Tx, access: Scope, agentId: string): Promise<AgentRow> {
  requireFeature(access, 'guests_sales')
  const [row] = await tx
    .select()
    .from(travelAgents)
    .where(
      and(eq(travelAgents.id, agentId), eq(travelAgents.organizationId, access.organizationId)),
    )
    .for('share')
  if (!row) throw agentNotFound()
  if (row.archivedAt) throw agentArchivedForBooking(row.name)
  return row
}

export async function bookingAgent(db: Reader, access: Scope, agentId: string): Promise<AgentRow> {
  requireFeature(access, 'guests_sales')
  const [row] = await db
    .select()
    .from(travelAgents)
    .where(
      and(eq(travelAgents.id, agentId), eq(travelAgents.organizationId, access.organizationId)),
    )
  if (!row) throw agentNotFound()
  if (row.archivedAt) throw agentArchivedForBooking(row.name)
  return row
}

// The agent's linked plans at one hotel.
export async function agentPlanIds(
  db: Reader,
  organizationId: string,
  agentId: string,
  propertyId: string,
): Promise<Set<string>> {
  const rows = await db
    .select({ id: travelAgentPlans.ratePlanId })
    .from(travelAgentPlans)
    .where(
      and(
        eq(travelAgentPlans.organizationId, organizationId),
        eq(travelAgentPlans.agentId, agentId),
        eq(travelAgentPlans.propertyId, propertyId),
      ),
    )
  return new Set(rows.map((row) => row.id))
}

// The agent's reference is once per agent and hotel among active bookings (the unique index is the
// last line; this answers with the booking's number). `exceptId`: the booking itself.
export async function requireReferenceFree(
  db: Reader,
  scope: { organizationId: string; propertyId: string },
  agentId: string,
  reference: string,
  exceptId?: string,
): Promise<void> {
  const [clash] = await db
    .select({ id: reservations.id, number: reservations.number })
    .from(reservations)
    .where(
      and(
        eq(reservations.organizationId, scope.organizationId),
        eq(reservations.propertyId, scope.propertyId),
        eq(reservations.travelAgentId, agentId),
        sql`lower(${reservations.agentReference}) = lower(${reference})`,
        notInArray(reservations.status, ['cancelled', 'no_show']),
        exceptId ? ne(reservations.id, exceptId) : undefined,
      ),
    )
    .limit(1)
  if (clash) throw referenceTaken(reference, clash)
}

// What a booking's audit events say about its agent: id, name and the agency's reference.
export async function agentOnBooking(
  db: Reader,
  reservation: {
    organizationId: string
    travelAgentId: string | null
    agentReference: string | null
  },
): Promise<{ id: string; name: string; reference: string | null } | null> {
  if (!reservation.travelAgentId) return null
  const [row] = await db
    .select({ id: travelAgents.id, name: travelAgents.name })
    .from(travelAgents)
    .where(
      and(
        eq(travelAgents.organizationId, reservation.organizationId),
        eq(travelAgents.id, reservation.travelAgentId),
      ),
    )
  return row ? { ...row, reference: reservation.agentReference } : null
}
