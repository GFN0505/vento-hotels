// Problems: failed guest messages, statement and payslip emails, and failed background jobs over
// the last 7 days, so Vento spots them before a hotel calls. Never a message's text or recipient.

import { Empty, LoadError, Loading, PageTitle, Table, td, th } from '@admin/components/page'
import { orpc } from '@admin/lib/api'
import { dateTime } from '@admin/lib/format'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { CheckCircle2 } from 'lucide-react'
import { Pagination } from '@/components/ui/pagination'
import { StatusBadge } from '@/components/ui/status-badge'

const route = getRouteApi('/staff/problems')
const KIND = {
  guest_message: 'Guest message',
  statement_email: 'Statement email',
  payslip_email: 'Payslip email',
  job: 'Background job',
} as const

export function ProblemsPage() {
  const { page = 1 } = route.useSearch()
  const navigate = useNavigate({ from: '/problems' })
  const problems = useQuery(orpc.problems.list.queryOptions({ input: { page } }))
  return (
    <>
      <PageTitle
        title="Problems"
        description="Sends and background jobs that failed in the last 7 days, newest first."
      />
      {problems.isPending ? (
        <Loading />
      ) : problems.isError ? (
        <LoadError error={problems.error} onRetry={() => void problems.refetch()} />
      ) : problems.data.items.length === 0 ? (
        <Empty icon={CheckCircle2} title="Nothing failed in the last 7 days">
          Messages, emails and background jobs are going out normally.
        </Empty>
      ) : (
        <>
          <Table label="Failed sends and jobs">
            <thead>
              <tr>
                <th className={th}>When</th>
                <th className={th}>What</th>
                <th className={th}>Group and hotel</th>
                <th className={th}>Why it failed</th>
                <th className={`${th} text-right`}>Tries</th>
              </tr>
            </thead>
            <tbody>
              {problems.data.items.map((row) => (
                <tr key={`${row.kind}-${row.id}`}>
                  <td className={`${td} whitespace-nowrap`}>{dateTime(row.at)}</td>
                  <td className={td}>
                    <StatusBadge tone="rose">{KIND[row.kind]}</StatusBadge>
                    <div className="mt-1">{row.what}</div>
                  </td>
                  <td className={td}>
                    {row.groupName ?? 'Vento'}
                    {row.hotelName ? (
                      <div className="text-[12px] text-text-3">{row.hotelName}</div>
                    ) : null}
                  </td>
                  <td className={`${td} max-w-[360px] break-words text-text-2`}>
                    {row.reason}
                    {row.error ? (
                      <details className="mt-1 text-[12px] text-text-3">
                        <summary className="cursor-pointer text-text-2">Details</summary>
                        <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-sm bg-surface-2 p-2 font-mono text-[12px]">
                          {row.error}
                        </pre>
                      </details>
                    ) : null}
                  </td>
                  <td className={`${td} num text-right`}>{row.tries ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <div className="mt-4">
            <Pagination
              page={problems.data.page}
              pageSize={problems.data.pageSize}
              total={problems.data.total}
              onPage={(next) => void navigate({ search: { page: next } })}
            />
          </div>
        </>
      )}
    </>
  )
}
