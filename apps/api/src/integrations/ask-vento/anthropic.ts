// Ask Vento on Claude (decisions 0045, 0046): Haiku 5.5 by default, through the official SDK's Messages API, with the
// tool loop Vento hosts (every tool reads our own database, filtered by the sign-in). Adaptive
// thinking at medium effort, server-side refusal fallbacks, strict tools with tool_choice auto
// (forced tool use is a 400 on this model), the rules as a cached system block before the context.
// A follow-up's earlier questions and answers go in the messages, after the tools and system, so
// the cached prefix stays the same for every question.
import type Anthropic from '@anthropic-ai/sdk'
import { type CreateMessage, failureOf, fallbacksFor } from '../assistant/anthropic.ts'
import type { AssistantUsage } from '../assistant/provider.ts'
import type {
  AskVentoModel,
  AskVentoOptions,
  AskVentoReply,
  AskVentoRequest,
  ToolHandler,
} from './provider.ts'

// The default (decision 0046): Haiku 5.5 gave the same figures as Opus at about a fortieth of the
// cost, since every figure comes from Vento's tools. Servers may pick another with ASK_VENTO_MODEL.
export const ASK_VENTO_MODEL = 'claude-haiku-5-5'
// Room for adaptive thinking over several tool rounds and a four-sentence answer.
const MAX_TOKENS = 16000

type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming
type Message = Anthropic.Beta.Messages.BetaMessage
type MessageParam = Anthropic.Beta.Messages.BetaMessageParam
type ToolResultBlock = Anthropic.Beta.Messages.BetaToolResultBlockParam

export function requestOf(
  request: AskVentoRequest,
  messages: MessageParam[],
  model: string = ASK_VENTO_MODEL,
): CreateParams {
  return {
    model,
    max_tokens: MAX_TOKENS,
    // Opus and Sonnet only; on Haiku a refusal is a plain refusal.
    ...fallbacksFor(model),
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium' },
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

export class AnthropicAskVentoModel implements AskVentoModel {
  readonly name: string
  readonly #create: CreateMessage

  constructor(create: CreateMessage, model: string = ASK_VENTO_MODEL) {
    this.#create = create
    this.name = model
  }

  async answer(
    request: AskVentoRequest,
    tools: ToolHandler,
    options: AskVentoOptions,
  ): Promise<AskVentoReply> {
    // The conversation's earlier questions and answers as plain text, then the new question.
    const messages: MessageParam[] = [
      ...request.history.flatMap((turn): MessageParam[] => [
        { role: 'user', content: turn.question },
        { role: 'assistant', content: turn.answer },
      ]),
      { role: 'user', content: request.question },
    ]
    const usage: AssistantUsage = { inputTokens: 0, outputTokens: 0 }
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
      const used = usageOf(response)
      usage.inputTokens += used.inputTokens
      usage.outputTokens += used.outputTokens
      model = response.model
      // The stop reason before the content: a refusal or a cut-off answer is never shown.
      if (response.stop_reason === 'refusal') return { kind: 'refused', usage, model }
      if (response.stop_reason === 'max_tokens') return { kind: 'too_long', usage, model }
      const calls = response.content.filter(
        (block): block is Anthropic.Beta.Messages.BetaToolUseBlock => block.type === 'tool_use',
      )
      if (response.stop_reason === 'tool_use' || calls.length > 0) {
        // Thinking blocks go back unchanged, with the tool calls.
        messages.push({ role: 'assistant', content: response.content })
        const results: ToolResultBlock[] = []
        for (const call of calls) {
          const result = await tools(call.name, call.input)
          results.push({
            type: 'tool_result',
            tool_use_id: call.id,
            content: JSON.stringify(result.output),
            ...(result.isError ? { is_error: true } : {}),
          })
        }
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
