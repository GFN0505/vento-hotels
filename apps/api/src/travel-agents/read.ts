// Reading travel agents (spec: "Agent page", "Property scoping"): agents are group data every reader
// sees; their linked plans, bookings and totals cover only the hotels the member may read.
import {
  type AgentBookings,
  type AgentBookingsInput,
  type AgentDetail,
  type AgentList,
  type AgentSearchItem,
  agentBookingsInputSchema,
  formatAccountNumber,
  type ListAgentsInput,
  listAgentsSchema,
  maskPhone,
  pageOffset,
} from '@vento/shared'
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lte,
  type SQL,
  sql,
} from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { ratePlans } from '../db/schema/rates.ts'
import { guests, reservations, stays } from '../db/schema/reservations.ts'
import { properties } from '../db/schema/tenancy.ts'
import { travelAgentPlans, travelAgents } from '../db/schema/travel-agents.ts'
import type { Reader } from '../folios/context.ts'
import { takeReveal } from '../privacy/reveal-limit.ts'
import { type Access, can, requireListableHotel, scopeToProperties } from '../tenancy/access.ts'
import { requireAgentRead } from './access.ts'
import { agentNotFound } from './errors.ts'

const likeOf = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

const inOrganization = (access: Access) => eq(travelAgents.organizationId, access.organizationId)

// --- List --------------------------------------------------------------------------------------------

export async function listAgents(
  db: Reader,
  access: Access,
  raw: ListAgentsInput,
): Promise<AgentList> {
  requireAgentRead(access)
  const input = listAgentsSchema.parse(raw)
  const where = and(
    inOrganization(access),
    input.segment === 'archived'
      ? isNotNull(travelAgents.archivedAt)
      : isNull(travelAgents.archivedAt),
    input.q ? ilike(travelAgents.name, likeOf(input.q)) : undefined,
  )
  // Counted at the member's hotels only.
  const plansAt = db
    .select({ n: count() })
    .from(travelAgentPlans)
    .where(
      and(
        eq(travelAgentPlans.agentId, travelAgents.id),
        scopeToProperties(access, travelAgentPlans.propertyId),
      ),
    )
  const bookingsAt = db
    .select({ n: count() })
    .from(reservations)
    .where(
      and(
        eq(reservations.travelAgentId, travelAgents.id),
        scopeToProperties(access, reservations.propertyId),
      ),
    )
  const [rows, [total], [active]] = await Promise.all([
    db
      .select({
        id: travelAgents.id,
        name: travelAgents.name,
        contactName: travelAgents.contactName,
        phone: travelAgents.phone,
        commissionPercent: travelAgents.commissionPercent,
        archivedAt: travelAgents.archivedAt,
        linkedPlans: sql<number>`(${plansAt})`.mapWith(Number),
        bookings: sql<number>`(${bookingsAt})`.mapWith(Number),
      })
      .from(travelAgents)
      .where(where)
      .orderBy(asc(sql`lower(${travelAgents.name})`), asc(travelAgents.id))
      .limit(input.pageSize)
      .offset(pageOffset(input)),
    db.select({ value: count() }).from(travelAgents).where(where),
    db
      .select({ value: count() })
      .from(travelAgents)
      .where(and(inOrganization(access), isNull(travelAgents.archivedAt))),
  ])
  return {
    items: rows.map(({ archivedAt, phone, ...row }) => ({
      ...row,
      maskedPhone: phone ? maskPhone(phone) : null,
      archived: archivedAt !== null,
    })),
    page: input.page,
    pageSize: input.pageSize,
    total: total?.value ?? 0,
    none: (active?.value ?? 0) === 0,
    can: { create: can(access, 'corporate.manage') },
  }
}

// --- Search (the agent picker) ----------------------------------------------------------------------

export async function searchAgents(
  db: Reader,
  access: Access,
  input: { q: string; propertyId?: string | undefined },
): Promise<{ items: AgentSearchItem[] }> {
  requireAgentRead(access)
  if (input.propertyId) await requireListableHotel(db, access, input.propertyId)
  const q = input.q.trim()
  const rows = await db
    .select({
      id: travelAgents.id,
      name: travelAgents.name,
      commissionPercent: travelAgents.commissionPercent,
    })
    .from(travelAgents)
    .where(
      and(
        inOrganization(access),
        isNull(travelAgents.archivedAt),
        q ? ilike(travelAgents.name, likeOf(q)) : undefined,
      ),
    )
    .orderBy(asc(sql`lower(${travelAgents.name})`))
    .limit(20)
  const ids = rows.map((row) => row.id)
  const links =
    ids.length && input.propertyId
      ? await db
          .select({ agentId: travelAgentPlans.agentId, ratePlanId: travelAgentPlans.ratePlanId })
          .from(travelAgentPlans)
          .where(
            and(
              eq(travelAgentPlans.organizationId, access.organizationId),
              eq(travelAgentPlans.propertyId, input.propertyId),
              inArray(travelAgentPlans.agentId, ids),
            ),
          )
      : []
  return {
    items: rows.map((row) => ({
      ...row,
      ratePlanIds: links.filter((l) => l.agentId === row.id).map((l) => l.ratePlanId),
    })),
  }
}

// --- One agent -----------------------------------------------------------------------------------------

// Also used inside the writes' transactions, after the change.
export async function agentDetail(
  db: Reader,
  access: Access,
  agentId: string,
): Promise<AgentDetail> {
  const [row] = await db
    .select()
    .from(travelAgents)
    .where(and(eq(travelAgents.id, agentId), inOrganization(access)))
  if (!row) throw agentNotFound()
  const linked = await db
    .select({
      ratePlanId: ratePlans.id,
      planName: ratePlans.name,
      planArchivedAt: ratePlans.archivedAt,
      propertyId: properties.id,
      hotelName: properties.name,
    })
    .from(travelAgentPlans)
    .innerJoin(ratePlans, eq(ratePlans.id, travelAgentPlans.ratePlanId))
    .innerJoin(properties, eq(properties.id, travelAgentPlans.propertyId))
    .where(
      and(
        eq(travelAgentPlans.organizationId, access.organizationId),
        eq(travelAgentPlans.agentId, row.id),
        isNull(properties.archivedAt),
        scopeToProperties(access, travelAgentPlans.propertyId),
      ),
    )
    .orderBy(asc(properties.name), asc(ratePlans.sortOrder), asc(ratePlans.name))
  const archived = row.archivedAt !== null
  const [billsTo] = row.billsToAccountId
    ? await db
        .select({
          id: corporateAccounts.id,
          number: corporateAccounts.number,
          name: corporateAccounts.name,
        })
        .from(corporateAccounts)
        .where(eq(corporateAccounts.id, row.billsToAccountId))
    : []
  return {
    id: row.id,
    name: row.name,
    contactName: row.contactName,
    maskedPhone: row.phone ? maskPhone(row.phone) : null,
    email: row.email,
    iataNumber: row.iataNumber,
    commissionPercent: row.commissionPercent,
    notes: row.notes,
    archived,
    version: row.version,
    linkedPlans: linked.map(({ planArchivedAt, ...plan }) => ({
      ...plan,
      planArchived: planArchivedAt !== null,
    })),
    billsTo: billsTo
      ? { id: billsTo.id, number: formatAccountNumber(billsTo.number), name: billsTo.name }
      : null,
    can: {
      edit: can(access, 'corporate.manage') && !archived,
      book: can(access, 'reservation.manage') && !archived,
    },
  }
}

export async function getAgent(
  db: Reader,
  access: Access,
  input: { agentId: string },
): Promise<AgentDetail> {
  requireAgentRead(access)
  return agentDetail(db, access, input.agentId)
}

// Show (D45): the agency's full phone for anyone who reads agents (they are group data, like the
// agent). Each look is audited, never the value, and never cached.
export async function agentContact(
  db: Pick<Database, 'select' | 'insert' | 'delete'>,
  access: Access,
  input: { agentId: string },
  resHeaders?: Headers,
): Promise<{ phone: string | null }> {
  requireAgentRead(access)
  // Counted after the permission check: a refused permission doesn't use up a try.
  await takeReveal(db, access)
  const [agent] = await db
    .select({ id: travelAgents.id, name: travelAgents.name, phone: travelAgents.phone })
    .from(travelAgents)
    .where(and(eq(travelAgents.id, input.agentId), inOrganization(access)))
  if (!agent) throw agentNotFound()
  await recordAudit(db, access, {
    action: 'travel_agent.contact_viewed',
    entityType: 'travel_agent',
    entityId: agent.id,
    after: { name: agent.name, phone: agent.phone ? maskPhone(agent.phone) : null },
  })
  resHeaders?.set('cache-control', 'no-store')
  return { phone: agent.phone }
}

// --- The agent's bookings --------------------------------------------------------------------------

export async function agentBookings(
  db: Reader,
  access: Access,
  raw: AgentBookingsInput,
): Promise<AgentBookings> {
  requireAgentRead(access)
  const input = agentBookingsInputSchema.parse(raw)
  const [agent] = await db
    .select({ id: travelAgents.id })
    .from(travelAgents)
    .where(and(eq(travelAgents.id, input.agentId), inOrganization(access)))
  if (!agent) throw agentNotFound()
  if (input.propertyId) await requireListableHotel(db, access, input.propertyId)
  const where = and(
    eq(reservations.organizationId, access.organizationId),
    eq(reservations.travelAgentId, agent.id),
    scopeToProperties(access, reservations.propertyId),
    input.propertyId ? eq(reservations.propertyId, input.propertyId) : undefined,
    input.status ? eq(reservations.status, input.status) : undefined,
    input.arrivalFrom ? gte(reservations.arrival, input.arrivalFrom) : undefined,
    input.arrivalTo ? lte(reservations.arrival, input.arrivalTo) : undefined,
  ) as SQL
  const [rows, [totals]] = await Promise.all([
    db
      .select({
        id: reservations.id,
        number: reservations.number,
        firstName: guests.firstName,
        lastName: guests.lastName,
        propertyName: properties.name,
        arrival: reservations.arrival,
        departure: reservations.departure,
        status: reservations.status,
        reference: reservations.agentReference,
        total: reservations.quotedTotal,
      })
      .from(reservations)
      .innerJoin(guests, eq(guests.id, reservations.guestId))
      .innerJoin(properties, eq(properties.id, reservations.propertyId))
      .where(where)
      .orderBy(desc(reservations.bookedAt), desc(reservations.id))
      .limit(input.pageSize)
      .offset(pageOffset(input)),
    // One pass for the count and the room nights (cancelled and no-show stays left out).
    db
      .select({
        bookings: sql<number>`count(distinct ${reservations.id})`.mapWith(Number),
        roomNights:
          sql<number>`coalesce(sum(case when ${stays.status} in ('cancelled', 'no_show') then 0 else ${stays.departure} - ${stays.arrival} end), 0)`.mapWith(
            Number,
          ),
      })
      .from(reservations)
      .leftJoin(stays, eq(stays.reservationId, reservations.id))
      .where(where),
  ])
  const bookings = totals?.bookings ?? 0
  return {
    items: rows.map(({ firstName, lastName, ...row }) => ({
      ...row,
      guestName: `${firstName} ${lastName}`,
    })),
    page: input.page,
    pageSize: input.pageSize,
    total: bookings,
    totals: { bookings, roomNights: totals?.roomNights ?? 0 },
  }
}
