// Ask Vento (spec: docs/specs/stage-6-ask-vento.md, "/ask"): the question box, the answer card and
// the person's last 20 questions. A question from Home arrives as ?q= and is asked once; the URL
// then names the answer (?id=), so a reload or Back shows it again without asking twice. The hotel
// switch says which hotel the answer is about (All hotels: every hotel the person can see).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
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
  const recentInput = { input: {} }
  const recent = useQuery(orpc.askVento.recent.queryOptions(recentInput))
  const [state, setState] = useState<AnswerState>({ kind: 'empty' })
  const ask = useMutation(
    orpc.askVento.ask.mutationOptions({
      onSuccess: (answer) => {
        setState({ kind: 'answer', answer })
        void navigate({ search: { id: answer.id }, replace: true })
        void queryClient.invalidateQueries({ queryKey: orpc.askVento.recent.key() })
      },
      onError: (error, input) => {
        // The daily limit and "not switched on" read as the API says; anything else plainly.
        const message =
          errorCode(error) === 'DAILY_LIMIT' || (error as { status?: number }).status === 403
            ? problemMessage(error)
            : "Vento couldn't answer just now. Try again."
        setState({ kind: 'failed', question: input.question, message })
      },
    }),
  )
  const run = (question: string) => {
    setState({ kind: 'thinking', question })
    ask.mutate({ question, propertyId: scopePropertyId(scope) ?? null })
  }
  // A question from Home: asked once the hotel switch is ready.
  const asked = useRef(false)
  useEffect(() => {
    if (asked.current || !search.q || !scope) return
    asked.current = true
    run(search.q)
  })
  // An answer named in the URL (a reload, Back, or a tap on a recent question).
  const named = recent.data?.items.find((item) => item.id === search.id)
  const shown: AnswerState =
    state.kind === 'empty' && named ? { kind: 'answer', answer: named } : state

  return (
    <div className="av-page">
      <PageHeader
        title="Ask Vento"
        description="Ask about your hotels in plain words. Answers come from your own figures."
      />
      <div className="av-grid">
        <div className="av-main">
          <div className="av-card av-ask">
            <AskForm onAsk={run} busy={ask.isPending} initial={search.q ?? ''} />
          </div>
          <AnswerCard state={shown} />
        </div>
        <RecentQuestions
          items={recent.data?.items}
          loading={recent.isPending}
          failed={recent.isError}
          onRetry={() => void recent.refetch()}
          selectedId={shown.kind === 'answer' ? shown.answer.id : undefined}
          onOpen={(id) => {
            const item = recent.data?.items.find((i) => i.id === id)
            if (item) setState({ kind: 'answer', answer: item })
            void navigate({ search: { id }, replace: true })
          }}
        />
      </div>
    </div>
  )
}
