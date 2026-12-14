// Travel agents: create, edit and archive (spec: "Travel agent record"). Group-level master data
// behind the guests & sales module. Reading needs a corporate reader's permission, changing needs
// corporate.manage (as corporate accounts). Changes lock the agent row FOR NO KEY UPDATE, so a
// booking reading it FOR SHARE queues behind an archive. Every write is audited in its transaction,
// with the phone and email masked (NDPA).
import {
  type AgentDetail,
  type CreateAgentInput,
  createAgentSchema,
  maskEmail,
  maskPhone,
  type UpdateAgentInput,
  updateAgentSchema,
} from '@vento/shared'
import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { auditEvents } from '../db/schema/governance.ts'
import { travelAgents } from '../db/schema/travel-agents.ts'
import type { MoneyDb, Reader, Tx } from '../folios/context.ts'
import type { Access } from '../tenancy/access.ts'
import { requireAgentManage } from './access.ts'
import {
  agentChanged,
  agentIsArchived,
  agentNameTaken,
  agentNotFound,
  billsToAccountArchived,
} from './errors.ts'
import { agentDetail } from './read.ts'

type Agent = typeof travelAgents.$inferSelect

const FIELDS = [
  'name',
  'contactName',
  'phone',
  'email',
  'iataNumber',
  'commissionPercent',
  'notes',
  // Stage 5 brick 3 (plan ⚑ 7): the corporate account the agency pays through.
  'billsToAccountId',
] as const
type Field = (typeof FIELDS)[number]

function forAudit(field: Field, value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  if (field === 'phone') return maskPhone(value)
  if (field === 'email') return maskEmail(value)
  return value
}

const audited = (fields: Partial<Record<Field, string | null | undefined>>) =>
  Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key, forAudit(key as Field, value)]),
  )

const at = (agentId: string) => ({ entityType: 'travel_agent', entityId: agentId })

// Names are unique among active agents whatever the capitals.
async function requireNameFree(
  db: Reader,
  access: Access,
  name: string,
  exceptId?: string,
): Promise<void> {
  const [clash] = await db
    .select({ id: travelAgents.id, name: travelAgents.name })
    .from(travelAgents)
    .where(
      and(
        eq(travelAgents.organizationId, access.organizationId),
        isNull(travelAgents.archivedAt),
        sql`lower(${travelAgents.name}) = lower(${name})`,
        exceptId ? ne(travelAgents.id, exceptId) : undefined,
      ),
    )
    .limit(1)
  if (clash) throw agentNameTaken(clash)
}

// A lost race on the unique index: explain it as the pre-check would.
async function explainClash(
  db: Reader,
  access: Access,
  error: unknown,
  name: string | undefined,
  exceptId?: string,
): Promise<never> {
  if (isUniqueViolation(error) && name) await requireNameFree(db, access, name, exceptId)
  throw error
}

// A live corporate account of the group, by name for the audit ("before/after" reads as names).
async function billsToName(db: Reader, access: Access, accountId: string | null | undefined) {
  if (!accountId) return null
  const [account] = await db
    .select({ name: corporateAccounts.name, archivedAt: corporateAccounts.archivedAt })
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.id, accountId),
        eq(corporateAccounts.organizationId, access.organizationId),
      ),
    )
  return account ? { name: account.name, archived: account.archivedAt !== null } : null
}

async function requireBillsTo(db: Reader, access: Access, accountId: string | null | undefined) {
  if (!accountId) return null
  const found = await billsToName(db, access, accountId)
  if (!found || found.archived) throw billsToAccountArchived()
  return found.name
}

async function lockAgent(tx: Tx, access: Access, agentId: string): Promise<Agent> {
  const [row] = await tx
    .select()
    .from(travelAgents)
    .where(
      and(eq(travelAgents.id, agentId), eq(travelAgents.organizationId, access.organizationId)),
    )
    .for('no key update')
  if (!row) throw agentNotFound()
  return row
}

async function staleAgent(tx: Tx, access: Access, row: Agent) {
  const [event] = await tx
    .select({ name: auditEvents.actorName, at: auditEvents.createdAt })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, access.organizationId),
        eq(auditEvents.entityType, 'travel_agent'),
        eq(auditEvents.entityId, row.id),
        inArray(auditEvents.action, ['travel_agent.created', 'travel_agent.updated']),
      ),
    )
    .orderBy(desc(auditEvents.createdAt))
    .limit(1)
  return agentChanged(
    row.name,
    event ? { name: event.name?.split(' ')[0] ?? 'Someone', at: event.at } : null,
  )
}

export async function createAgent(
  db: MoneyDb,
  access: Access,
  raw: CreateAgentInput,
): Promise<AgentDetail> {
  requireAgentManage(access)
  const input = createAgentSchema.parse(raw)
  try {
    return await db.transaction(async (tx) => {
      await requireNameFree(tx, access, input.name)
      const billsTo = await requireBillsTo(tx, access, input.billsToAccountId)
      const values = {
        name: input.name,
        contactName: input.contactName ?? null,
        phone: input.phone ?? null,
        email: input.email ?? null,
        iataNumber: input.iataNumber ?? null,
        commissionPercent: input.commissionPercent ?? null,
        notes: input.notes ?? null,
        billsToAccountId: input.billsToAccountId ?? null,
      }
      const [row] = await tx
        .insert(travelAgents)
        .values({ organizationId: access.organizationId, ...values })
        .returning({ id: travelAgents.id })
      if (!row) throw new Error('travel agent insert returned nothing')
      await recordAudit(tx, access, {
        action: 'travel_agent.created',
        ...at(row.id),
        after: { ...audited(values), billsTo },
      })
      return agentDetail(tx, access, row.id)
    })
  } catch (error) {
    return explainClash(db, access, error, input.name)
  }
}

export async function updateAgent(
  db: MoneyDb,
  access: Access,
  raw: UpdateAgentInput,
): Promise<AgentDetail> {
  requireAgentManage(access)
  const input = updateAgentSchema.parse(raw)
  try {
    return await db.transaction(async (tx) => {
      const row = await lockAgent(tx, access, input.agentId)
      if (row.archivedAt) throw agentIsArchived(row.name)
      if (row.version !== input.version) throw await staleAgent(tx, access, row)
      const before: Partial<Record<Field, string | null>> = {}
      const changed: Partial<Record<Field, string | null>> = {}
      for (const field of FIELDS) {
        const value = input[field]
        if (value === undefined || value === row[field]) continue
        before[field] = row[field]
        changed[field] = value
      }
      if (Object.keys(changed).length === 0) return agentDetail(tx, access, row.id)
      if (changed.name) await requireNameFree(tx, access, changed.name, row.id)
      const billsToChanged = 'billsToAccountId' in changed
      const billsTo = billsToChanged
        ? {
            before: (await billsToName(tx, access, row.billsToAccountId))?.name ?? null,
            after: await requireBillsTo(tx, access, changed.billsToAccountId),
          }
        : null
      await tx
        .update(travelAgents)
        .set({ ...changed, name: changed.name ?? row.name, version: row.version + 1 })
        .where(eq(travelAgents.id, row.id))
      await recordAudit(tx, access, {
        action: 'travel_agent.updated',
        ...at(row.id),
        before: audited(before),
        after: {
          ...audited(changed),
          fields: Object.keys(changed),
          name: changed.name ?? row.name,
          // Booked reservations keep the commission % they were booked with.
          ...('commissionPercent' in changed ? { newBookingsOnly: true } : {}),
          // New bookings for the agent bill to this account; booked stays keep their bill-to.
          ...(billsTo ? { billsTo } : {}),
        },
      })
      return agentDetail(tx, access, row.id)
    })
  } catch (error) {
    return explainClash(db, access, error, input.name ?? undefined, input.agentId)
  }
}

// Archived, never deleted: its bookings keep it, it can't be picked any more, and its name is free.
export async function archiveAgent(
  db: MoneyDb,
  access: Access,
  input: { agentId: string },
): Promise<AgentDetail> {
  requireAgentManage(access)
  return db.transaction(async (tx) => {
    const row = await lockAgent(tx, access, input.agentId)
    if (row.archivedAt) return agentDetail(tx, access, row.id)
    await tx
      .update(travelAgents)
      .set({ archivedAt: new Date(), version: row.version + 1 })
      .where(eq(travelAgents.id, row.id))
    await recordAudit(tx, access, {
      action: 'travel_agent.archived',
      ...at(row.id),
      before: { archived: false },
      after: { archived: true, name: row.name },
    })
    return agentDetail(tx, access, row.id)
  })
}
