// Rates & channels › Booking assistant (spec: flow 1): the switch, "What guests should know", the
// daily limit, and Recent answers, per hotel, for people with Set up booking assistant there. Turning
// it on needs the booking site on (its links go there) and a model on this server. Each save is
// audited: turned on or off (who), and the settings' before and after as the text's length and the
// limit, never the text.
import { ORPCError } from '@orpc/server'
import {
  ASSISTANT_RULES,
  type AssistantRecent,
  type AssistantSettings,
  assistantHotelInputSchema,
  type HandoverReason,
  type SaveAssistantInput,
  saveAssistantInputSchema,
} from '@vento/shared'
import { and, desc, eq } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { assistantSettings, assistantTurns } from '../db/schema/assistant.ts'
import { conversationMessages, conversations } from '../db/schema/inbox.ts'
import { guests } from '../db/schema/reservations.ts'
import { properties } from '../db/schema/tenancy.ts'
import { guestDisplayName } from '../inbox/view.ts'
import { type Access, personOf, requireListableHotel } from '../tenancy/access.ts'
import { type AssistantDeps, assistantOf, requireAssistantSetup, siteSlugOf } from './context.ts'
import { usedOn } from './reply.ts'

type Reader = Pick<Database, 'select'>

const refuse = (message: string, code: string) =>
  new ORPCError('BAD_REQUEST', { message, data: { code, field: 'on' } })

async function view(
  deps: AssistantDeps,
  access: Access,
  propertyId: string,
): Promise<AssistantSettings> {
  const [hotel] = await deps.db
    .select({ name: properties.name, businessDate: properties.businessDate })
    .from(properties)
    .where(and(eq(properties.id, propertyId), eq(properties.organizationId, access.organizationId)))
  const [settings, slug, used] = await Promise.all([
    assistantOf(deps.db, access.organizationId, propertyId),
    siteSlugOf(deps.db, access.organizationId, propertyId),
    usedOn(deps.db, propertyId, hotel?.businessDate ?? ''),
  ])
  return {
    propertyId,
    hotelName: hotel?.name ?? '',
    on: settings.on,
    whatToKnow: settings.whatToKnow,
    dailyCap: settings.dailyCap,
    handOverAfterMinutes: settings.handOverAfterMinutes,
    available: Boolean(deps.messages.assistant),
    siteOn: Boolean(slug),
    usedToday: used,
    businessDate: hotel?.businessDate ?? '',
  }
}

export async function getAssistant(
  deps: AssistantDeps,
  access: Access,
  input: { propertyId: string },
): Promise<AssistantSettings> {
  requireAssistantSetup(access)
  const ask = assistantHotelInputSchema.parse(input)
  const hotel = await requireListableHotel(deps.db, access, ask.propertyId)
  return view(deps, access, hotel.id)
}

export async function saveAssistant(
  deps: AssistantDeps,
  access: Access,
  input: SaveAssistantInput,
): Promise<AssistantSettings> {
  requireAssistantSetup(access)
  const ask = saveAssistantInputSchema.parse(input)
  const hotel = await requireListableHotel(deps.db, access, ask.propertyId)
  if (ask.on && !deps.messages.assistant) {
    throw refuse('Not available on this server.', 'ASSISTANT_NOT_AVAILABLE')
  }
  if (ask.on && !(await siteSlugOf(deps.db, access.organizationId, hotel.id))) {
    throw refuse('Turn on the booking site first.', 'SITE_OFF')
  }
  await deps.db.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(assistantSettings)
      .where(
        and(
          eq(assistantSettings.organizationId, access.organizationId),
          eq(assistantSettings.propertyId, hotel.id),
        ),
      )
      .for('update')
    const was = before ?? {
      on: false,
      whatToKnow: '',
      dailyCap: ASSISTANT_RULES.dailyCapDefault,
      handOverAfterMinutes: ASSISTANT_RULES.handOverAfterDefault,
    }
    const values = {
      on: ask.on,
      whatToKnow: ask.whatToKnow,
      dailyCap: ask.dailyCap,
      handOverAfterMinutes: ask.handOverAfterMinutes,
      updatedByMemberId: personOf(access),
      updatedAt: new Date(),
    }
    await tx
      .insert(assistantSettings)
      .values({ organizationId: access.organizationId, propertyId: hotel.id, ...values })
      .onConflictDoUpdate({ target: assistantSettings.propertyId, set: values })
    const [{ businessDate } = { businessDate: null }] = await tx
      .select({ businessDate: properties.businessDate })
      .from(properties)
      .where(eq(properties.id, hotel.id))
    const event = {
      entityType: 'assistant',
      entityId: hotel.id,
      propertyId: hotel.id,
      businessDate,
    }
    if (was.on !== ask.on) {
      await recordAudit(tx, access, {
        ...event,
        action: ask.on ? 'assistant.turned_on' : 'assistant.turned_off',
        before: { on: was.on },
        after: { on: ask.on },
      })
    }
    if (
      was.whatToKnow !== ask.whatToKnow ||
      was.dailyCap !== ask.dailyCap ||
      was.handOverAfterMinutes !== ask.handOverAfterMinutes
    ) {
      await recordAudit(tx, access, {
        ...event,
        action: 'assistant.settings_changed',
        before: {
          whatToKnowLength: was.whatToKnow.length,
          dailyCap: was.dailyCap,
          handOverAfterMinutes: was.handOverAfterMinutes,
        },
        after: {
          whatToKnowLength: ask.whatToKnow.length,
          dailyCap: ask.dailyCap,
          handOverAfterMinutes: ask.handOverAfterMinutes,
        },
      })
    }
  })
  return view(deps, access, hotel.id)
}

const question = alias(conversationMessages, 'question')
const answer = alias(conversationMessages, 'answer')

// Recent answers: the hotel's last 50 turns, newest first, with what the guest asked and what it
// sent (the chats' own messages, so a deleted chat takes its turns with it).
export async function recentAnswers(
  deps: AssistantDeps,
  access: Access,
  input: { propertyId: string },
): Promise<AssistantRecent> {
  requireAssistantSetup(access)
  const ask = assistantHotelInputSchema.parse(input)
  const hotel = await requireListableHotel(deps.db, access, ask.propertyId)
  const rows = await recentRows(deps.db, access.organizationId, hotel.id)
  return {
    items: rows.map((row) => ({
      id: row.id,
      at: row.at.toISOString(),
      conversationId: row.conversationId,
      channel: row.channel,
      guestName: guestDisplayName(row),
      question: row.question,
      reply: row.reply,
      outcome: row.outcome,
      reasons: row.reasons as HandoverReason[],
      tools: Array.isArray(row.tools)
        ? (row.tools as AssistantRecent['items'][number]['tools'])
        : [],
      model: row.model,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      latencyMs: row.latencyMs,
    })),
  }
}

function recentRows(db: Reader, organizationId: string, propertyId: string) {
  return db
    .select({
      id: assistantTurns.id,
      at: assistantTurns.createdAt,
      conversationId: assistantTurns.conversationId,
      channel: conversations.channel,
      guestPhone: conversations.guestPhone,
      whatsappName: conversations.whatsappName,
      instagramName: conversations.instagramName,
      instagramUsername: conversations.instagramUsername,
      firstName: guests.firstName,
      lastName: guests.lastName,
      question: question.body,
      reply: answer.body,
      outcome: assistantTurns.outcome,
      reasons: assistantTurns.reasons,
      tools: assistantTurns.tools,
      model: assistantTurns.model,
      inputTokens: assistantTurns.inputTokens,
      outputTokens: assistantTurns.outputTokens,
      latencyMs: assistantTurns.latencyMs,
    })
    .from(assistantTurns)
    .innerJoin(conversations, eq(conversations.id, assistantTurns.conversationId))
    .innerJoin(question, eq(question.id, assistantTurns.inboundMessageId))
    .leftJoin(answer, eq(answer.id, assistantTurns.replyMessageId))
    .leftJoin(
      guests,
      and(
        eq(guests.organizationId, conversations.organizationId),
        eq(guests.id, conversations.guestId),
      ),
    )
    .where(
      and(
        eq(assistantTurns.organizationId, organizationId),
        eq(assistantTurns.propertyId, propertyId),
      ),
    )
    .orderBy(desc(assistantTurns.createdAt))
    .limit(ASSISTANT_RULES.recentShown)
}
