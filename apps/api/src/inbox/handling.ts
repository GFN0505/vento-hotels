// Who is handling a chat (spec: "Handling"): Take over sets it to me (taking it from someone else
// needs the confirm, sent back as `from`), Hand back clears it, Assign picks a member who can answer
// chats at that hotel. Each change is an audit event; opening a chat clears its unread count for
// everyone (not audited: reading isn't a change).
import { ORPCError } from '@orpc/server'
import {
  type AssignChatInput,
  type Assignee,
  assignChatSchema,
  type Conversation,
  type MemberRole,
  ROLE_INFO,
  type TakeOverInput,
  takeOverSchema,
} from '@vento/shared'
import { and, asc, eq, or, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { members, users } from '../db/schema/auth.ts'
import { conversations } from '../db/schema/inbox.ts'
import { memberProperties, properties } from '../db/schema/tenancy.ts'
import type { Tx } from '../reservations/context.ts'
import { type Access, effectiveRules } from '../tenancy/access.ts'
import { type ConversationRowDb, conversationOf, type InboxDeps, requireInbox } from './context.ts'
import { failStaleSends } from './send.ts'
import { conversationView } from './view.ts'

type Reader = Pick<Database, 'select' | 'selectDistinct'>

// Everyone in the group who works at the hotel (all hotels, owner or group admin, or listed).
async function peopleAt(db: Reader, access: Access, propertyId: string) {
  return db
    .selectDistinct({ memberId: members.id, name: users.name, role: members.role })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .leftJoin(
      memberProperties,
      and(eq(memberProperties.memberId, members.id), eq(memberProperties.propertyId, propertyId)),
    )
    .where(
      and(
        eq(members.organizationId, access.organizationId),
        or(
          eq(members.allProperties, true),
          sql`${members.role} in ('owner', 'group_admin')`,
          sql`${memberProperties.id} is not null`,
        ),
      ),
    )
    .orderBy(asc(users.name))
}

// Members at the hotel who may answer chats there, with the group's overrides applied (one rules
// read per role present, a handful at most).
async function answerers(db: Reader, access: Access, propertyId: string): Promise<Assignee[]> {
  const rows = await peopleAt(db, access, propertyId)
  const roles = [...new Set(rows.map((row) => row.role as MemberRole))]
  const rules = await Promise.all(
    roles.map((role) => effectiveRules(db, access.organizationId, role)),
  )
  const allowed = new Map(
    roles.map((role, i) => [role, rules[i]?.['inbox.answer'].allowed ?? false]),
  )
  return rows
    .filter((row) => allowed.get(row.role as MemberRole))
    .map((row) => ({
      memberId: row.memberId,
      name: row.name,
      role: ROLE_INFO[row.role as MemberRole]?.label ?? row.role,
    }))
}

async function businessDateOf(tx: Reader, propertyId: string): Promise<string | null> {
  const [hotel] = await tx
    .select({ businessDate: properties.businessDate })
    .from(properties)
    .where(eq(properties.id, propertyId))
  return hotel?.businessDate ?? null
}

// The current handler if they still work at the hotel, else nobody.
async function currentHandler(tx: Reader, access: Access, row: ConversationRowDb) {
  if (!row.handlerMemberId) return null
  // Anyone still at the hotel: a handler whose role lost inbox.answer still shows by name.
  const people = await peopleAt(tx, access, row.propertyId)
  return people.find((p) => p.memberId === row.handlerMemberId) ?? null
}

async function setHandler(
  tx: Tx,
  access: Access,
  row: ConversationRowDb,
  to: { memberId: string; name: string } | null,
  event: { action: string; before: unknown; after: unknown },
) {
  await tx
    .update(conversations)
    .set({
      handlerMemberId: to?.memberId ?? null,
      // Brick 8: a person taking the chat silences the booking assistant in it until someone
      // clicks Let the assistant answer; handing back to unassigned doesn't wake it.
      ...(to
        ? { assistantHandedOverAt: sql`coalesce(${conversations.assistantHandedOverAt}, now())` }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(conversations.id, row.id))
  await recordAudit(tx, access, {
    action: event.action,
    entityType: 'conversation',
    entityId: row.id,
    propertyId: row.propertyId,
    businessDate: await businessDateOf(tx, row.propertyId),
    before: event.before,
    after: event.after,
  })
}

export async function takeOver(
  deps: InboxDeps,
  access: Access,
  input: TakeOverInput,
): Promise<Conversation> {
  requireInbox(access)
  const ask = takeOverSchema.parse(input)
  await deps.db.transaction(async (tx) => {
    const row = await conversationOf(tx, access, ask.conversationId, { lock: true })
    const current = await currentHandler(tx, access, row)
    if (current?.memberId === access.memberId) return
    if (current && ask.from !== current.memberId) {
      throw new ORPCError('CONFLICT', {
        message: `${current.name} is handling this. Take over?`,
        data: { code: 'HANDLED_BY_OTHER', memberId: current.memberId, name: current.name },
      })
    }
    const me = { memberId: access.memberId, name: access.userName }
    await setHandler(tx, access, row, me, {
      action: 'conversation.taken_over',
      before: { handler: current },
      after: { handler: me },
    })
  })
  return conversationView(deps.db, access, ask.conversationId)
}

export async function handBack(
  deps: InboxDeps,
  access: Access,
  input: { conversationId: string },
): Promise<Conversation> {
  requireInbox(access)
  await deps.db.transaction(async (tx) => {
    const row = await conversationOf(tx, access, input.conversationId, { lock: true })
    if (!row.handlerMemberId) return
    const current = await currentHandler(tx, access, row)
    await setHandler(tx, access, row, null, {
      action: 'conversation.handed_back',
      before: { handler: current ?? { memberId: row.handlerMemberId, name: null } },
      after: { handler: null },
    })
  })
  return conversationView(deps.db, access, input.conversationId)
}

export async function assignConversation(
  deps: InboxDeps,
  access: Access,
  input: AssignChatInput,
): Promise<Conversation> {
  requireInbox(access)
  const ask = assignChatSchema.parse(input)
  await deps.db.transaction(async (tx) => {
    const row = await conversationOf(tx, access, ask.conversationId, { lock: true })
    const to = (await answerers(tx, access, row.propertyId)).find(
      (p) => p.memberId === ask.memberId,
    )
    if (!to) {
      throw new ORPCError('BAD_REQUEST', {
        message: 'Pick someone who answers chats at this hotel.',
        data: { code: 'NOT_AN_ANSWERER', field: 'memberId' },
      })
    }
    const current = await currentHandler(tx, access, row)
    if (current?.memberId === to.memberId) return
    await setHandler(
      tx,
      access,
      row,
      { memberId: to.memberId, name: to.name },
      {
        action: 'conversation.assigned',
        before: { handler: current },
        after: { handler: { memberId: to.memberId, name: to.name } },
      },
    )
  })
  return conversationView(deps.db, access, ask.conversationId)
}

export async function listAssignees(
  deps: InboxDeps,
  access: Access,
  input: { conversationId: string },
): Promise<Assignee[]> {
  requireInbox(access)
  const row = await conversationOf(deps.db, access, input.conversationId)
  return answerers(deps.db, access, row.propertyId)
}

// Opening a chat: unread clears for everyone at the hotel.
export async function openConversation(
  deps: InboxDeps,
  access: Access,
  input: { conversationId: string },
): Promise<Conversation> {
  requireInbox(access)
  // Under the row lock ingest takes too: a message arriving now is counted after this, never lost.
  const id = await deps.db.transaction(async (tx) => {
    const row = await conversationOf(tx, access, input.conversationId, { lock: true })
    await failStaleSends(tx, row.id)
    if (row.unread > 0) {
      await tx
        .update(conversations)
        .set({ unread: 0, lastOpenedAt: new Date(), updatedAt: new Date() })
        .where(eq(conversations.id, row.id))
    }
    return row.id
  })
  return conversationView(deps.db, access, id)
}
