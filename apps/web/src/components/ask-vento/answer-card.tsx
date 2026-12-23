// The answer (spec: "/ask"): "Looking at your figures…" while it thinks, then the sentences and up
// to three buttons to the pages that show the figures (built by Vento from the tools, never by the
// model). Each button first switches the hotel to the one the figures are for. Announced politely.
import { useNavigate } from '@tanstack/react-router'
import type { AskVentoAnswer, AskVentoLink } from '@vento/shared'
import { ArrowRight, Sparkles } from 'lucide-react'
import { useProperty } from '@/components/shell/property-context'

export type AnswerState =
  | { kind: 'empty' }
  | { kind: 'thinking'; question: string }
  | { kind: 'failed'; question: string; message: string }
  | { kind: 'answer'; answer: AskVentoAnswer }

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

export function AnswerCard({ state }: { state: AnswerState }) {
  return (
    <section className="av-card av-answer" aria-labelledby="ask-vento-answer">
      <h2 id="ask-vento-answer" className="sr-only">
        Answer
      </h2>
      <div aria-live="polite" aria-busy={state.kind === 'thinking'}>
        {state.kind === 'empty' ? (
          <p className="av-hint">
            Ask about room figures, revenue, bookings ahead, discounts and voids, money companies
            owe, or today at a hotel.
          </p>
        ) : state.kind === 'thinking' ? (
          <>
            <p className="av-question">{state.question}</p>
            <p className="av-thinking">
              <Sparkles aria-hidden="true" strokeWidth={1.9} />
              Looking at your figures…
            </p>
          </>
        ) : state.kind === 'failed' ? (
          <>
            <p className="av-question">{state.question}</p>
            <p role="alert" className="av-failed">
              {state.message}
            </p>
          </>
        ) : (
          <>
            <p className="av-question">{state.answer.question}</p>
            <p className="av-words">{state.answer.answer}</p>
            {state.answer.links.length > 0 ? (
              <div className="av-links">
                {state.answer.links.map((link) => (
                  <LinkButton
                    key={`${link.to}${JSON.stringify(link.search)}${link.propertyId}`}
                    link={link}
                  />
                ))}
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  )
}
