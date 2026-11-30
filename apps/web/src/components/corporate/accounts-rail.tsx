// The account list beside an account on wide screens (design #10's left card): each account with its
// credit meter, the one open highlighted. The list query is the list page's, so it's usually cached.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Card } from '@/components/ui/card'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useMediaQuery } from '@/lib/media'
import { CreditMeter } from './credit-meter'

export function AccountsRail({
  propertyId,
  current,
}: {
  propertyId: string | undefined
  current: string
}) {
  const wide = useMediaQuery('(min-width: 1536px)')
  const list = useQuery({
    ...orpc.corporate.list.queryOptions({
      input: { propertyId, segment: 'all', page: 1, pageSize: 50 },
    }),
    enabled: wide,
  })
  if (!wide) return null
  const data = list.data
  return (
    <Card className="sticky top-4 flex max-h-[calc(100dvh-8rem)] flex-col overflow-hidden">
      <div className="flex items-baseline justify-between border-b border-border px-4 py-3">
        <h2 className="text-[15px] font-semibold">Accounts</h2>
        {data ? <span className="num text-sm text-text-3">{data.total}</span> : null}
      </div>
      <nav aria-label="Corporate accounts" className="min-h-0 overflow-y-auto">
        {data ? (
          <ul className="divide-y divide-border">
            {data.items.map((row) => (
              <li key={row.id}>
                <Link
                  to="/corporate/$accountId"
                  params={{ accountId: row.id }}
                  aria-current={row.id === current ? 'page' : undefined}
                  className={cn(
                    'flex flex-col gap-1.5 px-4 py-3 hover:bg-surface-2/60',
                    row.id === current && 'bg-pri-soft hover:bg-pri-soft',
                  )}
                >
                  <span className="truncate font-medium" title={row.name}>
                    {row.name}
                  </span>
                  <CreditMeter credit={row.credit} name={row.name} />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div role="status" aria-label="Loading accounts" className="flex flex-col gap-3 p-4">
            {['a', 'b', 'c'].map((key) => (
              <span key={key} className="h-10 animate-pulse rounded-sm bg-surface-2" />
            ))}
          </div>
        )}
      </nav>
    </Card>
  )
}
