// Compare two possible duplicates and merge them (Stage 4 brick 9). The pair lives in the URL.
import { createFileRoute } from '@tanstack/react-router'
import { MergePage } from '@/components/guests/merge-page'

const ID = /^[0-9a-f-]{36}$/

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): { a?: string; b?: string } {
  return {
    ...(typeof search.a === 'string' && ID.test(search.a) ? { a: search.a } : {}),
    ...(typeof search.b === 'string' && ID.test(search.b) ? { b: search.b } : {}),
  }
}

export const Route = createFileRoute('/_app/guests/merge')({
  staticData: { title: 'Merge guests' },
  validateSearch: readSearch,
  component: MergeRoute,
})

function MergeRoute() {
  const { a, b } = Route.useSearch()
  return <MergePage key={`${a}-${b}`} a={a} b={b} />
}
