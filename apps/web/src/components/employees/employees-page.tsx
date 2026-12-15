// Employees (design #16; spec: stage-5-employees.md, "User flow" 1): everyone on the group's
// payroll for the hotel switch, member or not: name, job and department, hotel, started and status,
// filtered by department, company and Missing bank details, searched by name, staff number, job or
// phone and paged by the server. Headcount by hotel underneath. Add employee (N) and Import for HR.
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  EMPLOYEE_READERS,
  type EmployeeRow,
  LEDGER_DEPARTMENT_LABELS,
  LEDGER_DEPARTMENTS,
  PAYROLL_READERS,
} from '@vento/shared'
import { ChevronRight, IdCard, Plus, SearchX, Upload, Wallet, WifiOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { typing } from '@/components/corporate/permissions'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { EmptyState } from '@/components/ui/empty-state'
import { Field } from '@/components/ui/field'
import { PageHeader } from '@/components/ui/page-header'
import { Pagination } from '@/components/ui/pagination'
import { SelectField } from '@/components/ui/select-field'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { jobLine, longDate, NEEDS_CONNECTION, statusOf } from './format'
import type { EmployeesSearch } from './search'

const PAGE_SIZE = 50

const DEPARTMENT_OPTIONS = [
  { value: '', label: 'All departments' },
  ...LEDGER_DEPARTMENTS.map((d) => ({ value: d, label: LEDGER_DEPARTMENT_LABELS[d] })),
]
const SHOW_OPTIONS = [
  { value: '', label: 'Active' },
  { value: 'left', label: 'Left' },
  { value: 'archived', label: 'Archived' },
]

type Props = {
  search: EmployeesSearch
  onSearch: (patch: EmployeesSearch, push?: boolean) => void
}

export function EmployeesPage({ search, onSearch }: Props) {
  useScopedTitle('Employees')
  const me = useMe()
  const online = useOnline()
  const navigate = useNavigate()
  const { scope } = useProperty()
  const canRead = EMPLOYEE_READERS.some((p) => me.can(p))
  const propertyId = scope?.kind === 'hotel' ? scope.hotel.id : undefined
  const page = search.page ?? 1
  const [typed, setTyped] = useState(search.q ?? '')
  const list = useQuery({
    ...orpc.employees.list.queryOptions({
      input: {
        propertyId,
        department: search.department,
        entityId: search.company,
        missingBank: search.missing,
        show: search.show,
        search: search.q,
        page,
        pageSize: PAGE_SIZE,
      },
    }),
    enabled: canRead,
    placeholderData: keepPreviousData,
  })
  const companies = useQuery({
    ...orpc.employees.options.queryOptions({ input: {} }),
    enabled: canRead && online && me.can('employee.manage'),
    staleTime: 60_000,
  })
  const canManage = list.data?.can.manage ?? me.can('employee.manage')
  const canImport = canManage && me.can('employee.pay_view') && me.can('data.import')
  const canPayroll = me.can('employee.pay_view') && PAYROLL_READERS.some((p) => me.can(p))

  // Searching as they type, a moment after they stop.
  useEffect(() => {
    const next = typed.trim() || undefined
    if (next === search.q) return
    const timer = setTimeout(() => onSearch({ q: next, page: undefined }), 300)
    return () => clearTimeout(timer)
  }, [typed, search.q, onSearch])

  useEffect(() => {
    if (!canManage || !online) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'n' || event.metaKey || event.ctrlKey || event.altKey) return
      if (typing(event.target) || document.querySelector('dialog[open]')) return
      event.preventDefault()
      void navigate({ to: '/employees/new' })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canManage, online, navigate])

  if (me.isPending) return <RowsSkeleton rows={6} label="Loading employees" />
  if (!canRead) {
    return <NoAccess what="employees" ask="Only HR, finance and the owner see employees." />
  }
  const openNew = () => void navigate({ to: '/employees/new' })
  const data = list.data
  const filtered = Boolean(
    search.q || search.department || search.company || search.missing || search.show,
  )
  const companyOptions = [
    { value: '', label: 'All companies' },
    ...(companies.data?.companies ?? []).map((c) => ({ value: c.id, label: c.name })),
  ]
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Employees"
        description="Everyone on the payroll, with or without a Vento sign-in."
        actions={
          canManage || canPayroll ? (
            <div className="flex flex-wrap gap-2 max-sm:w-full">
              {canPayroll ? (
                <Button
                  size="lg"
                  className="max-lg:h-11"
                  onClick={() => void navigate({ to: '/employees/payroll' })}
                >
                  <Wallet className="size-4" aria-hidden="true" />
                  Payroll
                </Button>
              ) : null}
              {canImport ? (
                <Button
                  size="lg"
                  className="max-lg:h-11"
                  disabled={!online}
                  onClick={() => void navigate({ to: '/settings/import' })}
                >
                  <Upload className="size-4" aria-hidden="true" />
                  Import
                </Button>
              ) : null}
              {canManage ? (
                <Button
                  variant="primary"
                  size="lg"
                  className="max-lg:h-11"
                  disabled={!online}
                  title={online ? undefined : NEEDS_CONNECTION}
                  aria-keyshortcuts="N"
                  onClick={openNew}
                >
                  <Plus className="size-4" aria-hidden="true" />
                  Add employee
                  <kbd className="ml-1 hidden rounded-[4px] bg-white/20 px-1.5 text-xs lg:inline">
                    N
                  </kbd>
                </Button>
              ) : null}
            </div>
          ) : undefined
        }
      />
      {!online ? (
        <p className="flex items-center gap-2 rounded-lg bg-am-bg px-4 py-3 text-am">
          <WifiOff className="size-4 flex-none" aria-hidden="true" />
          {NEEDS_CONNECTION}
        </p>
      ) : null}
      <Card className="overflow-hidden">
        <div className="grid gap-3 border-b border-border px-4 py-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field
            label="Search"
            type="search"
            value={typed}
            placeholder="Name, staff number, job or phone"
            onChange={(event) => setTyped(event.target.value)}
            className="max-lg:h-11"
          />
          <SelectField
            label="Department"
            value={search.department ?? ''}
            options={DEPARTMENT_OPTIONS}
            onChange={(event) =>
              onSearch({
                department: (event.target.value || undefined) as EmployeesSearch['department'],
                page: undefined,
              })
            }
          />
          {companyOptions.length > 2 ? (
            <SelectField
              label="Company"
              value={search.company ?? ''}
              options={companyOptions}
              onChange={(event) =>
                onSearch({ company: event.target.value || undefined, page: undefined })
              }
            />
          ) : null}
          <SelectField
            label="Show"
            value={search.show ?? ''}
            options={SHOW_OPTIONS}
            onChange={(event) =>
              onSearch({
                show: (event.target.value || undefined) as EmployeesSearch['show'],
                page: undefined,
              })
            }
          />
        </div>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the Checkbox is a real input inside it. */}
        <label className="flex min-h-11 items-center gap-2.5 border-b border-border px-4 py-2">
          <Checkbox
            checked={Boolean(search.missing)}
            onChange={(event) =>
              onSearch({ missing: event.target.checked ? true : undefined, page: undefined })
            }
          />
          <span className="font-medium">Missing bank details</span>
          {data ? (
            <StatusBadge tone={data.missingBank ? 'amber' : 'slate'}>
              {data.missingBank}
            </StatusBadge>
          ) : null}
        </label>
        {list.isPending ? (
          <RowsSkeleton rows={6} label="Loading employees" />
        ) : !data ? (
          <div className="flex flex-col gap-2 p-4">
            <p className="font-medium">Couldn't load employees.</p>
            <LoadError onRetry={() => list.refetch()} retrying={list.isFetching} />
          </div>
        ) : data.items.length === 0 ? (
          filtered || !data.none ? (
            <EmptyState
              icon={SearchX}
              className="m-4 border-dashed shadow-none"
              action={
                filtered ? (
                  <Button
                    className="max-lg:h-11"
                    onClick={() => {
                      setTyped('')
                      onSearch({
                        q: undefined,
                        department: undefined,
                        company: undefined,
                        missing: undefined,
                        show: undefined,
                        page: undefined,
                      })
                    }}
                  >
                    Clear filters
                  </Button>
                ) : undefined
              }
            >
              No employees match these filters.
            </EmptyState>
          ) : (
            <EmptyState
              icon={IdCard}
              tone="brand"
              className="m-4 border-dashed shadow-none"
              action={
                canManage && online ? (
                  <Button variant="primary" className="max-lg:h-11" onClick={openNew}>
                    <Plus className="size-4" aria-hidden="true" />
                    Add employee
                  </Button>
                ) : undefined
              }
            >
              Add your first employee, or import your staff list.
            </EmptyState>
          )
        ) : (
          <ul
            className={cn(
              'divide-y divide-border transition-opacity',
              list.isPlaceholderData && 'opacity-60',
            )}
          >
            {data.items.map((row) => (
              <Row key={row.id} row={row} />
            ))}
          </ul>
        )}
      </Card>
      {data ? (
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          total={data.total}
          onPage={(next) => onSearch({ page: next }, true)}
        />
      ) : null}
      {data && data.headcount.length > 0 ? (
        <Card className="overflow-hidden">
          <h2 className="border-b border-border px-5 py-3 font-semibold">Headcount by hotel</h2>
          <ul className="divide-y divide-border">
            {data.headcount.map((h) => (
              <li key={h.propertyId} className="flex min-h-11 items-center gap-4 px-5 py-2">
                <span className="grow">{h.name}</span>
                <span className="num font-medium">{h.count}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  )
}

function Row({ row }: { row: EmployeeRow }) {
  const status = statusOf(row)
  return (
    <li>
      <Link
        to="/employees/$employeeId"
        params={{ employeeId: row.id }}
        className="group/row flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 hover:bg-surface-2/60"
      >
        <span className="min-w-0 grow">
          <span className="block truncate font-medium group-hover/row:text-pri-ink">
            {row.fullName}
          </span>
          <span className="num block truncate text-sm text-text-2">
            {[
              row.staffNumber,
              jobLine(row),
              row.hotels.join(', '),
              `Started ${longDate(row.startDate)}`,
              row.engagement === 'casual' ? 'Casual' : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        {row.missingBank && row.status === 'active' ? (
          <StatusBadge tone="amber">Missing bank details</StatusBadge>
        ) : null}
        <StatusBadge tone={row.archived ? 'slate' : status.tone}>
          {row.archived ? 'Archived' : status.label}
        </StatusBadge>
        <ChevronRight className="size-4 flex-none text-text-3" aria-hidden="true" />
      </Link>
    </li>
  )
}
