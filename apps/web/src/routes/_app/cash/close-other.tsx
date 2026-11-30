// Close another person's cashier shift (brick 13): ?shift=<id>, and ?from=night-audit to go back
// to the wizard when it's closed.
import { createFileRoute } from '@tanstack/react-router'
import { CloseOtherPage, type CloseOtherSearch } from '@/components/cash/close-other-page'

const ID = /^[0-9a-f-]{36}$/

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): CloseOtherSearch {
  return {
    shift: typeof search.shift === 'string' && ID.test(search.shift) ? search.shift : undefined,
    from: search.from === 'night-audit' ? 'night-audit' : undefined,
  }
}

export const Route = createFileRoute('/_app/cash/close-other')({
  staticData: { title: 'Close a shift' },
  validateSearch: readSearch,
  component: CloseOtherRoute,
})

function CloseOtherRoute() {
  return <CloseOtherPage search={Route.useSearch()} />
}
