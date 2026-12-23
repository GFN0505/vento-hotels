// Ask Vento (specs: docs/specs/stage-6-ask-vento.md and stage-6-ask-vento-follow-ups.md, "/ask"):
// the question box, the conversation and the person's recent conversations. A question from Home
// arrives as ?q= and starts a new conversation, asked once; the URL then names the conversation
// (?id=), so a reload or Back shows it again without asking twice. After an answer the box takes a
// follow-up; New question starts over. A conversation from an earlier day is read-only. The hotel
// switch says which hotel a new conversation is about (All hotels: every hotel the person can see).

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  ASK_VENTO_STARTING_FRESH,
  type AskVentoAnswer,
  type AskVentoConversation,
} from '@vento/shared'
import { Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { RowsSkeleton } from '@/components/settings/load-states'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { PageHeader } from '@/components/ui/page-header'
import { orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { scopePropertyId } from '@/lib/scope'
import { AnswerCard, type AnswerState } from './answer-card'
import { AskForm } from './ask-form'
import { RecentQuestions } from './recent'
import './ask-vento.css'

export type AskSearch = { q?: string | undefined; id?: string | undefined }

type Conversation = { id: string; turns: AskVentoAnswer[]; canContinue: boolean }

const NONE: AnswerState = { kind: 'none' }
// The API's own words for these; anything else reads plainly.
const SAYS_ITSELF = new Set(['DAILY_LIMIT', 'OLD_CONVERSATION'])

const fromRead = (read: AskVentoConversation): Conversation => ({
  id: read.conversationId,
  turns: read.questions,
  canContinue: read.canContinue,
})

export function AskPage(props: { search: AskSearch }) {
  useScopedTitle('Ask Vento')
  const me = useMe()
  if (me.isPending) return <RowsSkeleton rows={4} label="Loading Ask Vento" />
  if (!me.can('analytics.view')) {
    return (
      <NoAccess
        what="Ask Vento"
        ask="The owner, GMs and finance can ask Vento. Ask an owner if you need it."
      />
    )
  }
  return <Asking {...props} />
}

function Asking({ search }: { search: AskSearch }) {
  const navigate = useNavigate({ from: '/ask' })
  const queryClient = useQueryClient()
  const { scope } = useProperty()
  const recent = useQuery(orpc.askVento.recent.queryOptions({ input: {} }))
  const [convo, setConvo] = useState<Conversation | null>(null)
  const [state, setState] = useState<AnswerState>(NONE)
  const [notice, setNotice] = useState<string | null>(null)
  // A conversation named in the URL (a reload, Back, or a tap on a recent one).
  const wanted = search.id && search.id !== convo?.id ? search.id : undefined
  const named = useQuery(
    orpc.askVento.conversation.queryOptions({
      input: { conversationId: wanted ?? '' },
      enabled: wanted !== undefined,
    }),
  )
  useEffect(() => {
    if (wanted && named.data?.conversationId === wanted) {
      setConvo(fromRead(named.data))
      setState(NONE)
      setNotice(null)
    }
  }, [wanted, named.data])

  const ask = useMutation(
    orpc.askVento.ask.mutationOptions({
      onSuccess: (answer) => {
        setState(NONE)
        setNotice(answer.startedFresh ? ASK_VENTO_STARTING_FRESH : null)
        setConvo((now) =>
          now && now.id === answer.conversationId
            ? { ...now, turns: [...now.turns, answer] }
            : { id: answer.conversationId, turns: [answer], canContinue: true },
        )
        void navigate({ search: { id: answer.conversationId }, replace: true })
        void queryClient.invalidateQueries({ queryKey: orpc.askVento.recent.key() })
      },
      onError: (error, input) => {
        const code = errorCode(error)
        if (code === 'OLD_CONVERSATION') {
          setConvo((now) => (now ? { ...now, canContinue: false } : now))
        }
        const message =
          (code && SAYS_ITSELF.has(code)) || (error as { status?: number }).status === 403
            ? problemMessage(error)
            : "Vento couldn't answer just now. Try again."
        setState({ kind: 'failed', question: input.question, message })
      },
    }),
  )
  const run = (question: string) => {
    setState({ kind: 'thinking', question })
    setNotice(null)
    ask.mutate({
      question,
      propertyId: scopePropertyId(scope) ?? null,
      ...(convo?.canContinue ? { conversationId: convo.id } : {}),
    })
  }
  const startOver = () => {
    setConvo(null)
    setState(NONE)
    setNotice(null)
    void navigate({ search: {}, replace: true })
  }
  // A question from Home: a new conversation, asked once the hotel switch is ready.
  const asked = useRef(false)
  useEffect(() => {
    if (asked.current || !search.q || !scope) return
    asked.current = true
    run(search.q)
  })

  const turns = convo?.turns ?? []
  const following = turns.length > 0
  const box = (
    <div className="av-card av-ask">
      {convo && !convo.canContinue ? (
        <div className="av-old">
          <p>This conversation is from an earlier day.</p>
          <button type="button" className="av-new" onClick={startOver}>
            <Plus aria-hidden="true" strokeWidth={2} />
            Ask a new question
          </button>
        </div>
      ) : (
        <AskForm
          // A fresh, empty box after each answer and on New question.
          key={`${convo?.id ?? 'new'}-${turns.length}`}
          onAsk={run}
          busy={ask.isPending}
          initial={following ? '' : (search.q ?? '')}
          followUp={following}
        />
      )}
    </div>
  )
  return (
    <div className="av-page">
      <PageHeader
        title="Ask Vento"
        description="Ask about your hotels in plain words. Answers come from your own figures."
      />
      <div className="av-grid">
        <div className="av-main">
          {following ? (
            <div className="av-bar">
              <p className="av-bar-t">
                {turns.length === 1 ? '1 question' : `${turns.length} questions`} in this
                conversation
              </p>
              <button type="button" className="av-new" onClick={startOver}>
                <Plus aria-hidden="true" strokeWidth={2} />
                New question
              </button>
            </div>
          ) : null}
          {following ? null : box}
          <AnswerCard turns={turns} state={state} notice={notice} />
          {following ? box : null}
        </div>
        <RecentQuestions
          items={recent.data?.items}
          loading={recent.isPending}
          failed={recent.isError}
          onRetry={() => void recent.refetch()}
          selectedId={convo?.id}
          onOpen={(id) => {
            if (id !== convo?.id) void navigate({ search: { id }, replace: true })
          }}
        />
      </div>
    </div>
  )
}
