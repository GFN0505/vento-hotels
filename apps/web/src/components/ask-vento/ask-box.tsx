// Ask Vento on the owner's and GM's Home (spec: "Home box"): the question box and the sample
// questions. Asking opens /ask, which asks and shows the answer. Lazy-loaded with its stylesheet so
// none of it reaches Home's first page.
import { useNavigate } from '@tanstack/react-router'
import { Sparkles } from 'lucide-react'
import { AskForm } from './ask-form'
import './ask-vento.css'

export function AskBox() {
  const navigate = useNavigate()
  return (
    <section className="av-box" aria-labelledby="ask-vento-home">
      <div className="av-box-h">
        <span className="av-mark" aria-hidden="true">
          <Sparkles strokeWidth={1.9} />
        </span>
        <div>
          <h2 id="ask-vento-home">Ask Vento</h2>
          <p>A short answer from your own figures, with the page that shows them.</p>
        </div>
      </div>
      <AskForm onAsk={(q) => void navigate({ to: '/ask', search: { q } })} />
    </section>
  )
}
