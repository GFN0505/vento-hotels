// My shift: open a shift, count it blind, close it (spec: "Open a shift", "My shift", "Count
// blind", "Close"). The page itself loads on demand. `back` is where Open cashier shift came from
// (a Take deposit dialog), to return to once the shift is open (fix brief steps-to-cut 2).
import { createFileRoute } from '@tanstack/react-router'
import { MyShiftPage } from '@/components/cash/my-shift-page'
import { safeRedirect } from '@/lib/redirect'

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): { back?: string | undefined } {
  const back = safeRedirect(search.back)
  return back ? { back } : {}
}

export const Route = createFileRoute('/_app/cash/')({
  // The tab title as soon as navigation starts (components/shell/route-title.ts).
  staticData: { title: 'Cash' },
  validateSearch: readSearch,
  component: CashRoute,
})

function CashRoute() {
  const { back } = Route.useSearch()
  return <MyShiftPage back={back} />
}
