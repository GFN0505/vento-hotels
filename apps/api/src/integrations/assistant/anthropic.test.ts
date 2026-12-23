// The Anthropic adapter against a stubbed SDK call (never the real API): the request's shape (model,
// strict tools with auto choice, the cached hotel facts before the per-turn context, adaptive
// thinking at low effort, server-side fallbacks), the tool loop (thinking blocks sent back as they
// came, results as JSON), the stop reasons checked before the content, and the SDK's typed errors.
import Anthropic from '@anthropic-ai/sdk'
import { describe, expect, it } from 'vitest'
import { ASSISTANT_TOOLS } from '../../assistant/tools.ts'
import {
  AnthropicAssistantModel,
  ASSISTANT_MODEL,
  type CreateMessage,
  messagesOf,
} from './anthropic.ts'
import { type AssistantRequest, AssistantUnavailable, type ToolHandler } from './provider.ts'

type Params = Parameters<CreateMessage>[0]
type Message = Awaited<ReturnType<CreateMessage>>

const REQUEST: AssistantRequest = {
  instructions: 'You are the booking assistant of Kora Victoria Island.',
  context: 'Today at the hotel: 2026-12-13.',
  history: [
    { role: 'hotel', text: 'Welcome to Kora!' },
    { role: 'guest', text: 'Hi, a room for 20–22 Dec? 2 adults.' },
  ],
  tools: ASSISTANT_TOOLS,
}

const usage = {
  input_tokens: 100,
  output_tokens: 20,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 900,
}
function message(content: unknown[], stop_reason: string): Message {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: ASSISTANT_MODEL,
    content,
    stop_reason,
    stop_sequence: null,
    usage,
  } as unknown as Message
}

function stub(replies: (Message | Error)[]) {
  const calls: Params[] = []
  const create: CreateMessage = async (params) => {
    // The adapter reuses its messages array; keep what was sent at the time.
    calls.push(structuredClone(params))
    const next = replies.shift()
    if (!next) throw new Error('no more replies')
    if (next instanceof Error) throw next
    return next
  }
  return { create, calls }
}

const run = (create: CreateMessage, tools: ToolHandler = async () => ({ output: { ok: true } })) =>
  new AnthropicAssistantModel(create).reply(REQUEST, tools, {
    signal: new AbortController().signal,
    maxRounds: 4,
  })

describe('Anthropic booking assistant adapter', () => {
  it('asks Sonnet 5.5 with strict tools, cached facts, adaptive thinking and fallbacks', async () => {
    const { create, calls } = stub([message([{ type: 'text', text: 'Hello!' }], 'end_turn')])
    const reply = await run(create)
    expect(reply).toMatchObject({ kind: 'text', text: 'Hello!', model: ASSISTANT_MODEL })
    expect(reply.usage).toEqual({ inputTokens: 1000, outputTokens: 20 })
    const [params] = calls
    expect(params).toMatchObject({
      model: 'claude-sonnet-5-5',
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort: 'low' },
      tool_choice: { type: 'auto' },
      system: [
        { type: 'text', text: REQUEST.instructions, cache_control: { type: 'ephemeral' } },
        { type: 'text', text: REQUEST.context },
      ],
    })
    expect(params?.thinking).not.toEqual({ type: 'disabled' })
    expect(params?.tools?.map((tool) => ('name' in tool ? tool.name : ''))).toEqual([
      'check_availability',
      'build_booking_link',
      'hand_over',
    ])
    for (const tool of params?.tools ?? []) expect(tool).toMatchObject({ strict: true })
    // The chat starts with the guest: the hotel's earlier line is left out.
    expect(params?.messages).toEqual([
      { role: 'user', content: 'Hi, a room for 20–22 Dec? 2 adults.' },
    ])
  })

  it('asks Haiku 5.5 without fallbacks when the server picks it, and records it', async () => {
    const { create, calls } = stub([message([{ type: 'text', text: 'Hello!' }], 'end_turn')])
    const haiku = new AnthropicAssistantModel(create, 'claude-haiku-5-5')
    expect(haiku.name).toBe('claude-haiku-5-5')
    await haiku.reply(REQUEST, async () => ({ output: {} }), {
      signal: new AbortController().signal,
      maxRounds: 4,
    })
    expect(calls[0]).toMatchObject({ model: 'claude-haiku-5-5', thinking: { type: 'adaptive' } })
    expect(calls[0]).not.toHaveProperty('betas')
    expect(calls[0]).not.toHaveProperty('fallbacks')
    const refused = stub([message([{ type: 'text', text: 'partial' }], 'refusal')])
    expect(
      await new AnthropicAssistantModel(refused.create, 'claude-haiku-5-5').reply(
        REQUEST,
        async () => ({ output: {} }),
        { signal: new AbortController().signal, maxRounds: 4 },
      ),
    ).toMatchObject({ kind: 'refused' })
  })

  it('runs the tools and sends their results back with the thinking unchanged', async () => {
    const thinking = { type: 'thinking', thinking: 'Check dates.', signature: 'sig' }
    const use = {
      type: 'tool_use',
      id: 'toolu_1',
      name: 'check_availability',
      input: {
        arrival: '2026-12-20',
        departure: '2026-12-22',
        adults: 2,
        children: 0,
        rooms: null,
      },
    }
    const { create, calls } = stub([
      message([thinking, use], 'tool_use'),
      message([{ type: 'text', text: 'Deluxe King, ₦357,000.' }], 'end_turn'),
    ])
    const seen: [string, unknown][] = []
    const reply = await run(create, async (name: string, input: unknown) => {
      seen.push([name, input])
      return { output: { total: '357000.00' } }
    })
    expect(reply).toMatchObject({ kind: 'text', text: 'Deluxe King, ₦357,000.' })
    expect(seen).toEqual([['check_availability', use.input]])
    expect(calls[1]?.messages.slice(1)).toEqual([
      { role: 'assistant', content: [thinking, use] },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_1', content: '{"total":"357000.00"}' },
        ],
      },
    ])
  })

  it('stops when a tool hands over, and after 4 rounds', async () => {
    const handOver = {
      type: 'tool_use',
      id: 'toolu_2',
      name: 'hand_over',
      input: { reason: 'discount' },
    }
    const stopped = stub([message([handOver], 'tool_use')])
    expect(
      await run(stopped.create, async () => ({ output: { handedOver: true }, stop: true })),
    ).toMatchObject({ kind: 'stopped' })
    const looping = stub(Array.from({ length: 4 }, () => message([handOver], 'tool_use')))
    expect(await run(looping.create)).toMatchObject({ kind: 'too_many_rounds' })
    expect(looping.calls).toHaveLength(4)
  })

  it('checks refusal and max_tokens before reading any text', async () => {
    const refused = stub([message([{ type: 'text', text: 'partial' }], 'refusal')])
    expect(await run(refused.create)).toMatchObject({ kind: 'refused' })
    const long = stub([message([{ type: 'text', text: 'cut off' }], 'max_tokens')])
    expect(await run(long.create)).toMatchObject({ kind: 'too_long' })
  })

  it('turns the SDK’s typed errors into a reason, never a reply', async () => {
    const headers = new Headers()
    const cases: [Error, string][] = [
      [new Anthropic.RateLimitError(429, undefined, 'slow down', headers), 'rate_limited'],
      [new Anthropic.AuthenticationError(401, undefined, 'bad key', headers), 'auth'],
      [new Anthropic.APIConnectionTimeoutError(), 'timeout'],
      [new Anthropic.InternalServerError(500, undefined, 'oops', headers), 'api'],
    ]
    for (const [error, kind] of cases) {
      const { create } = stub([error])
      await expect(run(create)).rejects.toEqual(new AssistantUnavailable(kind as 'api'))
    }
  })

  it('starts the conversation at the guest’s first message', () => {
    expect(messagesOf([{ role: 'hotel', text: 'Hi' }])).toEqual([])
  })
})
