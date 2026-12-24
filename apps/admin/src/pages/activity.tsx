// The platform activity trail: who at Vento did what, when, to which group, and why. Read-only.

import { Empty, LoadError, Loading, PageTitle, Table, td, th } from '@admin/components/page'
import { orpc } from '@admin/lib/api'
import { actionWords, clock, dateTime } from '@admin/lib/format'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { History } from 'lucide-react'
import { Pagination } from '@/components/ui/pagination'

const route = getRouteApi('/staff/activity')

function change(before: unknown, after: unknown): string {
  const show = (value: unknown) =>
    value && typeof value === 'object'
      ? Object.entries(value as Record<string, unknown>)
          .filter(([key]) => key !== 'feature' && key !== 'invitationId' && key !== 'staffId')
          .map(([key, v]) => (key === 'endsAt' ? `until ${clock(String(v))}` : String(v ?? '—')))
          .join(', ')
      : ''
  const from = show(before)
  const to = show(after)
  if (from && to) return `${from} → ${to}`
  return to || from
}

export function ActivityPage() {
  const { page = 1 } = route.useSearch()
  const navigate = useNavigate({ from: '/activity' })
  const activity = useQuery(orpc.activity.list.queryOptions({ input: { page } }))
  return (
    <>
      <PageTitle
        title="Activity"
        description="Every change the Vento team made, newest first. Nothing here can be edited or deleted."
      />
      {activity.isPending ? (
        <Loading />
      ) : activity.isError ? (
        <LoadError error={activity.error} onRetry={() => void activity.refetch()} />
      ) : activity.data.items.length === 0 ? (
        <Empty icon={History} title="No Vento changes yet" />
      ) : (
        <>
          <Table label="Vento activity">
            <thead>
              <tr>
                <th className={th}>When</th>
                <th className={th}>Who</th>
                <th className={th}>What</th>
                <th className={th}>Group</th>
                <th className={th}>Change</th>
                <th className={th}>Reason</th>
              </tr>
            </thead>
            <tbody>
              {activity.data.items.map((row) => (
                <tr key={row.id}>
                  <td className={`${td} whitespace-nowrap`}>{dateTime(row.at)}</td>
                  <td className={td}>{row.staffName}</td>
                  <td className={td}>{actionWords(row.action, row.after)}</td>
                  <td className={td}>
                    {row.groupName ?? '—'}
                    {row.hotelName ? (
                      <div className="text-[12px] text-text-3">{row.hotelName}</div>
                    ) : null}
                  </td>
                  <td className={`${td} text-text-2`}>{change(row.before, row.after)}</td>
                  <td className={`${td} text-text-2`}>{row.reason ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <div className="mt-4">
            <Pagination
              page={activity.data.page}
              pageSize={activity.data.pageSize}
              total={activity.data.total}
              onPage={(next) => void navigate({ search: { page: next } })}
            />
          </div>
        </>
      )}
    </>
  )
}
