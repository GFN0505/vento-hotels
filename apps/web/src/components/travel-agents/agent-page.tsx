// One travel agent (spec: stage-4-travel-agents, "Agent page"; pattern: the corporate account page):
// the agency's details, its linked plans, and its bookings at the hotels the member may read,
// newest first, with the count and room nights over the filters. The bookings follow the hotel
// switch; status and arrival dates are filters in the URL. Edit and archive for corporate.manage.

import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  type AgentBookingRow,
  type AgentDetail,
  formatCommission,
  formatPhone,
  RESERVATION_STATUSES,
  STATUS_LABELS,
} from '@vento/shared'
import { ArrowLeft, CalendarX, ChevronRight, Pencil, Tag } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { CORPORATE_READ } from '@/components/corporate/permissions'
import { LoadProblem } from '@/components/corporate/states'
import { naira, statusLabel, statusTone, stayLine } from '@/components/reservations/format'
import { RowsSkeleton } from '@/components/settings/load-states'
import { TD, TH } from '@/components/settings/table-styles'
import { useOfflineNote } from '@/components/shell/offline-banner'
import { PageNote } from '@/components/shell/page-link'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Field } from '@/components/ui/field'
import { MaskedValue, useReveal } from '@/components/ui/masked-value'
import { PageHeader } from '@/components/ui/page-header'
import { Pagination } from '@/components/ui/pagination'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { SelectField } from '@/components/ui/select-field'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { keepWithinHotel, scopeName, scopePropertyId } from '@/lib/scope'
import { useOnline } from '@/offline/connection'
import { bookingsLabel, roomNightsLabel } from './format'
import type { AgentSearch, OnSearch } from './search'

const AgentSheet = lazy(() => import('./agent-sheet').then((m) => ({ default: m.AgentSheet })))

const PAGE_SIZE = 25

type Props = { agentId: string; search: AgentSearch; onSearch: OnSearch<AgentSearch> }

export function AgentPage({ agentId, search, onSearch }: Props) {
  const me = useMe()
  const online = useOnline()
  // The app's one offline banner says what this page can't do offline (D28).
  useOfflineNote('Changes need a connection.')
  const { scope } = useProperty()
  const propertyId = scopePropertyId(scope)
  const canRead = CORPORATE_READ.some((p) => me.can(p))
  const query = useQuery({
    ...orpc.travelAgents.get.queryOptions({ input: { agentId } }),
    enabled: canRead,
  })
  const agent = query.data
  useScopedTitle(agent ? `${agent.name} · Travel agents` : 'Travel agent')

  if (me.isPending) return <RowsSkeleton rows={6} label="Loading the travel agent" />
  if (!canRead) {
    return (
      <NoAccess
        what="travel agents"
        ask="Only front desk, sales and managers can see travel agents."
      />
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <Link
        to="/guests/agents"
        className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-medium text-text-2 hover:text-text lg:min-h-0"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Travel agents
      </Link>
      {query.isPending ? (
        <RowsSkeleton rows={4} label="Loading the travel agent" />
      ) : !agent ? (
        <Card>
          <LoadProblem
            error={query.error}
            fallback="This travel agent didn't load. Try again."
            onRetry={() => query.refetch()}
            retrying={query.isFetching}
          />
        </Card>
      ) : (
        <>
          <PageHeader
            title={agent.name}
            badge={agent.archived ? <StatusBadge tone="slate">Archived</StatusBadge> : undefined}
            description={detailsLine(agent)}
            actions={
              agent.can.edit ? (
                <Button
                  className="max-lg:h-11"
                  disabled={!online}
                  title={online ? undefined : 'Changes need a connection.'}
                  onClick={() => onSearch({ sheet: 'edit' }, { push: true })}
                >
                  <Pencil className="size-4" aria-hidden="true" />
                  Edit
                </Button>
              ) : undefined
            }
          />
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <AboutCard agent={agent} />
            <LinkedPlans agent={agent} />
          </div>
          <Bookings
            agentId={agent.id}
            propertyId={propertyId}
            where={scope ? scopeName(scope) : ''}
            showHotel={scope?.kind !== 'hotel'}
            search={search}
            onSearch={onSearch}
          />
          {search.sheet === 'edit' && agent.can.edit ? (
            <Suspense fallback={null}>
              <AgentSheet agent={agent} onClose={() => onSearch({ sheet: undefined })} />
            </Suspense>
          ) : null}
        </>
      )}
    </div>
  )
}

// "Bisi Lawal · IATA 86123452" (the phone is in Details, masked with Show: D45)
function detailsLine(agent: AgentDetail): string {
  return [agent.contactName, agent.iataNumber ? `IATA ${agent.iataNumber}` : null]
    .filter(Boolean)
    .join(' · ')
}

function AboutCard({ agent }: { agent: AgentDetail }) {
  const commission = formatCommission(agent.commissionPercent)
  const contact = useReveal(() => api.travelAgents.contact({ agentId: agent.id }))
  return (
    <Card className="flex flex-col gap-3 p-5">
      <h2 className="font-semibold">Details</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-text-3">Phone</dt>
        <dd className="flex">
          <MaskedValue
            masked={agent.maskedPhone ?? '—'}
            shown={
              contact.value
                ? contact.value.phone
                  ? formatPhone(contact.value.phone)
                  : '—'
                : undefined
            }
            canShow={Boolean(agent.maskedPhone)}
            pending={contact.pending}
            onShow={contact.show}
            label="Show phone"
          />
        </dd>
        <dt className="text-text-3">Commission</dt>
        <dd className="num">{commission ? `${commission} (for your records)` : 'Not set'}</dd>
        <dt className="text-text-3">Email</dt>
        <dd className="break-all">{agent.email ?? '—'}</dd>
        <dt className="text-text-3">Bills to</dt>
        <dd>
          {agent.billsTo ? `${agent.billsTo.name} · ${agent.billsTo.number}` : 'The guest pays'}
        </dd>
        {agent.notes ? (
          <>
            <dt className="text-text-3">Notes</dt>
            <dd className="whitespace-pre-line">{agent.notes}</dd>
          </>
        ) : null}
      </dl>
    </Card>
  )
}

function LinkedPlans({ agent }: { agent: AgentDetail }) {
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex flex-col gap-0.5">
        <h2 className="font-semibold">Linked plans</h2>
        <p className="text-sm text-text-2">
          Offered first when you book for {agent.name}.{' '}
          <PageNote
            page="plans"
            text="Link a plan in Rates & channels › Rate plans, under Who can book it."
            ask="Ask your GM to link a plan."
          />
        </p>
      </div>
      {agent.linkedPlans.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-text-3">
          <Tag className="size-4 flex-none" aria-hidden="true" />
          No linked plans yet. Bookings for this agent use the hotel's open plans.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-sm border border-border">
          {agent.linkedPlans.map((plan) => (
            <li
              key={plan.ratePlanId}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5"
            >
              <Link
                to="/rates/plans/$planId"
                params={{ planId: plan.ratePlanId }}
                className="min-h-11 content-center font-medium hover:text-pri-ink lg:min-h-0"
              >
                {plan.planName}
              </Link>
              <span className="text-sm text-text-2">{plan.hotelName}</span>
              {plan.planArchived ? <StatusBadge tone="slate">Archived</StatusBadge> : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function Bookings(props: {
  agentId: string
  propertyId: string | undefined
  where: string
  showHotel: boolean
  search: AgentSearch
  onSearch: OnSearch<AgentSearch>
}) {
  const { search, onSearch } = props
  const page = search.page ?? 1
  const list = useQuery({
    ...orpc.travelAgents.bookings.queryOptions({
      input: {
        agentId: props.agentId,
        propertyId: props.propertyId,
        status: search.status,
        arrivalFrom: search.from,
        arrivalTo: search.to,
        page,
        pageSize: PAGE_SIZE,
      },
    }),
    placeholderData: props.propertyId ? keepWithinHotel(props.propertyId) : keepPreviousData,
  })
  const data = list.data
  const filtered = Boolean(search.status || search.from || search.to)
  return (
    <section aria-labelledby="agent-bookings" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="agent-bookings" className="text-md font-semibold">
          Bookings{props.where ? ` · ${props.where}` : ''}
        </h2>
        {data ? (
          <p className="num text-sm text-text-2" aria-live="polite">
            {bookingsLabel(data.totals.bookings)} · {roomNightsLabel(data.totals.roomNights)}
          </p>
        ) : null}
      </div>
      <Card className="overflow-hidden">
        <div className="grid gap-3 border-b border-border px-4 py-3 sm:grid-cols-3">
          <SelectField
            label="Status"
            value={search.status ?? ''}
            placeholder="Any status"
            options={RESERVATION_STATUSES.map((value) => ({ value, label: STATUS_LABELS[value] }))}
            onChange={(event) =>
              onSearch({
                status: RESERVATION_STATUSES.find((s) => s === event.target.value),
                page: undefined,
              })
            }
          />
          <Field
            label="Arriving from"
            type="date"
            value={search.from ?? ''}
            max={search.to}
            onChange={(event) =>
              onSearch({ from: event.target.value || undefined, page: undefined })
            }
            className="max-lg:h-11"
          />
          <Field
            label="Arriving to"
            type="date"
            value={search.to ?? ''}
            min={search.from}
            onChange={(event) => onSearch({ to: event.target.value || undefined, page: undefined })}
            className="max-lg:h-11"
          />
        </div>
        {list.isPending ? (
          <RowsSkeleton rows={4} label="Loading bookings" />
        ) : !data ? (
          <LoadProblem
            error={list.error}
            fallback="Bookings didn't load. Try again."
            onRetry={() => list.refetch()}
            retrying={list.isFetching}
          />
        ) : data.items.length === 0 ? (
          <EmptyState
            icon={CalendarX}
            className="m-4 border-dashed shadow-none"
            action={
              filtered ? (
                <Button
                  className="max-lg:h-11"
                  onClick={() =>
                    onSearch({ status: undefined, from: undefined, to: undefined, page: undefined })
                  }
                >
                  Clear filters
                </Button>
              ) : undefined
            }
          >
            {filtered ? 'No bookings match these filters.' : 'No bookings from this agent yet.'}
          </EmptyState>
        ) : (
          <ScrollRegion label="Bookings from this agent" className="md:overflow-x-auto">
            <BookingsTable
              rows={data.items}
              showHotel={props.showHotel}
              dimmed={list.isPlaceholderData}
            />
          </ScrollRegion>
        )}
      </Card>
      {data ? (
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          total={data.total}
          onPage={(next) => onSearch({ page: next }, { push: true })}
        />
      ) : null}
    </section>
  )
}

function BookingsTable({
  rows,
  showHotel,
  dimmed,
}: {
  rows: readonly AgentBookingRow[]
  showHotel: boolean
  dimmed: boolean
}) {
  return (
    <table
      className={cn(
        'w-full border-separate border-spacing-0 text-left transition-opacity max-md:block',
        dimmed && 'opacity-60',
      )}
    >
      <thead className="max-md:sr-only">
        <tr>
          <th scope="col" className={cn(TH, 'pl-5')}>
            Guest
          </th>
          <th scope="col" className={TH}>
            Booking
          </th>
          {showHotel ? (
            <th scope="col" className={TH}>
              Hotel
            </th>
          ) : null}
          <th scope="col" className={TH}>
            Stay
          </th>
          <th scope="col" className={TH}>
            Status
          </th>
          <th scope="col" className={cn(TH, 'pr-5 text-right')}>
            Total
          </th>
        </tr>
      </thead>
      <tbody className="max-md:block max-md:divide-y max-md:divide-border">
        {rows.map((row) => (
          <tr
            key={row.id}
            onClick={(event) => {
              if ((event.target as HTMLElement).closest('a')) return
              event.currentTarget.querySelector('a')?.click()
            }}
            className="group/row cursor-pointer hover:bg-surface-2/60 max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-4 max-md:gap-y-1 max-md:px-4 max-md:py-3 md:[&>td]:border-b md:[&>td]:border-border md:last:[&>td]:border-0"
          >
            <td className={cn(TD, 'pl-5 max-md:basis-full')}>
              <Link
                to="/reservations/$reservationId"
                params={{ reservationId: row.id }}
                className="flex min-h-11 min-w-0 items-center gap-2 font-medium group-hover/row:text-pri-ink md:min-h-0"
              >
                <span className="truncate">{row.guestName}</span>
                <ChevronRight
                  className="ml-auto size-4 flex-none text-text-3 md:hidden"
                  aria-hidden="true"
                />
              </Link>
            </td>
            <td className={cn(TD, 'num text-sm text-text-2')}>
              {row.number}
              {row.reference ? (
                <span className="block text-text-3">ref {row.reference}</span>
              ) : null}
            </td>
            {showHotel ? (
              <td className={cn(TD, 'text-sm text-text-2')}>{row.propertyName}</td>
            ) : null}
            <td className={cn(TD, 'num text-sm text-text-2')}>
              {stayLine(row.arrival, row.departure)}
            </td>
            <td className={TD}>
              <StatusBadge tone={statusTone(row.status)}>{statusLabel(row.status)}</StatusBadge>
            </td>
            <td className={cn(TD, 'num pr-5 text-right text-sm whitespace-nowrap')}>
              {naira(row.total)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
