// The answer (specs: "/ask" in stage-6-ask-vento.md and stage-6-ask-vento-follow-ups.md): the
// conversation's questions and answers in order, then "Looking at your figures…" while the newest
// one thinks. Each answer has up to three buttons to the pages that show the figures (built by Vento
// from the tools, never by the model); each first switches the hotel to the one the figures are
// for. Advice comes after the figures in a quieter block headed Suggestion, with "A suggestion from
// Vento — check before acting." (stage-6-ask-vento-whole-hotel.md). Announced politely.
import { useNavigate } from '@tanstack/react-router'
import { ASK_VENTO_SUGGESTION_NOTE, type AskVentoAnswer, type AskVentoLink } from '@vento/shared'
import { ArrowRight, Lightbulb, Sparkles } from 'lucide-react'
import { useProperty } from '@/components/shell/property-context'

// The newest question while it is in flight, or how it failed; `none` once it is answered.
export type AnswerState =
  | { kind: 'none' }
  | { kind: 'thinking'; question: string }
  | { kind: 'failed'; question: string; message: string }

function LinkButton({ link }: { link: AskVentoLink }) {
  const navigate = useNavigate()
  const { properties, canSeeAll, select, selectAll } = useProperty()
  const open = () => {
    if (link.propertyId && properties.some((p) => p.id === link.propertyId)) {
      select(link.propertyId)
    } else if (link.propertyId === null && canSeeAll) {
      selectAll()
    }
    // The page and its filters come from the tool that read the figures.
    void navigate({ to: link.to, search: link.search as never })
  }
  return (
    <button type="button" className="av-link" onClick={open}>
      {link.label}
      <ArrowRight aria-hidden="true" strokeWidth={2} />
    </button>
  )
}

function Turn({ answer }: { answer: AskVentoAnswer }) {
  return (
    <div className="av-turn">
      <p className="av-question">{answer.question}</p>
      <p className="av-words">{answer.answer}</p>
      {answer.links.length > 0 ? (
        <div className="av-links">
          {answer.links.map((link) => (
            <LinkButton
              key={`${link.to}${JSON.stringify(link.search)}${link.propertyId}`}
              link={link}
            />
          ))}
        </div>
      ) : null}
      {answer.suggestions.length > 0 ? <Suggestions items={answer.suggestions} /> : null}
    </div>
  )
}

function Suggestions({ items }: { items: readonly string[] }) {
  return (
    <aside className="av-suggest" aria-label="Suggestion">
      <p className="av-suggest-h">
        <Lightbulb aria-hidden="true" strokeWidth={1.9} />
        Suggestion
      </p>
      <ul className="av-suggest-list">
        {items.map((item, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a stored answer's suggestions never reorder, and two can read the same
          <li key={`${index}-${item}`}>{item}</li>
        ))}
      </ul>
      <p className="av-suggest-note">{ASK_VENTO_SUGGESTION_NOTE}</p>
    </aside>
  )
}

type Props = { turns: readonly AskVentoAnswer[]; state: AnswerState; notice?: string | null }

export function AnswerCard({ turns, state, notice }: Props) {
  const empty = turns.length === 0 && state.kind === 'none'
  return (
    <section className="av-card av-answer" aria-labelledby="ask-vento-answer">
      <h2 id="ask-vento-answer" className="sr-only">
        Answer
      </h2>
      <div aria-live="polite" aria-busy={state.kind === 'thinking'} className="av-turns">
        {notice ? <p className="av-fresh">{notice}</p> : null}
        {empty ? (
          <p className="av-hint">
            Ask about rooms, revenue, bookings, housekeeping, maintenance, the restaurant and bar,
            stores, money, staff and approvals, or ask for advice.
          </p>
        ) : null}
        {turns.map((answer) => (
          <Turn key={answer.id} answer={answer} />
        ))}
        {state.kind === 'thinking' ? (
          <div className="av-turn av-now">
            <p className="av-question">{state.question}</p>
            <p className="av-thinking">
              <Sparkles aria-hidden="true" strokeWidth={1.9} />
              Looking at your figures…
            </p>
          </div>
        ) : state.kind === 'failed' ? (
          <div className="av-turn av-now">
            <p className="av-question">{state.question}</p>
            <p role="alert" className="av-failed">
              {state.message}
            </p>
          </div>
        ) : null}
      </div>
    </section>
  )
}
