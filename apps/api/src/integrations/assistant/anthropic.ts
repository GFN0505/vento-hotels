// The booking assistant on Claude (decision 0039): the official SDK's Messages API with a manual
// tool loop Vento hosts, so every tool reads our own database inside Vento and the loop is the same
// one the mock plays in tests. Sonnet 5.5 at low effort with adaptive thinking, server-side refusal
// fallbacks, strict tools with tool_choice auto (forced tool use is a 400 on this model), and the
// hotel's facts as a cached system block ahead of the per-turn context.
import Anthropic from '@anthropic-ai/sdk'
import {
  type AssistantModel,
  type AssistantReply,
  type AssistantRequest,
  AssistantUnavailable,
  type AssistantUsage,
  type ToolHandler,
} from './provider.ts'

// The default; servers may pick another with ASSISTANT_MODEL (env.ts), e.g. Haiku 5.5 to cut cost.
export const ASSISTANT_MODEL = 'claude-sonnet-5-5'
// Room for adaptive thinking and a short reply; the reply itself is held to 600 characters.
const MAX_TOKENS = 8000
const FALLBACK_BETA = 'server-side-fallback-2026-07-01'

// Server-side refusal fallbacks exist for Opus and Sonnet only; Haiku is asked without them, and a
// refusal there stays a plain refusal.
export function fallbacksFor(model: string): Pick<CreateParams, 'betas' | 'fallbacks'> {
  return /opus|sonnet/i.test(model) ? { betas: [FALLBACK_BETA], fallbacks: 'default' } : {}
}

type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming
type Message = Anthropic.Beta.Messages.BetaMessage
type MessageParam = Anthropic.Beta.Messages.BetaMessageParam
type ToolResultBlock = Anthropic.Beta.Messages.BetaToolResultBlockParam

// The one SDK call the adapter makes; tests pass a stub to check the request's shape.
export type CreateMessage = (
  params: CreateParams,
  options: Anthropic.RequestOptions,
) => Promise<Message>

export function sdkCreate(apiKey: string): CreateMessage {
  // One retry inside the 30-second budget for a dropped connection or an overloaded moment.
  const client = new Anthropic({ apiKey, maxRetries: 1 })
  return (params, options) => client.beta.messages.create(params, options)
}

// The conversation as the Messages API wants it: it must start with the guest.
export function messagesOf(history: AssistantRequest['history']): MessageParam[] {
  const first = history.findIndex((m) => m.role === 'guest')
  if (first < 0) return []
  return history.slice(first).map((m) => ({
    role: m.role === 'guest' ? 'user' : 'assistant',
    content: m.text,
  }))
}

export function requestOf(
  request: AssistantRequest,
  messages: MessageParam[],
  model: string = ASSISTANT_MODEL,
): CreateParams {
  return {
    model,
    max_tokens: MAX_TOKENS,
    ...fallbacksFor(model),
    thinking: { type: 'adaptive' },
    output_config: { effort: 'low' },
    // The rules and hotel facts first, cached; then what changes per turn.
    system: [
      { type: 'text', text: request.instructions, cache_control: { type: 'ephemeral' } },
      { type: 'text', text: request.context },
    ],
    tools: request.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema as Anthropic.Beta.Messages.BetaTool.InputSchema,
      strict: true,
    })),
    tool_choice: { type: 'auto' },
    messages,
  }
}

const usageOf = (message: Message): AssistantUsage => ({
  inputTokens:
    message.usage.input_tokens +
    (message.usage.cache_creation_input_tokens ?? 0) +
    (message.usage.cache_read_input_tokens ?? 0),
  outputTokens: message.usage.output_tokens,
})

const add = (a: AssistantUsage, b: AssistantUsage): AssistantUsage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
})

// The SDK's typed errors, most specific first, as a kind for the log.
export function failureOf(error: unknown, signal: AbortSignal): AssistantUnavailable {
  if (signal.aborted) return new AssistantUnavailable('timeout')
  if (error instanceof Anthropic.APIUserAbortError) return new AssistantUnavailable('timeout')
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return new AssistantUnavailable('timeout')
  }
  if (error instanceof Anthropic.APIConnectionError) return new AssistantUnavailable('connection')
  if (error instanceof Anthropic.RateLimitError) return new AssistantUnavailable('rate_limited')
  if (error instanceof Anthropic.OverloadedError) return new AssistantUnavailable('overloaded')
  if (
    error instanceof Anthropic.AuthenticationError ||
    error instanceof Anthropic.PermissionDeniedError
  ) {
    return new AssistantUnavailable('auth')
  }
  if (error instanceof Anthropic.BadRequestError) return new AssistantUnavailable('bad_request')
  if (error instanceof Anthropic.APIError) return new AssistantUnavailable('api')
  if (error instanceof AssistantUnavailable) return error
  throw error
}

export class AnthropicAssistantModel implements AssistantModel {
  readonly name: string
  readonly #create: CreateMessage

  constructor(create: CreateMessage, model: string = ASSISTANT_MODEL) {
    this.#create = create
    this.name = model
  }

  async reply(
    request: AssistantRequest,
    tools: ToolHandler,
    options: { signal: AbortSignal; maxRounds: number },
  ): Promise<AssistantReply> {
    const messages = messagesOf(request.history)
    let usage: AssistantUsage = { inputTokens: 0, outputTokens: 0 }
    let model: string = this.name
    for (let round = 0; round < options.maxRounds; round++) {
      let response: Message
      try {
        response = await this.#create(requestOf(request, messages, this.name), {
          signal: options.signal,
        })
      } catch (error) {
        throw failureOf(error, options.signal)
      }
      usage = add(usage, usageOf(response))
      model = response.model
      // The stop reason before the content: a refusal or a cut-off reply is never sent.
      if (response.stop_reason === 'refusal') return { kind: 'refused', usage, model }
      if (response.stop_reason === 'max_tokens') return { kind: 'too_long', usage, model }
      const calls = response.content.filter(
        (block): block is Anthropic.Beta.Messages.BetaToolUseBlock => block.type === 'tool_use',
      )
      if (response.stop_reason === 'tool_use' || calls.length > 0) {
        // Thinking blocks go back unchanged, with the tool calls.
        messages.push({ role: 'assistant', content: response.content })
        const results: ToolResultBlock[] = []
        let stop = false
        for (const call of calls) {
          const result = await tools(call.name, call.input)
          stop ||= result.stop === true
          results.push({
            type: 'tool_result',
            tool_use_id: call.id,
            content: JSON.stringify(result.output),
            ...(result.isError ? { is_error: true } : {}),
          })
        }
        if (stop) return { kind: 'stopped', usage, model }
        messages.push({ role: 'user', content: results })
        continue
      }
      if (response.stop_reason === 'pause_turn') {
        messages.push({ role: 'assistant', content: response.content })
        continue
      }
      const text = response.content
        .filter((block): block is Anthropic.Beta.Messages.BetaTextBlock => block.type === 'text')
        .map((block) => block.text)
        .join('\n')
        .trim()
      return { kind: 'text', text, usage, model }
    }
    return { kind: 'too_many_rounds', usage, model }
  }
}
