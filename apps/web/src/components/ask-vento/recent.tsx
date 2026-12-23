// The person's own recent conversations (spec: "/ask"), newest first, each named by its first
// question with "3 questions" when there's more than one; tap one to see the whole conversation.
// No one else's questions are ever listed (the API reads only the asker's).
import type { AskVentoRecentItem } from '@vento/shared'
import { Button } from '@/components/ui/button'

const when = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Africa/Lagos',
})

type Props = {
  items: AskVentoRecentItem[] | undefined
  loading: boolean
  failed: boolean
  onRetry: () => void
  selectedId: string | undefined
  onOpen: (conversationId: string) => void
}

export function RecentQuestions({ items, loading, failed, onRetry, selectedId, onOpen }: Props) {
  return (
    <section className="av-card" aria-labelledby="ask-vento-recent">
      <h2 id="ask-vento-recent" className="av-card-t">
        Your recent questions
      </h2>
      {loading ? (
        <div className="av-bones" role="status" aria-label="Loading your questions">
          <span className="av-bone" />
          <span className="av-bone" />
          <span className="av-bone" />
        </div>
      ) : failed ? (
        <div role="alert" className="av-quiet">
          <p>Couldn't load your questions. Try again.</p>
          <Button onClick={onRetry}>Try again</Button>
        </div>
      ) : !items || items.length === 0 ? (
        <p className="av-quiet">Your questions show here. Only you see them.</p>
      ) : (
        <ul className="av-recent">
          {items.map((item) => (
            <li key={item.conversationId}>
              <button
                type="button"
                className="av-recent-item"
                aria-current={item.conversationId === selectedId ? 'true' : undefined}
                onClick={() => onOpen(item.conversationId)}
              >
                <span className="av-recent-q">{item.question}</span>
                {item.questions > 1 ? (
                  <span className="av-recent-n">{item.questions} questions</span>
                ) : null}
                <span className="av-recent-at">{when.format(new Date(item.askedAt))}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
