// The report itself (design #20 OwnerReport): four key figures, then revenue and cash collected
// side by side, then the exceptions, one card per type, each line what happened, who, why and who
// approved it, with its amount. Lines about a reservation open it (its audit trail is one more
// tap); matching lines open Cash › Matching. Calm colours: amber only for what is still open.
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import {
  type ExceptionGroup,
  type ExceptionItem,
  type FollowUpSummary,
  followUpWords,
  type OwnerReport,
  ROOM_FIGURES,
} from '@vento/shared'
import {
  Banknote,
  BedDouble,
  ChevronRight,
  CircleCheck,
  MessageSquare,
  Tag,
  TrendingUp,
} from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { StatTile } from '@/components/ui/stat-tile'
import { StatusBadge } from '@/components/ui/status-badge'
import { cn } from '@/lib/cn'
import { FollowUpPanel } from './follow-up-panel'
import { amountOf, longDate, metaOf, naira, plural } from './model'

export function ReportBody({ report }: { report: OwnerReport }) {
  const f = report.figures
  if (!f) return null
  return (
    <>
      <section aria-label="Key figures" className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <StatTile
          icon={BedDouble}
          label="Occupancy"
          value={`${f.occupancyPercent}%`}
          context={`${f.occupied} of ${plural(f.available, 'room')}`}
        />
        <StatTile
          icon={Tag}
          tone="blue"
          label={ROOM_FIGURES.adr.name}
          value={naira(f.adr)}
          context={`${ROOM_FIGURES.adr.code} · per room sold`}
        />
        <StatTile
          icon={TrendingUp}
          tone="emerald"
          label={ROOM_FIGURES.revpar.name}
          value={naira(f.revpar)}
          context={`${ROOM_FIGURES.revpar.code} · per room available`}
        />
        <StatTile
          icon={Banknote}
          tone="slate"
          label="Revenue"
          value={naira(f.revenueNet)}
          context="Before taxes"
        />
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <MoneyCard
          title="Revenue"
          lines={f.revenue}
          total={f.revenueNet}
          foot={f.taxes !== '0.00' ? `Plus ${naira(f.taxes)} taxes and service charge` : null}
        />
        <MoneyCard
          title="Cash collected"
          lines={f.collected}
          total={f.collectedTotal}
          foot={[
            f.chargedToCompanies !== '0.00'
              ? `Plus ${naira(f.chargedToCompanies)} charged to company accounts`
              : null,
            f.refunded !== '0.00' ? `${naira(f.refunded)} refunded` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        />
      </div>
      <Exceptions report={report} />
      <CompanyExceptions report={report} />
    </>
  )
}

function MoneyCard({
  title,
  lines,
  total,
  foot,
}: {
  title: string
  lines: { label: string; amount: string }[]
  total: string
  foot: string | null
}) {
  return (
    <Card className="flex flex-col">
      <h2 className="border-b border-border px-4 py-3 font-semibold">{title}</h2>
      <dl className="num flex flex-col gap-1.5 px-4 py-3">
        {lines.length === 0 ? (
          <div className="flex justify-between gap-3">
            <dt className="text-text-2">Nothing recorded</dt>
            <dd className="text-right">{naira('0.00')}</dd>
          </div>
        ) : null}
        {lines.map((line) => (
          <div key={line.label} className="flex justify-between gap-3">
            <dt className="min-w-0 text-text-2">{line.label}</dt>
            <dd className="text-right whitespace-nowrap">{naira(line.amount)}</dd>
          </div>
        ))}
        <div className="mt-1 flex justify-between gap-3 border-t border-border pt-2 font-semibold">
          <dt>Total</dt>
          <dd className="text-right whitespace-nowrap">{naira(total)}</dd>
        </div>
      </dl>
      {foot ? (
        <p className="border-t border-border px-4 py-2.5 text-sm text-text-2">{foot}</p>
      ) : null}
    </Card>
  )
}

function Exceptions({ report }: { report: OwnerReport }) {
  // Stage 2 brick 9: the exception whose follow-up panel is open; `?exception=` (the GM's alert)
  // opens it on arrival, and closing the panel drops it from the URL.
  const { exception } = useSearch({ strict: false }) as { exception?: string }
  const navigate = useNavigate()
  const linked = exception
    ? report.groups
        .map((g) => ({ item: g.items.find((i) => i.id === exception), label: g.label }))
        .find((found) => found.item)
    : undefined
  const [chosen, setOpen] = useState<{ item: ExceptionItem; label: string } | null>(null)
  const open = chosen ?? (linked?.item ? { item: linked.item, label: linked.label } : null)
  const close = () => {
    setOpen(null)
    if (exception) {
      void navigate({
        to: '.',
        search: (prev: Record<string, unknown>) => ({ ...prev, exception: undefined }),
        replace: true,
        resetScroll: false,
      } as never)
    }
  }
  const date = report.date ? longDate(report.date) : ''
  return (
    <section aria-labelledby="exceptions" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="exceptions" className="text-lg font-semibold">
          {report.exceptions === 0 ? 'Exceptions' : plural(report.exceptions, 'exception')}
        </h2>
        {report.exceptions > 0 ? (
          <p className="text-sm text-text-2">Each line is what Vento recorded, with who and why.</p>
        ) : null}
      </div>
      {report.exceptions === 0 ? (
        <Card className="flex items-center gap-3 px-4 py-5">
          <span className="grid size-9 flex-none place-items-center rounded-lg bg-em-bg text-em">
            <CircleCheck className="size-5" aria-hidden="true" />
          </span>
          <p className="font-medium">No exceptions for {date}.</p>
        </Card>
      ) : (
        report.groups.map((group) => (
          <GroupCard
            key={group.type}
            group={group}
            report={report}
            onFollowUp={(item) => setOpen({ item, label: group.label })}
          />
        ))
      )}
      {open && report.date ? (
        <FollowUpPanel
          item={open.item}
          label={open.label}
          hotelId={report.hotel.id}
          date={report.date}
          timeZone={report.hotel.timeZone}
          onClose={close}
        />
      ) : null}
    </section>
  )
}

// Stage 5 brick 1: the owning company's own exceptions (manual journals, months reopened) since the
// previous close, for a reader who sees every hotel of the company. Listed, not followed up here.
function CompanyExceptions({ report }: { report: OwnerReport }) {
  const company = report.company
  if (!company || company.groups.length === 0) return null
  return (
    <section aria-labelledby="company-exceptions" className="flex flex-col gap-3">
      <h2 id="company-exceptions" className="text-lg font-semibold">
        {company.name}
        <span className="text-sm font-normal text-text-2"> · company ledger</span>
      </h2>
      {company.groups.map((group) => (
        <Card key={group.type} className="overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-border bg-surface-2/60 px-4 py-2.5">
            <h3 className="font-semibold">{group.label}</h3>
            <span className="num text-sm text-text-2">{group.items.length}</span>
          </div>
          <ul className="divide-y divide-border">
            {group.items.map((item) => (
              <li key={item.id}>
                <ItemRow
                  item={item}
                  hotelId={report.hotel.id}
                  followUp={undefined}
                  timeZone={report.hotel.timeZone}
                />
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </section>
  )
}

function GroupCard({
  group,
  report,
  onFollowUp,
}: {
  group: ExceptionGroup
  report: OwnerReport
  onFollowUp: (item: ExceptionItem) => void
}) {
  const open = group.type === 'unmatched_payment'
  const hotelId = report.hotel.id
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-border bg-surface-2/60 px-4 py-2.5">
        <h3 className="font-semibold">
          {group.label}
          {/* Quick turns are revenue recorded: for information, never a reduction. */}
          {group.type === 'quick_turn' ? (
            <span className="text-sm font-normal text-text-2"> · revenue, not a reduction</span>
          ) : null}
        </h3>
        {open ? (
          <StatusBadge tone="amber">{group.items.length} open</StatusBadge>
        ) : (
          <span className="num text-sm text-text-2">{group.items.length}</span>
        )}
      </div>
      <ul className="divide-y divide-border">
        {group.items.map((item) => (
          <li key={item.id} className="flex items-start">
            <div className="min-w-0 grow">
              <ItemRow
                item={item}
                hotelId={hotelId}
                followUp={report.followUps.find((f) => f.exceptionId === item.id)}
                timeZone={report.hotel.timeZone}
              />
            </div>
            <Button
              size="icon"
              variant="ghost"
              className="mt-2 mr-2 flex-none max-lg:h-11 max-lg:w-11"
              aria-label={`Notes and review: ${item.title}`}
              onClick={() => onFollowUp(item)}
            >
              <MessageSquare className="size-4" aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function ItemRow({
  item,
  hotelId,
  followUp,
  timeZone,
}: {
  item: ExceptionItem
  hotelId: string
  followUp: FollowUpSummary | undefined
  timeZone: string
}) {
  const meta = metaOf(item)
  const amount = amountOf(item)
  const body = (
    <>
      <div className="min-w-0 grow">
        <p className="font-medium break-words">{item.title}</p>
        {meta ? <p className="mt-0.5 text-sm break-words text-text-2">{meta}</p> : null}
        {followUp ? (
          <p className="mt-1">
            <StatusBadge tone={followUp.state === 'reviewed' ? 'emerald' : 'amber'}>
              {followUpWords(followUp, timeZone)}
              {followUp.notes > 1 ? ` · ${plural(followUp.notes, 'note')}` : ''}
            </StatusBadge>
          </p>
        ) : null}
      </div>
      {amount ? (
        <span
          className={cn(
            'num flex-none text-right whitespace-nowrap',
            item.sign === 'short' && 'text-am',
          )}
        >
          {amount}
        </span>
      ) : null}
    </>
  )
  const row = 'flex items-start gap-3 px-4 py-3'
  if (item.opens === 'reservation' && item.reservationId) {
    return (
      <Link
        to="/reservations/$reservationId"
        params={{ reservationId: item.reservationId }}
        search={{ hotel: hotelId }}
        className={cn(row, 'group hover:bg-surface-2 focus-visible:bg-surface-2')}
      >
        {body}
        <ChevronRight
          className="mt-0.5 size-4 flex-none text-text-3 group-hover:text-pri-ink"
          aria-hidden="true"
        />
      </Link>
    )
  }
  if (item.opens === 'room') {
    return (
      <Link
        to="/housekeeping"
        search={{ hotel: hotelId }}
        className={cn(row, 'group hover:bg-surface-2 focus-visible:bg-surface-2')}
      >
        {body}
        <ChevronRight
          className="mt-0.5 size-4 flex-none text-text-3 group-hover:text-pri-ink"
          aria-hidden="true"
        />
      </Link>
    )
  }
  if (item.opens === 'matching' || item.opens === 'money_out') {
    return (
      <Link
        to="/cash/matching"
        search={
          item.opens === 'money_out' ? { hotel: hotelId, segment: 'money_out' } : { hotel: hotelId }
        }
        className={cn(row, 'group hover:bg-surface-2 focus-visible:bg-surface-2')}
      >
        {body}
        <ChevronRight
          className="mt-0.5 size-4 flex-none text-text-3 group-hover:text-pri-ink"
          aria-hidden="true"
        />
      </Link>
    )
  }
  return <div className={row}>{body}</div>
}

export function ReportSkeleton({ bare = false }: { bare?: boolean }) {
  return (
    <div className="flex flex-col gap-5" aria-busy="true">
      {bare ? null : <div className="h-14 w-48 animate-pulse rounded-sm bg-surface-2" />}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-[120px] animate-pulse rounded-lg bg-surface-2 sm:h-[140px]" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="h-44 animate-pulse rounded-md bg-surface-2" />
        <div className="h-44 animate-pulse rounded-md bg-surface-2" />
      </div>
      <div className="h-40 animate-pulse rounded-md bg-surface-2" />
    </div>
  )
}
