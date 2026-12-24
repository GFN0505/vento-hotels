// askVento.ask, .conversation and .recent (specs: docs/specs/stage-6-ask-vento.md and
// stage-6-ask-vento-follow-ups.md). One question: a slot in the person's daily limit (group
// configuration, default 40) reserved as a pending row under a lock, then the model over the
// read-only tools within 45 seconds, then the answer, links, tools, model and tokens written to that
// row with the audit event `ask_vento.asked` (never the question's words) in one transaction. A
// follow-up continues one of the asker's own conversations from today, up to 10 questions, with the
// earlier questions and answers (text only) before it. Recent lists the asker's own conversations.
import { ORPCError } from '@orpc/server'
import {
  ASK_VENTO_CANT_ANSWER,
  ASK_VENTO_DAILY_QUESTIONS_DEFAULT,
  ASK_VENTO_MAX_SUGGESTIONS,
  ASK_VENTO_NO_HELP,
  ASK_VENTO_OLD_CONVERSATION,
  ASK_VENTO_RULES,
  ASK_VENTO_UNAVAILABLE,
  type AskVentoAnswer,
  type AskVentoAsked,
  type AskVentoConversation,
  type AskVentoConversationInput,
  type AskVentoInput,
  type AskVentoLink,
  type AskVentoOutcome,
  type AskVentoRecent,
  type AskVentoRecentInput,
  askVentoConversationInputSchema,
  askVentoInputSchema,
  askVentoLimitReached,
  askVentoRecentInputSchema,
  calendarDateIn,
  DEFAULT_TIME_ZONE,
  newId,
  pageOffset,
} from '@vento/shared'
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm'
import { hotelsInView, requireAnalytics } from '../analytics/view.ts'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { askVentoQuestions } from '../db/schema/ask-vento.ts'
import { groupSettings } from '../db/schema/exceptions.ts'
import {
  type AskVentoModel,
  type AskVentoReply,
  type AskVentoTurn,
  AskVentoUnavailable,
} from '../integrations/ask-vento/provider.ts'
import { reportError } from '../observability/errors.ts'
import { type Access, requireFeature } from '../tenancy/access.ts'
import type { SupportContact } from './help/about.ts'
import { ASK_VENTO_INSTRUCTIONS, contextOf } from './prompt.ts'
import { ASK_VENTO_TOOLS, type ToolState, toolHandler } from './tools.ts'

export type AskVentoDeps = {
  db: Database
  // Unset on a server with no key and no demo: every question gets the plain message.
  model: AskVentoModel | undefined
  timeoutMs?: number
  // VENTO_SUPPORT_EMAIL and VENTO_SUPPORT_WHATSAPP (brick 1g): what "how do I contact Vento?" says.
  support?: SupportContact | undefined
}

export function requireAskVento(access: Access): void {
  requireAnalytics(access)
  requireFeature(access, 'ask_vento')
}

export async function dailyLimitOf(db: Pick<Database, 'select'>, organizationId: string) {
  const [row] = await db
    .select({ limit: groupSettings.askVentoDailyQuestions })
    .from(groupSettings)
    .where(eq(groupSettings.organizationId, organizationId))
  return row?.limit ?? ASK_VENTO_DAILY_QUESTIONS_DEFAULT
}

// Questions today in Lagos, where the group works.
async function askedToday(db: Pick<Database, 'select'>, access: Access, today: string) {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(askVentoQuestions)
    .where(
      and(
        eq(askVentoQuestions.organizationId, access.organizationId),
        eq(askVentoQuestions.memberId, access.memberId),
        sql`(${askVentoQuestions.createdAt} at time zone ${DEFAULT_TIME_ZONE})::date = ${today}::date`,
      ),
    )
  return row?.n ?? 0
}

// The model's turn, held to the budget whatever the model does with the signal.
async function runModel(
  deps: AskVentoDeps,
  run: (model: AskVentoModel, signal: AbortSignal) => Promise<AskVentoReply>,
): Promise<AskVentoReply | AskVentoUnavailable> {
  const model = deps.model
  if (!model) return new AskVentoUnavailable('auth')
  const controller = new AbortController()
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<AskVentoUnavailable>((resolve) => {
    timer = setTimeout(() => {
      controller.abort()
      resolve(new AskVentoUnavailable('timeout'))
    }, deps.timeoutMs ?? ASK_VENTO_RULES.timeoutMs)
  })
  try {
    return await Promise.race([run(model, controller.signal), late])
  } catch (error) {
    if (error instanceof AskVentoUnavailable) return error
    // The abort itself can fail the call before the timer's answer lands.
    if (controller.signal.aborted) return new AskVentoUnavailable('timeout')
    reportError(error, 'ask_vento.ask')
    return new AskVentoUnavailable('api')
  } finally {
    clearTimeout(timer)
  }
}

type Ending = {
  outcome: AskVentoOutcome
  answer: string
  links: AskVentoLink[]
  suggestions: string[]
}

function endingOf(reply: AskVentoReply | AskVentoUnavailable, state: ToolState): Ending {
  const plain = (outcome: AskVentoOutcome): Ending => ({
    outcome,
    answer: ASK_VENTO_UNAVAILABLE,
    links: [],
    suggestions: [],
  })
  if (reply instanceof AskVentoUnavailable)
    return plain(reply.kind === 'timeout' ? 'timeout' : 'error')
  if (reply.kind !== 'text') return plain('refused')
  if (!reply.text) return plain('error')
  if (reply.text.startsWith(ASK_VENTO_CANT_ANSWER.slice(0, 30))) {
    return { outcome: 'cant_answer', answer: ASK_VENTO_CANT_ANSWER, links: [], suggestions: [] }
  }
  // No help article: the pages of the near misses it looked at would only mislead.
  if (reply.text.startsWith(ASK_VENTO_NO_HELP.slice(0, 30))) {
    return { outcome: 'answered', answer: reply.text, links: [], suggestions: [] }
  }
  return {
    outcome: 'answered',
    answer: reply.text,
    links: state.links.slice(0, ASK_VENTO_RULES.maxLinks),
    suggestions: reply.suggestions.slice(0, ASK_VENTO_MAX_SUGGESTIONS),
  }
}

type Row = typeof askVentoQuestions.$inferSelect
type Reader = Pick<Database, 'select'>

const answerOf = (row: Row): AskVentoAnswer => ({
  id: row.id,
  conversationId: row.conversationId,
  question: row.question,
  answer: row.answer,
  links: row.links as AskVentoLink[],
  suggestions: row.suggestions,
  // Recent and conversations leave pending rows out; a pending row is never answered from.
  outcome: row.outcome === 'pending' ? 'error' : row.outcome,
  propertyId: row.propertyId,
  askedAt: row.createdAt.toISOString(),
})

const lagosDay = sql<string>`(min(${askVentoQuestions.createdAt}) at time zone ${DEFAULT_TIME_ZONE})::date::text`

// Only the asker's own questions, in their own group: anyone else's conversation is "not found".
const mine = (access: Access) =>
  and(
    eq(askVentoQuestions.organizationId, access.organizationId),
    eq(askVentoQuestions.memberId, access.memberId),
  )

const notFound = () => new ORPCError('NOT_FOUND', { message: 'That conversation was not found.' })

// A conversation's questions, oldest first (pending ones included when asked for).
async function questionsOf(db: Reader, access: Access, conversationId: string) {
  return db
    .select()
    .from(askVentoQuestions)
    .where(and(mine(access), eq(askVentoQuestions.conversationId, conversationId)))
    .orderBy(asc(askVentoQuestions.createdAt), asc(askVentoQuestions.id))
}

const startedOn = (rows: Row[]) =>
  rows[0] ? calendarDateIn(DEFAULT_TIME_ZONE, rows[0].createdAt) : null

// Only answers go to the model as history: a failure's plain message would teach it nothing.
const historyOf = (rows: Row[]): AskVentoTurn[] =>
  rows
    .filter((r) => r.outcome === 'answered' || r.outcome === 'cant_answer')
    .map((r) => ({ question: r.question, answer: r.answer }))

type Reserve = {
  question: string
  propertyId: string | null
  conversationId: string | null
  model: string
  today: string
}
type Reserved = {
  id: string
  conversationId: string
  followUp: boolean
  startedFresh: boolean
  propertyId: string | null
  history: AskVentoTurn[]
}

// Holds the person's place in today's limit before the model runs: one person's asks queue on an
// advisory lock for the count, the conversation's size and the pending row, so parallel asks can't
// all pass the limit or the 10 questions together.
async function reserve(db: Database, access: Access, slot: Reserve): Promise<Reserved> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`ask_vento:${access.organizationId}:${access.memberId}`}, 0))`,
    )
    const limit = await dailyLimitOf(tx, access.organizationId)
    if ((await askedToday(tx, access, slot.today)) >= limit) {
      throw new ORPCError('TOO_MANY_REQUESTS', {
        message: askVentoLimitReached(limit),
        data: { code: 'DAILY_LIMIT' },
      })
    }
    const id = newId()
    let turn: Omit<Reserved, 'id'> = {
      conversationId: id,
      followUp: false,
      startedFresh: false,
      propertyId: slot.propertyId,
      history: [],
    }
    if (slot.conversationId) {
      const rows = await questionsOf(tx, access, slot.conversationId)
      const [first] = rows
      if (!first) throw notFound()
      if (startedOn(rows) !== slot.today) {
        throw new ORPCError('BAD_REQUEST', {
          message: ASK_VENTO_OLD_CONVERSATION,
          data: { code: 'OLD_CONVERSATION' },
        })
      }
      // The 11th question starts a new conversation, about the same hotel.
      turn =
        rows.length >= ASK_VENTO_RULES.perConversation
          ? { ...turn, startedFresh: true, propertyId: first.propertyId }
          : {
              conversationId: first.conversationId,
              followUp: true,
              startedFresh: false,
              propertyId: first.propertyId,
              history: historyOf(rows),
            }
    }
    const [row] = await tx
      .insert(askVentoQuestions)
      .values({
        id,
        conversationId: turn.conversationId,
        organizationId: access.organizationId,
        memberId: access.memberId,
        propertyId: turn.propertyId,
        question: slot.question,
        answer: '',
        model: slot.model,
        outcome: 'pending',
        // Taken after the lock, so a conversation's order is the order its questions got in.
        createdAt: new Date(),
      })
      .returning({ id: askVentoQuestions.id })
    if (!row) throw new Error('Ask Vento question not reserved')
    return { id: row.id, ...turn }
  })
}

type Finish = Ending & {
  tools: string[]
  model: string
  usage: { inputTokens: number; outputTokens: number } | null
  followUp: boolean
}

// The answer, or the plain message after a failure or the time limit, replaces the pending row,
// with the audit event in the same transaction.
async function finish(
  db: Database,
  access: Access,
  id: string,
  propertyId: string | null,
  end: Finish,
) {
  return db.transaction(async (tx) => {
    const [stored] = await tx
      .update(askVentoQuestions)
      .set({
        answer: end.answer,
        links: end.links,
        suggestions: end.suggestions,
        tools: end.tools,
        model: end.model,
        inputTokens: end.usage?.inputTokens ?? 0,
        outputTokens: end.usage?.outputTokens ?? 0,
        outcome: end.outcome,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(askVentoQuestions.id, id),
          eq(askVentoQuestions.organizationId, access.organizationId),
        ),
      )
      .returning()
    if (!stored) throw new Error('Ask Vento question not stored')
    await recordAudit(tx, access, {
      action: 'ask_vento.asked',
      entityType: 'ask_vento_question',
      entityId: stored.id,
      propertyId,
      after: { tools: end.tools, outcome: end.outcome, model: end.model, followUp: end.followUp },
    })
    return stored
  })
}

export async function askVento(
  deps: AskVentoDeps,
  access: Access,
  raw: AskVentoInput,
): Promise<AskVentoAsked> {
  requireAskVento(access)
  const input = askVentoInputSchema.parse(raw)
  const { db } = deps
  // A hotel outside the person's access (or another group's) is "not found" here. A follow-up's
  // hotel is its conversation's, checked once the conversation is read.
  if (input.propertyId && !input.conversationId) await hotelsInView(db, access, input.propertyId)
  const today = calendarDateIn(DEFAULT_TIME_ZONE)
  const modelName = deps.model?.name ?? 'none'
  const slot = await reserve(db, access, {
    question: input.question,
    propertyId: input.propertyId,
    conversationId: input.conversationId ?? null,
    model: modelName,
    today,
  })
  const state: ToolState = { used: [], links: [] }
  const ended = (end: Omit<Finish, 'followUp'>) =>
    finish(db, access, slot.id, slot.propertyId, { ...end, followUp: slot.followUp })
  try {
    if (slot.propertyId) await hotelsInView(db, access, slot.propertyId)
    const { live, notLive } = await hotelsInView(db, access, null)
    const visible = [...live, ...notLive].sort((a, b) => a.name.localeCompare(b.name))
    const inView = visible.find((h) => h.id === slot.propertyId) ?? null
    const handler = toolHandler(
      { db, access, visible, inView, today, support: deps.support },
      state,
    )
    const request = {
      instructions: ASK_VENTO_INSTRUCTIONS,
      context: contextOf(visible, inView, today, access),
      history: slot.history,
      question: input.question,
      tools: ASK_VENTO_TOOLS,
    }
    const reply = await runModel(deps, (model, signal) =>
      model.answer(request, handler, { signal, maxRounds: ASK_VENTO_RULES.maxRounds }),
    )
    const failed = reply instanceof AskVentoUnavailable
    const row = await ended({
      ...endingOf(reply, state),
      tools: state.used,
      model: failed ? modelName : reply.model,
      usage: failed ? null : reply.usage,
    })
    return { ...answerOf(row), startedFresh: slot.startedFresh }
  } catch (error) {
    // Never leave the slot pending: it ends as an error, and the error goes on up.
    await ended({
      outcome: 'error',
      answer: ASK_VENTO_UNAVAILABLE,
      links: [],
      suggestions: [],
      tools: state.used,
      model: modelName,
      usage: null,
    }).catch((e: unknown) => reportError(e, 'ask_vento.finish'))
    throw error
  }
}

export async function conversation(
  db: Reader,
  access: Access,
  raw: AskVentoConversationInput,
): Promise<AskVentoConversation> {
  requireAskVento(access)
  const input = askVentoConversationInputSchema.parse(raw)
  const rows = (await questionsOf(db, access, input.conversationId)).filter(
    (r) => r.outcome !== 'pending',
  )
  const [first] = rows
  if (!first) throw notFound()
  return {
    conversationId: first.conversationId,
    propertyId: first.propertyId,
    canContinue: startedOn(rows) === calendarDateIn(DEFAULT_TIME_ZONE),
    questions: rows.map(answerOf),
  }
}

export async function recentQuestions(
  db: Reader,
  access: Access,
  raw: AskVentoRecentInput,
): Promise<AskVentoRecent> {
  requireAskVento(access)
  const input = askVentoRecentInputSchema.parse(raw)
  const finished = and(mine(access), ne(askVentoQuestions.outcome, 'pending'))
  const lastAsked = sql<Date>`max(${askVentoQuestions.createdAt})`
  const [groups, [total]] = await Promise.all([
    db
      .select({
        conversationId: askVentoQuestions.conversationId,
        questions: sql<number>`count(*)::int`,
        lastAsked,
        startedOn: lagosDay,
      })
      .from(askVentoQuestions)
      .where(finished)
      .groupBy(askVentoQuestions.conversationId)
      .orderBy(desc(lastAsked), desc(askVentoQuestions.conversationId))
      .limit(input.pageSize)
      .offset(pageOffset(input)),
    db
      .select({ n: sql<number>`count(distinct ${askVentoQuestions.conversationId})::int` })
      .from(askVentoQuestions)
      .where(finished),
  ])
  // Each conversation is named by its first question (its id is the conversation's).
  const ids = groups.map((g) => g.conversationId)
  const firsts = ids.length
    ? await db
        .select({
          id: askVentoQuestions.id,
          question: askVentoQuestions.question,
          propertyId: askVentoQuestions.propertyId,
        })
        .from(askVentoQuestions)
        .where(and(mine(access), inArray(askVentoQuestions.id, ids)))
    : []
  const firstOf = new Map(firsts.map((f) => [f.id, f]))
  const today = calendarDateIn(DEFAULT_TIME_ZONE)
  return {
    items: groups.map((g) => ({
      conversationId: g.conversationId,
      question: firstOf.get(g.conversationId)?.question ?? '',
      questions: g.questions,
      propertyId: firstOf.get(g.conversationId)?.propertyId ?? null,
      askedAt: new Date(g.lastAsked).toISOString(),
      canContinue: g.startedOn === today,
    })),
    page: input.page,
    pageSize: input.pageSize,
    total: total?.n ?? 0,
  }
}
