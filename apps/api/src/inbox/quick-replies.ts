// Quick replies (spec: "Quick replies"): up to 30 per hotel, a title and plain text with only
// {guest_first_name} and {hotel_name} to fill; picked from the composer and edited before sending.
// Read by anyone who answers chats; changed with Set up guest messages, each change audited
// (quick_reply.changed). A hotel gets the defaults when WhatsApp first connects.
import { ORPCError } from '@orpc/server'
import {
  DEFAULT_QUICK_REPLIES,
  INBOX_RULES,
  type QuickReplies,
  type SaveQuickReplyInput,
  saveQuickReplySchema,
} from '@vento/shared'
import { and, asc, count, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { quickReplies } from '../db/schema/inbox.ts'
import { properties } from '../db/schema/tenancy.ts'
import type { Tx } from '../reservations/context.ts'
import { type Access, requireListableHotel } from '../tenancy/access.ts'
import { canSetUpInbox, type InboxDeps, requireInbox, requireInboxSetup } from './context.ts'

type Reader = Pick<Database, 'select'>

const replyNotFound = () =>
  new ORPCError('NOT_FOUND', { message: "We couldn't find that quick reply." })

async function read(db: Reader, access: Access, propertyId: string): Promise<QuickReplies> {
  const items = await db
    .select({ id: quickReplies.id, title: quickReplies.title, text: quickReplies.text })
    .from(quickReplies)
    .where(
      and(
        eq(quickReplies.organizationId, access.organizationId),
        eq(quickReplies.propertyId, propertyId),
      ),
    )
    .orderBy(asc(quickReplies.createdAt), asc(quickReplies.id))
  return { items, max: INBOX_RULES.quickRepliesPerHotel, canEdit: canSetUpInbox(access) }
}

export async function listQuickReplies(
  deps: InboxDeps,
  access: Access,
  input: { propertyId: string },
): Promise<QuickReplies> {
  requireInbox(access)
  await requireListableHotel(deps.db, access, input.propertyId)
  return read(deps.db, access, input.propertyId)
}

async function businessDate(tx: Reader, propertyId: string) {
  const [hotel] = await tx
    .select({ businessDate: properties.businessDate })
    .from(properties)
    .where(eq(properties.id, propertyId))
  return hotel?.businessDate ?? null
}

export async function saveQuickReply(
  deps: InboxDeps,
  access: Access,
  input: SaveQuickReplyInput,
): Promise<QuickReplies> {
  requireInboxSetup(access)
  const ask = saveQuickReplySchema.parse(input)
  return deps.db.transaction(async (tx) => {
    const hotel = await requireListableHotel(tx, access, ask.propertyId)
    // One hotel's quick replies change one at a time, so the limit can't be passed by two saves.
    await tx
      .select({ id: properties.id })
      .from(properties)
      .where(eq(properties.id, hotel.id))
      .for('update')
    const values = { title: ask.title, text: ask.text }
    let before: { title: string; text: string } | null = null
    let id = ask.id ?? null
    if (ask.id) {
      const [existing] = await tx
        .select()
        .from(quickReplies)
        .where(
          and(
            eq(quickReplies.id, ask.id),
            eq(quickReplies.organizationId, access.organizationId),
            eq(quickReplies.propertyId, hotel.id),
          ),
        )
      if (!existing) throw replyNotFound()
      before = { title: existing.title, text: existing.text }
      if (before.title === values.title && before.text === values.text) {
        return read(tx, access, hotel.id)
      }
      await tx
        .update(quickReplies)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(quickReplies.id, existing.id))
    } else {
      const [n] = await tx
        .select({ n: count() })
        .from(quickReplies)
        .where(
          and(
            eq(quickReplies.organizationId, access.organizationId),
            eq(quickReplies.propertyId, hotel.id),
          ),
        )
      if ((n?.n ?? 0) >= INBOX_RULES.quickRepliesPerHotel) {
        throw new ORPCError('BAD_REQUEST', {
          message: `A hotel can have ${INBOX_RULES.quickRepliesPerHotel} quick replies. Delete one first.`,
          data: { code: 'TOO_MANY_QUICK_REPLIES' },
        })
      }
      const [created] = await tx
        .insert(quickReplies)
        .values({ organizationId: access.organizationId, propertyId: hotel.id, ...values })
        .returning({ id: quickReplies.id })
      id = created?.id ?? null
    }
    await recordAudit(tx, access, {
      action: 'quick_reply.changed',
      entityType: 'quick_reply',
      entityId: id,
      propertyId: hotel.id,
      businessDate: await businessDate(tx, hotel.id),
      before,
      after: values,
    })
    return read(tx, access, hotel.id)
  })
}

export async function deleteQuickReply(
  deps: InboxDeps,
  access: Access,
  input: { id: string },
): Promise<QuickReplies> {
  requireInboxSetup(access)
  return deps.db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(quickReplies)
      .where(
        and(eq(quickReplies.id, input.id), eq(quickReplies.organizationId, access.organizationId)),
      )
    if (!existing) throw replyNotFound()
    // Outside the member's hotels reads as not found, as for any hotel's record.
    await requireListableHotel(tx, access, existing.propertyId).catch(() => {
      throw replyNotFound()
    })
    await tx.delete(quickReplies).where(eq(quickReplies.id, existing.id))
    await recordAudit(tx, access, {
      action: 'quick_reply.changed',
      entityType: 'quick_reply',
      entityId: existing.id,
      propertyId: existing.propertyId,
      businessDate: await businessDate(tx, existing.propertyId),
      before: { title: existing.title, text: existing.text },
      after: null,
    })
    return read(tx, access, existing.propertyId)
  })
}

// The defaults, for a hotel with none yet (WhatsApp just connected). Not audited: nobody chose them.
export async function seedQuickReplies(
  tx: Pick<Tx, 'select' | 'insert'>,
  organizationId: string,
  propertyId: string,
): Promise<void> {
  const [n] = await tx
    .select({ n: count() })
    .from(quickReplies)
    .where(
      and(eq(quickReplies.organizationId, organizationId), eq(quickReplies.propertyId, propertyId)),
    )
  if ((n?.n ?? 0) > 0) return
  await tx
    .insert(quickReplies)
    .values(DEFAULT_QUICK_REPLIES.map((reply) => ({ organizationId, propertyId, ...reply })))
}
