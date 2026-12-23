// The question box shared by Home's Ask Vento card and the /ask page: one field (300 characters),
// Ask, and the three sample questions as chips that ask straight away. After an answer on /ask it is
// the follow-up box ("Ask a follow-up…", no chips). Offline, everything is disabled with "Ask Vento
// needs the internet."
import { ASK_VENTO_OFFLINE, ASK_VENTO_RULES, ASK_VENTO_SAMPLES } from '@vento/shared'
import { ArrowUp, WifiOff } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { useOnline } from '@/offline/connection'

type Props = {
  onAsk: (question: string) => void
  busy?: boolean
  initial?: string
  samples?: boolean
  followUp?: boolean
}

export function AskForm({
  onAsk,
  busy = false,
  initial = '',
  samples = true,
  followUp = false,
}: Props) {
  const online = useOnline()
  const [question, setQuestion] = useState(initial)
  const id = useId()
  const off = !online || busy
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const text = question.trim()
    if (text && !off) onAsk(text)
  }
  return (
    <div className="av-form-wrap">
      <form className="av-form" onSubmit={submit}>
        <label htmlFor={id} className="sr-only">
          {followUp ? 'Ask a follow-up' : 'Ask about your hotels'}
        </label>
        <input
          id={id}
          className="av-input"
          type="text"
          value={question}
          maxLength={ASK_VENTO_RULES.maxQuestionLength}
          placeholder={followUp ? 'Ask a follow-up…' : 'Ask about your hotels…'}
          autoComplete="off"
          enterKeyHint="send"
          disabled={!online}
          aria-describedby={online ? undefined : `${id}-offline`}
          onChange={(event) => setQuestion(event.target.value)}
        />
        <button
          type="submit"
          className="av-send"
          disabled={off || question.trim() === ''}
          aria-label="Ask"
        >
          <ArrowUp aria-hidden="true" strokeWidth={2.2} />
        </button>
      </form>
      {online ? null : (
        <p id={`${id}-offline`} className="av-offline">
          <WifiOff aria-hidden="true" strokeWidth={1.8} />
          {ASK_VENTO_OFFLINE}
        </p>
      )}
      {samples && !followUp ? (
        <ul className="av-chips" aria-label="Try asking">
          {ASK_VENTO_SAMPLES.map((sample) => (
            <li key={sample}>
              <button
                type="button"
                className="av-chip"
                disabled={off}
                onClick={() => {
                  setQuestion(sample)
                  onAsk(sample)
                }}
              >
                {sample}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
