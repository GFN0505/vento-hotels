// One assistant turn in a chat (spec: "When it answers"), the assistant.reply job: queued after a
// guest's message (debounced, so quick messages get one answer), never retried (a late duplicate is
// worse than a hand-over). It answers only when the hotel's assistant and booking_engine are on, the
// chat has no handler and isn't handed over, the daily limit isn't reached and the reply window is
// open. The model call runs outside any transaction; then, under the conversation's lock, it checks
// all of that again (the switch takes effect at once), writes the reply, any hand-over and the turn
// record together, and sends through the inbox's send path with the guest message's id as the key:
// a duplicate job finds the key taken and sends nothing.
import {
  ASSISTANT_LINES,
  ASSISTANT_NAME,
  ASSISTANT_RULES,
  type AssistantOutcome,
  chatWindow,
  type HandoverReason,
  handoverLine,
  INBOX_RULES,
  numbersIn,
  phonesIn,
  type ReplyAllowed,
  replyNamesYears,
  replyProblem,
  urlsIn,
  utf8Bytes,
} from '@vento/shared'
import { and, count, desc, eq, inArray } from 'drizzle-orm'
import { arrivalWindow, loadSite } from '../booking-site/access.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { assistantSettings, assistantTurns } from '../db/schema/assistant.ts'
import { conversationMessages, conversations } from '../db/schema/inbox.ts'
import { hotelSettings } from '../guest-messages/facts.ts'
import { deliver, type Settings } from '../inbox/send.ts'
import {
  type AssistantReply,
  AssistantUnavailable,
  type HistoryMessage,
} from '../integrations/assistant/provider.ts'
import { notify } from '../notifications/notify.ts'
import { reportError } from '../observability/errors.ts'
import { logger } from '../observability/log.ts'
import type { Tx } from '../reservations/context.ts'
import { loadFeatures } from '../tenancy/access.ts'
import { type AssistantDeps, assistantOf, siteSlugOf } from './context.ts'
import { contextFor, instructionsFor } from './prompt.ts'
import { ASSISTANT_TOOLS, newTurnState, type TurnState, toolHandler } from './tools.ts'

type Chat = typeof conversations.$inferSelect
type Reader = Pick<Database, 'select'>

// The guest's message waiting for an answer: the newest in the chat, with nobody at the hotel
// having written after it and no turn taken for it yet. In the order Vento stored them: Meta's
// times are whole seconds, so a guest's quick reply can carry a time before the assistant's.
export async function waitingMessage(db: Reader, chat: Chat) {
  const [latest] = await db
    .select({
      id: conversationMessages.id,
      direction: conversationMessages.direction,
      kind: conversationMessages.kind,
    })
    .from(conversationMessages)
    .where(
      and(
        eq(conversationMessages.conversationId, chat.id),
        inArray(conversationMessages.direction, ['in', 'out']),
      ),
    )
    .orderBy(desc(conversationMessages.createdAt), desc(conversationMessages.id))
    .limit(1)
  if (latest?.direction !== 'in') return null
  const [taken] = await db
    .select({ id: assistantTurns.id })
    .from(assistantTurns)
    .where(eq(assistantTurns.inboundMessageId, latest.id))
  return taken ? null : latest
}

// The chat's last messages, text only, oldest first. No number, no name, no profile.
async function historyOf(db: Reader, conversationId: string): Promise<HistoryMessage[]> {
  const rows = await db
    .select({ direction: conversationMessages.direction, body: conversationMessages.body })
    .from(conversationMessages)
    .where(
      and(
        eq(conversationMessages.conversationId, conversationId),
        inArray(conversationMessages.direction, ['in', 'out']),
      ),
    )
    .orderBy(desc(conversationMessages.createdAt), desc(conversationMessages.id))
    .limit(ASSISTANT_RULES.historyMessages)
  return rows.reverse().map((row) => ({
    role: row.direction === 'in' ? 'guest' : 'hotel',
    text: row.body,
  }))
}

// What the guest wrote since the hotel's last message.
function guestWords(history: HistoryMessage[]): string {
  const words: string[] = []
  for (let i = history.length - 1; i >= 0 && history[i]?.role === 'guest'; i--) {
    words.unshift(history[i]?.text ?? '')
  }
  return words.join('\n')
}

async function wroteBefore(db: Reader, conversationId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: conversationMessages.id })
    .from(conversationMessages)
    .where(
      and(
        eq(conversationMessages.conversationId, conversationId),
        eq(conversationMessages.byAssistant, true),
      ),
    )
    .limit(1)
  return Boolean(row)
}

// Assistant messages at the hotel on a business date (one per turn).
export async function usedOn(db: Reader, propertyId: string, businessDate: string) {
  const [row] = await db
    .select({ n: count() })
    .from(assistantTurns)
    .where(
      and(eq(assistantTurns.propertyId, propertyId), eq(assistantTurns.businessDate, businessDate)),
    )
  return row?.n ?? 0
}

// The GM hears once per hotel and business date; the chat stays unread for staff as any other.
async function capReached(tx: Tx, chat: Chat, businessDate: string, cap: number) {
  await notify(tx, {
    organizationId: chat.organizationId,
    propertyId: chat.propertyId,
    eventKey: `assistant_cap:${chat.propertyId}:${businessDate}`,
    subject: { kind: 'assistant_cap_reached', businessDate, cap },
  })
}

type Decision = {
  outcome: AssistantOutcome
  reasons: HandoverReason[]
  // What the guest reads (before the opening line).
  text: string
  error: string | null
}

const handedOver = (reasons: HandoverReason[]): Decision => ({
  outcome: 'handed_over',
  reasons: [...new Set(reasons)],
  text: ASSISTANT_LINES.handover,
  error: null,
})
const failed = (error: string): Decision => ({
  outcome: 'error',
  reasons: ['error'],
  text: ASSISTANT_LINES.failed,
  error,
})

// A guest asking for a person (or writing STOP) goes to the team before any model is asked.
const ASKS_FOR_PERSON =
  /^\s*stop[\s.!]*$|\b(agents?|human|manager|receptionist|a person|real person|someone|somebody|call me|speak (?:to|with)|talk (?:to|with))\b/im

export const asksForPerson = (text: string): boolean => ASKS_FOR_PERSON.test(text)

// What the reply may contain beyond its words: this turn's totals, links and input numbers, and
// the numbers and links in the hotel's own facts (its phone, its address, a map link).
function allowedBy(state: TurnState, facts: string): ReplyAllowed {
  return {
    totals: [...state.amounts],
    numbers: [...state.numbers, ...numbersIn(facts)],
    urls: [...state.urls, ...urlsIn(facts)],
    phones: phonesIn(facts),
  }
}

// What the turn came to, from the model's reply and what its tools did.
export function decide(reply: AssistantReply, state: TurnState, facts: string): Decision {
  if (state.reasons.length > 0 || reply.kind === 'stopped') {
    return handedOver(state.reasons.length > 0 ? state.reasons : ['other'])
  }
  if (reply.kind !== 'text') return failed(reply.kind)
  const text = reply.text.trim()
  if (!text) return failed('empty')
  if (text.length > ASSISTANT_RULES.replyMax) return handedOver(['unsure'])
  // Round 2 N12: a quote or link for another year's dates says the year, or goes to the team.
  if (!replyNamesYears(text, state.years)) return handedOver(['unsure'])
  const problem = replyProblem(text, allowedBy(state, facts))
  if (problem === 'unsure') return handedOver(['unsure'])
  if (problem === 'price_check') {
    return {
      outcome: 'blocked_price',
      reasons: ['price_check'],
      text: ASSISTANT_LINES.failed,
      error: null,
    }
  }
  return { outcome: 'answered', reasons: [], text, error: null }
}

// The model's turn, held to 30 seconds whatever the model does with the signal.
async function runModel(
  deps: AssistantDeps,
  run: (signal: AbortSignal) => Promise<AssistantReply>,
): Promise<AssistantReply | AssistantUnavailable> {
  const controller = new AbortController()
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<AssistantUnavailable>((resolve) => {
    timer = setTimeout(() => {
      controller.abort()
      resolve(new AssistantUnavailable('timeout'))
    }, deps.timeoutMs ?? ASSISTANT_RULES.timeoutMs)
  })
  try {
    return await Promise.race([run(controller.signal), late])
  } catch (error) {
    if (error instanceof AssistantUnavailable) return error
    reportError(error, 'assistant.reply')
    return new AssistantUnavailable('api')
  } finally {
    clearTimeout(timer)
  }
}

type Turn = {
  chat: Chat
  inboundId: string
  businessDate: string
  decision: Decision
  firstMessage: boolean
  hotelName: string
  state: TurnState
  model: string
  usage: { inputTokens: number; outputTokens: number }
  latencyMs: number
}

// Everything checked again and written together, under the conversation's lock.
async function record(deps: AssistantDeps, turn: Turn) {
  const { chat, decision } = turn
  try {
    return await deps.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(conversations)
        .where(
          and(eq(conversations.id, chat.id), eq(conversations.organizationId, chat.organizationId)),
        )
        .for('update')
      if (!row || row.handlerMemberId || row.assistantHandedOverAt) return null
      const features = await loadFeatures(tx, row.organizationId, deps.messages.allFeatures)
      // Its own switch too: a hotel that turned it on earlier stays with people while it's off.
      if (!features.includes('booking_assistant')) return null
      // The settings row's lock also lines up the daily count across the hotel's chats.
      const [settings] = await tx
        .select({ on: assistantSettings.on, dailyCap: assistantSettings.dailyCap })
        .from(assistantSettings)
        .where(eq(assistantSettings.propertyId, row.propertyId))
        .for('update')
      if (!settings?.on) return null
      // The window, the hotel's channel and its booking site, as at the start of the turn.
      if (chatWindow(row.channel, row.lastInboundAt, new Date()) !== 'open') return null
      const channelSettings = await hotelSettings(tx, row.organizationId, row.propertyId)
      if (!connected(channelSettings, row)) return null
      if (!(await siteSlugOf(tx, row.organizationId, row.propertyId))) return null
      // A newer message from the guest: its own job answers both.
      const waiting = await waitingMessage(tx, row)
      if (waiting?.id !== turn.inboundId) return null
      if ((await usedOn(tx, row.propertyId, turn.businessDate)) >= settings.dailyCap) {
        await capReached(tx, row, turn.businessDate, settings.dailyCap)
        return null
      }
      const now = new Date()
      const body = turn.firstMessage
        ? `${ASSISTANT_LINES.opening(turn.hotelName)} ${decision.text}`
        : decision.text
      const [reply] = await tx
        .insert(conversationMessages)
        .values({
          organizationId: row.organizationId,
          propertyId: row.propertyId,
          conversationId: row.id,
          channel: row.channel,
          direction: 'out',
          kind: 'text',
          body: body.slice(0, INBOX_RULES.messageMax),
          status: 'sending',
          // The guest's message's id: a second job for it finds this key taken.
          idempotencyKey: turn.inboundId,
          sentByName: ASSISTANT_NAME,
          byAssistant: true,
          at: now,
        })
        .returning()
      if (!reply) throw new Error('assistant reply not stored')
      const handOver = decision.reasons.length > 0
      if (handOver) {
        await tx.insert(conversationMessages).values({
          organizationId: row.organizationId,
          propertyId: row.propertyId,
          conversationId: row.id,
          channel: row.channel,
          direction: 'system',
          kind: 'system',
          body: handoverLine(decision.reasons),
          status: 'received',
          // Just after the reply, so the chat reads in order.
          at: new Date(now.getTime() + 1),
        })
      }
      await tx
        .update(conversations)
        .set({
          lastMessageAt: now,
          lastPreview: body.slice(0, 120),
          lastDirection: 'out',
          ...(handOver
            ? {
                assistantHandedOverAt: now,
                assistantReasons: decision.reasons,
                // Unread for staff, whoever opened it since the guest wrote.
                unread: row.unread > 0 ? row.unread : 1,
              }
            : {}),
          updatedAt: now,
        })
        .where(eq(conversations.id, row.id))
      await tx.insert(assistantTurns).values({
        organizationId: row.organizationId,
        propertyId: row.propertyId,
        conversationId: row.id,
        inboundMessageId: turn.inboundId,
        replyMessageId: reply.id,
        businessDate: turn.businessDate,
        outcome: decision.outcome,
        reasons: decision.reasons,
        tools: turn.state.calls,
        model: turn.model,
        inputTokens: turn.usage.inputTokens,
        outputTokens: turn.usage.outputTokens,
        latencyMs: turn.latencyMs,
        error: decision.error,
      })
      return { row, reply, channelSettings }
    })
  } catch (error) {
    // Another job for the same message wrote it first.
    if (isUniqueViolation(error)) return null
    throw error
  }
}

const connected = (settings: Settings | null, chat: Chat): settings is Settings =>
  (chat.channel === 'instagram' ? settings?.instagramStatus : settings?.whatsappStatus) ===
  'connected'

export type ReplyResult = { outcome: AssistantOutcome; reasons: HandoverReason[] } | null

export async function replyToChat(
  deps: AssistantDeps,
  conversationId: string,
  options: { now?: Date } = {},
): Promise<ReplyResult> {
  const { db } = deps
  const model = deps.messages.assistant
  if (!model) return null
  const [chat] = await db.select().from(conversations).where(eq(conversations.id, conversationId))
  if (!chat || chat.handlerMemberId || chat.assistantHandedOverAt) return null
  const { organizationId, propertyId } = chat
  const features = await loadFeatures(db, organizationId, deps.messages.allFeatures)
  // Its own switch too: a hotel that turned it on earlier stays with people while it's off.
  if (!features.includes('booking_assistant')) return null
  const settings = await assistantOf(db, organizationId, propertyId)
  if (!settings.on) return null
  if (chatWindow(chat.channel, chat.lastInboundAt, options.now ?? new Date()) !== 'open') {
    return null
  }
  const waiting = await waitingMessage(db, chat)
  if (!waiting) return null
  const slug = await siteSlugOf(db, organizationId, propertyId)
  const loaded = slug
    ? await loadSite(db, slug, { allFeatures: deps.messages.allFeatures ?? false })
    : null
  const channelSettings = await hotelSettings(db, organizationId, propertyId)
  if (!loaded || loaded.site.organizationId !== organizationId) return null
  if (!connected(channelSettings, chat)) return null
  const businessDate = loaded.hotel.businessDate
  if ((await usedOn(db, propertyId, businessDate)) >= settings.dailyCap) {
    await db.transaction((tx) => capReached(tx, chat, businessDate, settings.dailyCap))
    return null
  }
  const state = newTurnState()
  const started = Date.now()
  const firstMessage = !(await wroteBefore(db, chat.id))
  let reply: AssistantReply | AssistantUnavailable | null = null
  const instructions = await instructionsFor(db, loaded, settings.whatToKnow)
  const history = await historyOf(db, chat.id)
  const person = asksForPerson(guestWords(history))
  if (waiting.kind === 'text' && !person) {
    const request = {
      instructions,
      context: contextFor(loaded, chat.channel, !firstMessage),
      history,
      tools: ASSISTANT_TOOLS,
    }
    const handler = toolHandler(
      {
        db,
        loaded,
        conversation: { id: chat.id, channel: chat.channel },
        publicBaseUrl: deps.messages.publicBaseUrl,
        today: arrivalWindow(loaded.hotel).first,
        guestText: guestWords(history),
      },
      state,
    )
    reply = await runModel(deps, (signal) =>
      model.reply(request, handler, { signal, maxRounds: ASSISTANT_RULES.maxRounds }),
    )
  }
  let decision: Decision
  if (person) {
    decision = handedOver(['asked_for_person'])
  } else if (!reply) {
    decision = { ...handedOver(['not_text']), text: ASSISTANT_LINES.notText }
  } else if (reply instanceof AssistantUnavailable) {
    decision = failed(reply.kind)
  } else {
    decision = decide(reply, state, instructions)
  }
  const opening = firstMessage ? `${ASSISTANT_LINES.opening(loaded.hotel.name)} ` : ''
  if (
    decision.outcome === 'answered' &&
    chat.channel === 'instagram' &&
    utf8Bytes(`${opening}${decision.text}`) > INBOX_RULES.instagramMessageMax
  ) {
    decision = handedOver(['unsure'])
  }
  const written = await record(deps, {
    chat,
    inboundId: waiting.id,
    businessDate,
    decision,
    firstMessage,
    hotelName: loaded.hotel.name,
    state,
    model: reply && !(reply instanceof AssistantUnavailable) ? reply.model : model.name,
    usage:
      reply && !(reply instanceof AssistantUnavailable)
        ? reply.usage
        : { inputTokens: 0, outputTokens: 0 },
    latencyMs: Date.now() - started,
  })
  if (!written) return null
  // No guest data in the log: the hotel, the outcome and the numbers only.
  logger.info(
    {
      organizationId,
      propertyId,
      outcome: decision.outcome,
      reasons: decision.reasons,
      latencyMs: Date.now() - started,
    },
    'Assistant turn',
  )
  await deliver(deps, written.channelSettings, written.row, written.reply, [])
  return { outcome: decision.outcome, reasons: decision.reasons }
}
