// Finance › Tax (Stage 5 brick 8): a company's VAT, consumption tax and WHT returns for a month. The
// company and month live in the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { TaxPage } from '@/components/tax/tax-page'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type TaxSearch = { company?: string | undefined; month?: string | undefined }

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): TaxSearch {
  const { company, month } = search
  return {
    company: typeof company === 'string' && UUID.test(company) ? company : undefined,
    month: typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : undefined,
  }
}

export const Route = createFileRoute('/_app/finance/tax/')({
  staticData: { title: 'Tax' },
  validateSearch: readSearch,
  component: TaxRoute,
})

function TaxRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <TaxPage
      company={search.company}
      month={search.month}
      onSearch={(patch) =>
        void navigate({
          search: (prev) => ({ ...prev, ...patch }),
          replace: true,
          resetScroll: false,
        })
      }
    />
  )
}
