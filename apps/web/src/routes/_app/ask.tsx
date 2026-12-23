// Ask Vento (spec: docs/specs/stage-6-ask-vento.md): the owner's question in plain words, answered
// from Vento's figures. Behind its own switch inside Executive analytics (a paid add-on). A question
// from Home arrives as ?q=; the answer shown lives in the URL as ?id=.
import { createFileRoute } from '@tanstack/react-router'
import { AskPage, type AskSearch } from '@/components/ask-vento/ask-page'
import { FeatureGate } from '@/components/feature-gate'

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): AskSearch {
  const out: AskSearch = {}
  if (typeof search.q === 'string' && search.q.trim()) out.q = search.q.slice(0, 300)
  if (typeof search.id === 'string' && /^[0-9a-f-]{36}$/.test(search.id)) out.id = search.id
  return out
}

export const Route = createFileRoute('/_app/ask')({
  staticData: { title: 'Ask Vento' },
  validateSearch: readSearch,
  component: AskRoute,
})

function AskRoute() {
  const search = Route.useSearch()
  return (
    <FeatureGate feature="ask_vento">
      <AskPage search={search} />
    </FeatureGate>
  )
}
