// Recent answers (spec: "Log"): the hotel's last 50 assistant turns, newest first. What the guest
// asked, what the assistant sent and how it ended, with the tools it used, tokens and time behind
// "Details" for when something looks off.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ASSISTANT_OUTCOME_LABELS, type AssistantTurn, handoverWords } from '@vento/shared'
import { ChannelBadge } from '@/components/inbox/channel'
import { ageWords } from '@/components/inbox/format'
import { Card } from '@/components/ui/card'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'

const TONE: Record<AssistantTurn['outcome'], 'emerald' | 'amber' | 'rose'> = {
  answered: 'emerald',
  handed_over: 'amber',
  blocked_price: 'rose',
  error: 'rose',
}

export function RecentAnswers({ propertyId }: { propertyId: string }) {
  const recent = useQuery(orpc.assistant.recent.queryOptions({ input: { propertyId } }))
  return (
    <section aria-labelledby="recent-answers" className="flex flex-col gap-3">
      <div>
        <h2 id="recent-answers" className="text-md font-semibold">
          Recent answers
        </h2>
        <p className="text-sm text-text-2">The last 50, newest first.</p>
      </div>
      {recent.isPending ? (
        <Card className="h-32 animate-pulse p-5" aria-busy="true">
          <span className="sr-only">Loading recent answers</span>
        </Card>
      ) : recent.isError ? (
        <Card className="p-5 text-sm text-ro">{problemMessage(recent.error)}</Card>
      ) : recent.data.items.length === 0 ? (
        <Card className="p-5 text-sm text-text-2">
          No answers yet. When guests write and the assistant is on, its answers show here.
        </Card>
      ) : (
        <Card className="p-0">
          <ul className="flex flex-col divide-y divide-border">
            {recent.data.items.map((turn) => (
              <Turn key={turn.id} turn={turn} />
            ))}
          </ul>
        </Card>
      )}
    </section>
  )
}

function Turn({ turn }: { turn: AssistantTurn }) {
  const outcome =
    turn.outcome === 'handed_over' && turn.reasons.length > 0
      ? `Handed over · ${handoverWords(turn.reasons)}`
      : ASSISTANT_OUTCOME_LABELS[turn.outcome]
  return (
    <li className="flex flex-col gap-2 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link
          to="/inbox"
          search={{ chat: turn.conversationId }}
          className="min-w-0 truncate font-medium text-pri-ink hover:underline max-lg:inline-flex max-lg:min-h-11 max-lg:items-center"
        >
          {turn.guestName}
        </Link>
        <ChannelBadge channel={turn.channel} />
        <StatusBadge tone={TONE[turn.outcome]}>{outcome}</StatusBadge>
        <span className="num ml-auto text-xs text-text-3">{ageWords(turn.at)}</span>
      </div>
      <p className="text-sm break-words text-text-2">
        <span className="font-medium text-text">Guest: </span>
        {turn.question}
      </p>
      {turn.reply ? (
        <p className="text-sm break-words text-text-2">
          <span className="font-medium text-text">Assistant: </span>
          {turn.reply}
        </p>
      ) : null}
      <details className="text-sm text-text-2">
        <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-pri-ink lg:min-h-0">
          Details
        </summary>
        <p className="num mt-1">
          {turn.model} · {turn.inputTokens.toLocaleString('en-GB')} in ·{' '}
          {turn.outputTokens.toLocaleString('en-GB')} out · {(turn.latencyMs / 1000).toFixed(1)} s
        </p>
        {turn.tools.length > 0 ? (
          <ol className="mt-2 flex flex-col gap-2">
            {turn.tools.map((call, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a turn's tool calls are a fixed record
              <li key={`${turn.id}-${index}`}>
                <p className="font-medium text-text">{call.name}</p>
                <pre className="num mt-1 max-h-48 overflow-auto rounded-sm bg-surface-2 p-2 text-xs whitespace-pre-wrap break-all">
                  {JSON.stringify({ input: call.input, output: call.output }, null, 2)}
                </pre>
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-1">No tools used.</p>
        )}
      </details>
    </li>
  )
}
