// The Ask Vento adapter against a stubbed SDK call (never the real API): the request's shape (Opus
// 5.5 by default with server-side fallbacks, Haiku 5.5 without them, strict tools with auto choice,
// the cached rules before the per-question context, adaptive thinking at medium effort, the
// question alone), the tool loop, the stop reasons checked before the content, the round limit and
// the SDK's typed errors.
import Anthropic from '@anthropic-ai/sdk'
import { describe, expect, it } from 'vitest'
import { ASK_VENTO_TOOLS } from '../../ask-vento/tools.ts'
import type { CreateMessage } from '../assistant/anthropic.ts'
import {
  ANSWER_FORMAT,
  AnthropicAskVentoModel,
  ASK_VENTO_MODEL,
  MAX_STRICT_TOOLS,
  replyOf,
} from './anthropic.ts'
import { type AskVentoRequest, AskVentoUnavailable, type ToolHandler } from './provider.ts'

type Params = Parameters<CreateMessage>[0]
type Message = Awaited<ReturnType<CreateMessage>>

const REQUEST: AskVentoRequest = {
  instructions: 'You are Ask Vento.',
  context: 'Today (Lagos): 2026-12-23.',
  history: [],
  question: 'How did we do yesterday?',
  tools: ASK_VENTO_TOOLS,
}

const usage = {
  input_tokens: 100,
  output_tokens: 30,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 900,
}
const message = (content: unknown[], stop_reason: string): Message =>
  ({
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: ASK_VENTO_MODEL,
    content,
    stop_reason,
    stop_sequence: null,
    usage,
  }) as unknown as Message

function stub(replies: (Message | Error)[]) {
  const calls: Params[] = []
  const create: CreateMessage = async (params) => {
    calls.push(structuredClone(params))
    const next = replies.shift()
    if (!next) throw new Error('no more replies')
    if (next instanceof Error) throw next
    return next
  }
  return { create, calls }
}

const run = (
  create: CreateMessage,
  tools: ToolHandler = async () => ({ output: { ok: true } }),
  model?: string,
) =>
  new AnthropicAskVentoModel(create, model).answer(REQUEST, tools, {
    signal: new AbortController().signal,
    maxRounds: 6,
  })

const use = {
  type: 'tool_use',
  id: 'toolu_1',
  name: 'room_figures',
  input: { hotel: null, period: 'yesterday', from: null, to: null },
}
const text = (words: string, stop = 'end_turn') => message([{ type: 'text', text: words }], stop)

describe('Anthropic Ask Vento adapter', () => {
  it('defaults to Haiku 5.5 (decision 0046)', () => {
    expect(ASK_VENTO_MODEL).toBe('claude-haiku-5-5')
  })

  it('asks Opus 5.5 with strict tools, cached rules, adaptive thinking and fallbacks', async () => {
    const { create, calls } = stub([text('Occupancy 78.4%.')])
    const reply = await run(create, undefined, 'claude-opus-5-5')
    // The model the stubbed response reports.
    expect(reply).toMatchObject({ kind: 'text', text: 'Occupancy 78.4%.', model: ASK_VENTO_MODEL })
    expect(reply.usage).toEqual({ inputTokens: 1000, outputTokens: 30 })
    const [params] = calls
    expect(params).toMatchObject({
      model: 'claude-opus-5-5',
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium', format: ANSWER_FORMAT },
      tool_choice: { type: 'auto' },
      system: [
        { type: 'text', text: REQUEST.instructions, cache_control: { type: 'ephemeral' } },
        { type: 'text', text: REQUEST.context },
      ],
      messages: [{ role: 'user', content: 'How did we do yesterday?' }],
    })
    expect(params?.tools?.map((tool) => ('name' in tool ? tool.name : ''))).toEqual(
      ASK_VENTO_TOOLS.map((tool) => tool.name),
    )
    for (const tool of params?.tools ?? []) expect(tool).toMatchObject({ strict: true })
  })

  it('sends no more tools than the grammar takes', () => {
    // 18 strict tools were refused live as "compiled grammar is too large": a new area joins an
    // existing tool as a part (withParts in ask-vento/tools.ts) rather than as a 17th tool.
    expect(ASK_VENTO_TOOLS.length).toBeLessThanOrEqual(MAX_STRICT_TOOLS)
  })

  it('keeps every strict schema within the grammar limits of Claude 5.5 models', () => {
    // At most MAX_STRICT_TOOLS strict tools, 24 optional and 16 union-typed parameters in one request: these
    // schemas use none of either, so adding a tool never reaches the limits.
    const schemas = [...ASK_VENTO_TOOLS.map((tool) => tool.inputSchema), ANSWER_FORMAT.schema]
    for (const schema of schemas) {
      const { properties, required } = schema as {
        properties: Record<string, { type: unknown }>
        required: string[]
      }
      expect(required.sort()).toEqual(Object.keys(properties).sort())
      for (const property of Object.values(properties)) {
        expect(Array.isArray(property.type)).toBe(false)
      }
    }
  })

  it('reads the answer and up to two suggestions from the JSON reply', async () => {
    const json = JSON.stringify({
      answer: 'January has 18% of room nights booked.',
      suggestions: ['Offer a corporate rate.', 'Push midweek on WhatsApp.', 'A third one.'],
    })
    const { create } = stub([text(json)])
    expect(await run(create)).toMatchObject({
      kind: 'text',
      text: 'January has 18% of room nights booked.',
      suggestions: ['Offer a corporate rate.', 'Push midweek on WhatsApp.'],
    })
    expect(replyOf('Just words.')).toEqual({ text: 'Just words.', suggestions: [] })
    expect(replyOf('{"suggestions":["x"]}')).toEqual({ text: '', suggestions: [] })
  })

  it('asks Haiku 5.5 without fallbacks when the server picks it', async () => {
    const { create, calls } = stub([text('Fine.')])
    const haiku = new AnthropicAskVentoModel(create, 'claude-haiku-5-5')
    expect(haiku.name).toBe('claude-haiku-5-5')
    await haiku.answer(REQUEST, async () => ({ output: {} }), {
      signal: new AbortController().signal,
      maxRounds: 6,
    })
    expect(calls[0]).toMatchObject({ model: 'claude-haiku-5-5', tool_choice: { type: 'auto' } })
    expect(calls[0]).not.toHaveProperty('betas')
    expect(calls[0]).not.toHaveProperty('fallbacks')
    const refused = stub([text('partial', 'refusal')])
    expect(await run(refused.create, undefined, 'claude-haiku-5-5')).toMatchObject({
      kind: 'refused',
    })
  })

  it('sends a follow-up after the earlier questions and answers, with the cached prefix unchanged', async () => {
    const { create, calls } = stub([text('Last month: occupancy 64.0%.')])
    const followUp: AskVentoRequest = {
      ...REQUEST,
      history: [
        { question: 'How did we do yesterday?', answer: 'Yesterday: occupancy 78.4%.' },
        { question: 'And Ikeja?', answer: 'Ikeja yesterday: occupancy 61.0%.' },
      ],
      question: 'And last month?',
    }
    await new AnthropicAskVentoModel(create).answer(followUp, async () => ({ output: {} }), {
      signal: new AbortController().signal,
      maxRounds: 6,
    })
    const [params] = calls
    // Tools and the rules come first and stay the same; the conversation follows as text only.
    expect(params?.system).toEqual([
      { type: 'text', text: REQUEST.instructions, cache_control: { type: 'ephemeral' } },
      { type: 'text', text: REQUEST.context },
    ])
    expect(params?.messages).toEqual([
      { role: 'user', content: 'How did we do yesterday?' },
      { role: 'assistant', content: 'Yesterday: occupancy 78.4%.' },
      { role: 'user', content: 'And Ikeja?' },
      { role: 'assistant', content: 'Ikeja yesterday: occupancy 61.0%.' },
      { role: 'user', content: 'And last month?' },
    ])
  })

  it('runs the tools and sends their results back with the thinking unchanged', async () => {
    const thinking = { type: 'thinking', thinking: 'Yesterday.', signature: 'sig' }
    const { create, calls } = stub([message([thinking, use], 'tool_use'), text('Done.')])
    const seen: unknown[] = []
    const reply = await run(create, async (name, input) => {
      seen.push([name, input])
      return { output: { occupancy: '78.4%' } }
    })
    expect(reply).toMatchObject({ kind: 'text', text: 'Done.' })
    expect(seen).toEqual([['room_figures', use.input]])
    expect(calls[1]?.messages.slice(1)).toEqual([
      { role: 'assistant', content: [thinking, use] },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_1', content: '{"occupancy":"78.4%"}' },
        ],
      },
    ])
  })

  it('checks refusal and max_tokens before reading text, and stops after 6 rounds', async () => {
    expect(await run(stub([text('x', 'refusal')]).create)).toMatchObject({ kind: 'refused' })
    expect(await run(stub([text('x', 'max_tokens')]).create)).toMatchObject({ kind: 'too_long' })
    const looping = stub(Array.from({ length: 6 }, () => message([use], 'tool_use')))
    expect(await run(looping.create)).toMatchObject({ kind: 'too_many_rounds' })
    expect(looping.calls).toHaveLength(6)
  })

  it('turns the SDK’s typed errors into a reason, never an answer', async () => {
    const headers = new Headers()
    const cases: [Error, string][] = [
      [new Anthropic.RateLimitError(429, undefined, 'slow down', headers), 'rate_limited'],
      [new Anthropic.APIConnectionTimeoutError(), 'timeout'],
      [new Anthropic.InternalServerError(500, undefined, 'oops', headers), 'api'],
    ]
    for (const [error, kind] of cases) {
      await expect(run(stub([error]).create)).rejects.toEqual(
        new AskVentoUnavailable(kind as 'api'),
      )
    }
  })
})
