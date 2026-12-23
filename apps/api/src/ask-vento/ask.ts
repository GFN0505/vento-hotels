// askVento.ask and askVento.recent (spec: docs/specs/stage-6-ask-vento.md). One question: a slot
// in the person's daily limit (group configuration, default 40) reserved as a pending row under a
// lock, then the model over the read-only tools within 45 seconds, then the answer, links, tools,
// model and tokens written to that row with the audit event `ask_vento.asked` (never the question's
// words) in one transaction. Recent lists only the asker's own, finished questions.
import { ORPCError } from '@orpc/server'
import {
  ASK_VENTO_CANT_ANSWER,
  ASK_VENTO_DAILY_QUESTIONS_DEFAULT,
  ASK_VENTO_RULES,
  ASK_VENTO_UNAVAILABLE,
  type AskVentoAnswer,
  type AskVentoInput,
  type AskVentoLink,
  type AskVentoOutcome,
  type AskVentoRecent,
  type AskVentoRecentInput,
  askVentoInputSchema,
  askVentoLimitReached,
  askVentoRecentInputSchema,
  calendarDateIn,
  DEFAULT_TIME_ZONE,
  pageOffset,
} from '@vento/shared'
import { and, count, desc, eq, ne, sql } from 'drizzle-orm'
import { hotelsInView, requireAnalytics } from '../analytics/view.ts'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { askVentoQuestions } from '../db/schema/ask-vento.ts'
import { groupSettings } from '../db/schema/exceptions.ts'
import {
  type AskVentoModel,
  type AskVentoReply,
  AskVentoUnavailable,
} from '../integrations/ask-vento/provider.ts'
import { reportError } from '../observability/errors.ts'
import { type Access, requireFeature } from '../tenancy/access.ts'
import { ASK_VENTO_INSTRUCTIONS, contextOf } from './prompt.ts'
import { ASK_VENTO_TOOLS, type ToolState, toolHandler } from './tools.ts'

export type AskVentoDeps = {
  db: Database
  // Unset on a server with no key and no demo: every question gets the plain message.
  model: AskVentoModel | undefined
  timeoutMs?: number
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
    .select({ n: count() })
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

type Ending = { outcome: AskVentoOutcome; answer: string; links: AskVentoLink[] }

function endingOf(reply: AskVentoReply | AskVentoUnavailable, state: ToolState): Ending {
  const plain = (outcome: AskVentoOutcome): Ending => ({
    outcome,
    answer: ASK_VENTO_UNAVAILABLE,
    links: [],
  })
  if (reply instanceof AskVentoUnavailable)
    return plain(reply.kind === 'timeout' ? 'timeout' : 'error')
  if (reply.kind !== 'text') return plain('refused')
  if (!reply.text) return plain('error')
  if (reply.text.startsWith(ASK_VENTO_CANT_ANSWER.slice(0, 30))) {
    return { outcome: 'cant_answer', answer: ASK_VENTO_CANT_ANSWER, links: [] }
  }
  return {
    outcome: 'answered',
    answer: reply.text,
    links: state.links.slice(0, ASK_VENTO_RULES.maxLinks),
  }
}

type Row = typeof askVentoQuestions.$inferSelect

const answerOf = (row: Row): AskVentoAnswer => ({
  id: row.id,
  question: row.question,
  answer: row.answer,
  links: row.links as AskVentoLink[],
  // Recent leaves pending rows out; a pending row is never answered from.
  outcome: row.outcome === 'pending' ? 'error' : row.outcome,
  propertyId: row.propertyId,
  askedAt: row.createdAt.toISOString(),
})

type Reserve = { question: string; propertyId: string | null; model: string; today: string }

// Holds the person's place in today's limit before the model runs: one person's asks queue on an
// advisory lock for the count and the pending row, so parallel asks can't all pass the check.
async function reserve(db: Database, access: Access, slot: Reserve): Promise<string> {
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
    const [row] = await tx
      .insert(askVentoQuestions)
      .values({
        organizationId: access.organizationId,
        memberId: access.memberId,
        propertyId: slot.propertyId,
        question: slot.question,
        answer: '',
        model: slot.model,
        outcome: 'pending',
      })
      .returning({ id: askVentoQuestions.id })
    if (!row) throw new Error('Ask Vento question not reserved')
    return row.id
  })
}

type Finish = Ending & {
  tools: string[]
  model: string
  usage: { inputTokens: number; outputTokens: number } | null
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
      after: { tools: end.tools, outcome: end.outcome, model: end.model },
    })
    return stored
  })
}

export async function askVento(
  deps: AskVentoDeps,
  access: Access,
  raw: AskVentoInput,
): Promise<AskVentoAnswer> {
  requireAskVento(access)
  const input = askVentoInputSchema.parse(raw)
  const { db } = deps
  // A hotel outside the person's access (or another group's) is "not found" here.
  if (input.propertyId) await hotelsInView(db, access, input.propertyId)
  const { live, notLive } = await hotelsInView(db, access, null)
  const visible = [...live, ...notLive].sort((a, b) => a.name.localeCompare(b.name))
  const inView = visible.find((h) => h.id === input.propertyId) ?? null
  const propertyId = inView?.id ?? null
  const today = calendarDateIn(DEFAULT_TIME_ZONE)
  const modelName = deps.model?.name ?? 'none'
  const id = await reserve(db, access, {
    question: input.question,
    propertyId,
    model: modelName,
    today,
  })
  const state: ToolState = { used: [], links: [] }
  try {
    const handler = toolHandler({ db, access, visible, inView, today }, state)
    const request = {
      instructions: ASK_VENTO_INSTRUCTIONS,
      context: contextOf(visible, inView, today),
      question: input.question,
      tools: ASK_VENTO_TOOLS,
    }
    const reply = await runModel(deps, (model, signal) =>
      model.answer(request, handler, { signal, maxRounds: ASK_VENTO_RULES.maxRounds }),
    )
    const failed = reply instanceof AskVentoUnavailable
    const row = await finish(db, access, id, propertyId, {
      ...endingOf(reply, state),
      tools: state.used,
      model: failed ? modelName : reply.model,
      usage: failed ? null : reply.usage,
    })
    return answerOf(row)
  } catch (error) {
    // Never leave the slot pending: it ends as an error, and the error goes on up.
    await finish(db, access, id, propertyId, {
      outcome: 'error',
      answer: ASK_VENTO_UNAVAILABLE,
      links: [],
      tools: state.used,
      model: modelName,
      usage: null,
    }).catch((e: unknown) => reportError(e, 'ask_vento.finish'))
    throw error
  }
}

export async function recentQuestions(
  db: Pick<Database, 'select'>,
  access: Access,
  raw: AskVentoRecentInput,
): Promise<AskVentoRecent> {
  requireAskVento(access)
  const input = askVentoRecentInputSchema.parse(raw)
  const mine = and(
    eq(askVentoQuestions.organizationId, access.organizationId),
    eq(askVentoQuestions.memberId, access.memberId),
    ne(askVentoQuestions.outcome, 'pending'),
  )
  const [rows, [total]] = await Promise.all([
    db
      .select()
      .from(askVentoQuestions)
      .where(mine)
      .orderBy(desc(askVentoQuestions.createdAt), desc(askVentoQuestions.id))
      .limit(input.pageSize)
      .offset(pageOffset(input)),
    db.select({ n: count() }).from(askVentoQuestions).where(mine),
  ])
  return {
    items: rows.map(answerOf),
    page: input.page,
    pageSize: input.pageSize,
    total: total?.n ?? 0,
  }
}
