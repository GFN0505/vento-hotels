// Ask Vento's model behind one interface (decision 0045), the booking assistant's pattern (decision
// 0039): Vento hosts the tool loop over its read-only tools; the model only picks the tools and
// writes the sentences. Claude (anthropic.ts) with ANTHROPIC_API_KEY; the scripted mock (mock.ts)
// for tests, local development and the demo. Tool specs, results and failures are the assistant's.
import type { AssistantToolSpec, AssistantUsage, ToolHandler } from '../assistant/provider.ts'

export type {
  AssistantToolSpec as AskVentoToolSpec,
  ToolHandler,
  ToolResult,
} from '../assistant/provider.ts'
export { AssistantUnavailable as AskVentoUnavailable } from '../assistant/provider.ts'

// An earlier question in the conversation and the text of its answer (never its tools' output).
export type AskVentoTurn = { question: string; answer: string }

export type AskVentoRequest = {
  // The rules: the same for every question, so cached.
  instructions: string
  // Per question: today's date, the hotels the person can see and the one in view.
  context: string
  // The conversation so far, oldest first; empty for a new question.
  history: readonly AskVentoTurn[]
  question: string
  tools: readonly AssistantToolSpec[]
}

export type AskVentoReply = {
  usage: AssistantUsage
  model: string
} & ( // The figures in words, and up to two suggestions kept apart from them (brick 1e).
  | { kind: 'text'; text: string; suggestions: string[] }
  // A refusal its fallback didn't rescue, a cut-off reply, or tools past the round limit.
  | { kind: 'refused' | 'too_long' | 'too_many_rounds' }
)

export type AskVentoOptions = { signal: AbortSignal; maxRounds: number }

export interface AskVentoModel {
  // Recorded on each question ("claude-haiku-5-5", "mock").
  readonly name: string
  answer(
    request: AskVentoRequest,
    tools: ToolHandler,
    options: AskVentoOptions,
  ): Promise<AskVentoReply>
}
