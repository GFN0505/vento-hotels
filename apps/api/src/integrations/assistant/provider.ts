// The booking assistant's model behind one interface (decision 0039, decision 0011): Vento hosts the
// tool loop, the model only decides which of Vento's tools to call and what to say. The Anthropic
// adapter (anthropic.ts) runs on servers with ANTHROPIC_API_KEY; the mock (mock.ts) plays scripted
// tool calls for tests, local development and the demo, so nothing here needs a key to run.

// A tool as the model sees it: its name, what it's for and a strict JSON schema for its input.
export type AssistantToolSpec = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

// The conversation so far, text only: the guest's messages and the hotel's (people's and the
// assistant's). No phone number, no profile.
export type HistoryMessage = { role: 'guest' | 'hotel'; text: string }

export type AssistantRequest = {
  // The rules and the hotel's facts: the same for every turn at a hotel, so it's cached.
  instructions: string
  // What changes per turn (today's business date, the channel, whether it has written before).
  context: string
  history: HistoryMessage[]
  tools: readonly AssistantToolSpec[]
}

// What Vento's tool answered. `stop`: end the turn now (a hand-over needs no more words).
export type ToolResult = { output: unknown; isError?: boolean; stop?: boolean }
export type ToolHandler = (name: string, input: unknown) => Promise<ToolResult>

export type AssistantUsage = { inputTokens: number; outputTokens: number }

export type AssistantReply = { usage: AssistantUsage; model: string } & (
  | { kind: 'text'; text: string }
  // A tool asked to stop (hand_over).
  | { kind: 'stopped' }
  // The model declined (a refusal its fallback didn't rescue), ran out of tokens, or kept calling
  // tools past the round limit: Vento hands the chat over.
  | { kind: 'refused' | 'too_long' | 'too_many_rounds' }
)

export type AssistantFailure =
  | 'timeout'
  | 'rate_limited'
  | 'overloaded'
  | 'auth'
  | 'bad_request'
  | 'connection'
  | 'api'

// The model couldn't be reached or answered with an error. Only its kind is logged, never the
// conversation.
export class AssistantUnavailable extends Error {
  readonly kind: AssistantFailure

  constructor(kind: AssistantFailure) {
    super(`Assistant model unavailable: ${kind}`)
    this.name = 'AssistantUnavailable'
    this.kind = kind
  }
}

export interface AssistantModel {
  // Recorded on each turn ("claude-sonnet-5-5", "mock").
  readonly name: string
  reply(
    request: AssistantRequest,
    tools: ToolHandler,
    options: { signal: AbortSignal; maxRounds: number },
  ): Promise<AssistantReply>
}
