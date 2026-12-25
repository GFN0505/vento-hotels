import { Link } from '@tanstack/react-router'
import type { FolioPage as FolioData, PostingView } from '@vento/shared'
import { dec, formatRateDate, nightsBetween, toAmount } from '@vento/shared'
import { ArrowRight, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { StatusBadge } from '@/components/ui/status-badge'
import { cn } from '@/lib/cn'
import { CompanyLine } from './company-line'
import { Actions } from './folio-actions'
import type { FolioSearch } from './folio-page'
import type { Open } from './folio-types'
import { naira } from './format'
import { RoomChargesControl } from './room-charges-control'
import { RoutingControl } from './routing-control'

export function FolioHeader({
  data,
  folio,
  other,
  stayId,
  online,
  phone,
  postBlocked,
  credit,
  pickedRows,
  badge,
  shown,
  total,
  onSearch,
  setPicked,
  setOpen,
  asOf,
}: {
  data: FolioData
  folio: FolioData['folios'][number] | undefined
  other: FolioData['folios'][number] | undefined
  stayId: string
  online: boolean
  phone: boolean
  postBlocked: string | null
  credit: string | null
  pickedRows: PostingView[]
  badge: { tone: 'slate' | 'amber' | 'emerald' | 'blue'; text: string }
  shown: { tone: 'owed' | 'settled' | 'credit' | 'empty'; text: string; ledger: string | null }
  total: ReturnType<typeof dec>
  onSearch: (patch: FolioSearch) => void
  setPicked: (picked: Set<string>) => void
  setOpen: (open: Open) => void
  // "as of 17:32" on the company's credit line while offline.
  asOf: string | undefined
}) {
  const stay = data.stay
  // A cancelled or no-show stay's company folio with a balance (a penalty): settled from here.
  const settleable =
    Boolean(folio?.company && folio.id && !folio.invoice) &&
    (stay.status === 'cancelled' || stay.status === 'no_show') &&
    dec(folio?.balance ?? '0').greaterThan(0) &&
    data.can.take
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-4">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1
              tabIndex={-1}
              className="truncate text-xl leading-tight font-semibold tracking-[-0.02em] focus:outline-none"
            >
              {stay.guestName}
            </h1>
            <StatusBadge tone={badge.tone}>{badge.text}</StatusBadge>
          </div>
          <p className="num text-sm text-text-2">
            {stay.roomNumber ? `Room ${stay.roomNumber} · ` : ''}
            {stay.roomTypeName} · {formatRateDate(stay.arrival, false)}–
            {formatRateDate(stay.departure)} · {nightsBetween(stay.arrival, stay.departure)}{' '}
            {stay.nights === 1 ? 'night' : 'nights'} · {stay.number}
          </p>
          {data.unposted.nights.length ? (
            <p className="num text-sm text-text-2">
              Plus {data.unposted.nights.length} room{' '}
              {data.unposted.nights.length === 1 ? 'night' : 'nights'} to post at check-out{' '}
              {naira(data.unposted.total)}
              {data.folios.length > 1 ? (
                <>
                  {' '}
                  · All folios due at check-out{' '}
                  <strong className="text-text">{naira(data.dueAtCheckOut)}</strong>
                </>
              ) : null}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col items-end gap-1 max-sm:w-full max-sm:items-start">
          <span className="text-sm text-text-3">{folio?.label ?? 'Folio A · Guest'}</span>
          <span
            className={cn(
              'num text-2xl leading-none font-semibold tracking-[-0.02em]',
              shown.tone === 'owed'
                ? 'text-ro'
                : shown.tone === 'settled'
                  ? 'text-em'
                  : 'text-text',
            )}
          >
            {shown.text}
          </span>
          {shown.ledger ? <span className="num text-sm text-text-3">{shown.ledger}</span> : null}
          {data.folios.length > 1 ? (
            <span className="num text-sm text-text-3">All folios {naira(toAmount(total))}</span>
          ) : null}
        </div>
      </div>
      {folio?.company ? (
        <div className="flex flex-wrap items-center gap-3 border-t border-border px-5 py-3">
          <div className="min-w-0 grow">
            <CompanyLine company={folio.company} asOf={asOf} />
          </div>
          {settleable ? (
            <Button
              variant="primary"
              className="max-lg:h-11"
              disabled={!online}
              title={online ? undefined : 'Settling needs a connection.'}
              onClick={() => setOpen({ kind: 'settle' })}
            >
              Settle to {folio.company.name}
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap items-end gap-2 border-t border-border px-5 py-3">
        <div
          role="tablist"
          aria-label="Folios"
          className="flex flex-wrap gap-1 rounded-sm bg-surface-2 p-1"
        >
          {data.folios.map((f) => (
            <button
              key={f.letter}
              type="button"
              role="tab"
              aria-selected={f.letter === data.letter}
              onClick={() => {
                setPicked(new Set())
                onSearch({ letter: f.letter })
              }}
              className={cn(
                'min-h-11 rounded-sm px-3 text-sm font-medium lg:min-h-8',
                f.letter === data.letter
                  ? 'bg-pri-soft text-pri-ink shadow-card ring-1 ring-pri-line'
                  : 'text-text-2 hover:text-text',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        {data.folios.length < 2 && data.can.post && data.letter !== 'M' ? (
          <Button
            variant="ghost"
            className="max-lg:h-11"
            disabled={Boolean(postBlocked)}
            onClick={() => setOpen({ kind: 'add_b' })}
          >
            <Plus className="size-4" aria-hidden="true" />
            Add folio B
          </Button>
        ) : null}
        {stay.roomNightsFolio === 'M' && stay.group?.masterStayId && data.letter !== 'M' ? (
          <Link
            to="/folio/$stayId"
            params={{ stayId: stay.group.masterStayId }}
            search={{ letter: 'M' }}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-sm px-2 text-sm text-text-2 hover:text-pri-ink hover:underline lg:min-h-8"
          >
            Room nights go to the {stay.group.name} master folio
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </Link>
        ) : null}
        {data.can.post &&
        data.letter !== 'M' &&
        stay.roomNightsFolio !== 'M' &&
        (stay.status === 'confirmed' || stay.status === 'checked_in') &&
        (other || stay.billTo) ? (
          <RoutingControl
            stayId={stayId}
            routing={stay.routing}
            inHouse={stay.status === 'checked_in'}
            online={online}
          />
        ) : null}
        {data.can.post && data.letter !== 'M' && stay.status === 'checked_in' ? (
          <RoomChargesControl
            stayId={stayId}
            allowed={stay.roomChargesAllowed}
            reason={stay.roomChargesReason}
            online={online}
          />
        ) : null}
        <span className="grow" />
        {!phone ? (
          <Actions
            data={data}
            online={online}
            postBlocked={postBlocked}
            credit={credit}
            picked={pickedRows}
            onOpen={setOpen}
          />
        ) : null}
      </div>
    </Card>
  )
}
