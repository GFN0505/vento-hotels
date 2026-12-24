// One corporate account (design #10): the company shown, the invoice and receipt pages and the open
// sheet live in the URL. Follows the hotel switch.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { AccountPage } from '@/components/corporate/account-page'
import { ACCOUNT_SHEETS, type AccountSearch, type OnSearch } from '@/components/corporate/search'
import { knownIds } from '@/lib/known-id'

const pageOf = (value: unknown) => {
  const page = Number(value)
  return Number.isInteger(page) && page > 1 ? page : undefined
}

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): AccountSearch {
  return {
    company:
      typeof search.company === 'string' && /^[0-9a-f-]{36}$/.test(search.company)
        ? search.company
        : undefined,
    ipage: pageOf(search.ipage),
    rpage: pageOf(search.rpage),
    mpage: pageOf(search.mpage),
    sheet: ACCOUNT_SHEETS.find((s) => s === search.sheet),
  }
}

export const Route = createFileRoute('/_app/corporate/$accountId')({
  beforeLoad: ({ params }) => knownIds(params.accountId),
  staticData: { title: 'Corporate account' },
  validateSearch: readSearch,
  component: AccountRoute,
})

function AccountRoute() {
  const { accountId } = Route.useParams()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch: OnSearch<AccountSearch> = useCallback(
    (patch, options) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: !options?.push,
        resetScroll: false,
      }),
    [navigate],
  )
  return <AccountPage accountId={accountId} search={search} onSearch={onSearch} />
}
