// Groups: every hotel group, searchable, newest first, with failed sends and jobs flagged.

import { Empty, LoadError, Loading, PageTitle, Table, td, th } from '@admin/components/page'
import { orpc } from '@admin/lib/api'
import { day } from '@admin/lib/format'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { AlertTriangle, Building2, Search } from 'lucide-react'
import { type FormEvent, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/field'
import { Pagination } from '@/components/ui/pagination'
import { StatusBadge } from '@/components/ui/status-badge'

const route = getRouteApi('/staff/')

export function GroupsPage() {
  const { q = '', page = 1 } = route.useSearch()
  const navigate = useNavigate({ from: '/' })
  const [text, setText] = useState(q)
  useEffect(() => setText(q), [q])
  const groups = useQuery(orpc.groups.list.queryOptions({ input: { q: q || undefined, page } }))

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void navigate({ search: { q: text.trim() || undefined } })
  }

  return (
    <>
      <PageTitle
        title="Groups"
        description={
          groups.data
            ? `${groups.data.allGroups} hotel ${groups.data.allGroups === 1 ? 'group' : 'groups'} on Vento${q ? ` · ${groups.data.total} ${groups.data.total === 1 ? 'match' : 'matches'} for “${q}”` : ''}`
            : undefined
        }
      />
      {groups.data && groups.data.failedLastDay > 0 ? (
        <Link
          to="/problems"
          className="mb-4 flex items-center gap-2 rounded-md bg-ro-bg px-3 py-2.5 font-medium text-ro hover:underline"
        >
          <AlertTriangle className="size-4" aria-hidden="true" />
          {groups.data.failedLastDay} failed{' '}
          {groups.data.failedLastDay === 1 ? 'send or job' : 'sends or jobs'} in the last 24 hours
        </Link>
      ) : null}
      <search className="mb-4 max-w-md">
        <form onSubmit={search} className="flex gap-2">
          <label htmlFor="group-search" className="sr-only">
            Find a group
          </label>
          <Input
            id="group-search"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Name, link name or owner's email"
          />
          <Button type="submit">
            <Search className="size-4" aria-hidden="true" />
            Search
          </Button>
        </form>
      </search>
      {groups.isPending ? (
        <Loading />
      ) : groups.isError ? (
        <LoadError error={groups.error} onRetry={() => void groups.refetch()} />
      ) : groups.data.items.length === 0 ? (
        <Empty
          icon={Building2}
          title={q ? `No groups match “${q}”` : 'No groups yet'}
          action={
            q ? (
              <Button onClick={() => void navigate({ search: {} })}>Clear search</Button>
            ) : undefined
          }
        >
          {q
            ? 'Try part of the name, or the owner’s email.'
            : 'They appear when someone finishes signing up.'}
        </Empty>
      ) : (
        <>
          <Table label="Hotel groups">
            <thead>
              <tr>
                <th className={th}>Group</th>
                <th className={th}>Owner</th>
                <th className={`${th} text-right`}>Hotels</th>
                <th className={`${th} text-right`}>Modules on</th>
                <th className={th}>Joined</th>
              </tr>
            </thead>
            <tbody>
              {groups.data.items.map((group) => (
                <tr key={group.id} className="hover:bg-surface-2">
                  <td className={td}>
                    <Link
                      to="/groups/$groupId"
                      params={{ groupId: group.id }}
                      className="font-medium text-pri-ink hover:underline"
                    >
                      {group.name}
                    </Link>
                    {group.suspended ? (
                      <StatusBadge tone="amber" className="ml-2">
                        Suspended
                      </StatusBadge>
                    ) : null}
                    <div className="text-[12px] text-text-3">{group.slug}</div>
                  </td>
                  <td className={td}>
                    {group.ownerName ?? '—'}
                    {group.ownerEmail ? (
                      <div className="text-[12px] text-text-3">{group.ownerEmail}</div>
                    ) : null}
                  </td>
                  <td className={`${td} num text-right`}>{group.hotels}</td>
                  <td className={`${td} num text-right`}>{group.modulesOn}</td>
                  <td className={td}>{day(group.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <div className="mt-4">
            <Pagination
              page={groups.data.page}
              pageSize={groups.data.pageSize}
              total={groups.data.total}
              onPage={(next) => void navigate({ search: (prev) => ({ ...prev, page: next }) })}
            />
          </div>
        </>
      )}
    </>
  )
}
