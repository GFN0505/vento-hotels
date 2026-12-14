// Finance › Overview (spec: docs/specs/stage-5-finance-home.md): the money at a glance. The ledger
// that used to open here lives at /finance/accounting; old links with its search (?tab=, ?journal=,
// ?source=…) are sent there with their search kept.
import { createFileRoute, redirect } from '@tanstack/react-router'
import { OverviewPage } from '@/components/finance-overview/overview-page'
import { readLedgerSearch } from '@/components/ledger/search'

export const Route = createFileRoute('/_app/finance/')({
  staticData: { title: 'Finance' },
  // Hand-written rather than zod: route options load with the first page (bundle-budget.json).
  validateSearch: readLedgerSearch,
  beforeLoad: ({ search }) => {
    if (Object.values(search).some((value) => value !== undefined)) {
      throw redirect({ to: '/finance/accounting', search, replace: true })
    }
  },
  component: OverviewPage,
})
