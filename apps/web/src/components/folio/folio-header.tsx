import type { FolioPage as FolioData, PostingView } from '@vento/shared'
import { type dec, type FolioLetter, formatRateDate, nightsBetween, toAmount } from '@vento/shared'
import { Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { StatusBadge } from '@/components/ui/status-badge'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { Actions } from './folio-actions'
import type { FolioSearch } from './folio-page'
import type { Open } from './folio-types'
import { naira } from './format'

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
  refresh,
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
  shown: { tone: 'owed' | 'settled' | 'credit'; text: string }
  total: ReturnType<typeof dec>
  onSearch: (patch: FolioSearch) => void
  setPicked: (picked: Set<string>) => void
  setOpen: (open: Open) => void
  refresh: () => void
}) {
  const stay = data.stay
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
              {naira(data.unposted.total)} · Due at check-out{' '}
              <strong className="text-text">{naira(data.dueAtCheckOut)}</strong>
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
            {shown.tone === 'owed' ? `Balance ${shown.text}` : shown.text}
          </span>
          {data.folios.length > 1 ? (
            <span className="num text-sm text-text-3">All folios {naira(toAmount(total))}</span>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3">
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
                  ? 'bg-surface text-text shadow-[0_1px_2px_rgba(16,24,40,0.08)]'
                  : 'text-text-2 hover:text-text',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        {data.folios.length < 2 && data.can.post ? (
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
        {other && data.can.post && stay.status !== 'checked_out' ? (
          <label className="flex items-center gap-2 text-sm text-text-2">
            Room nights to
            <select
              className="h-11 rounded-sm border border-input bg-surface px-2 text-lg lg:h-8 lg:text-sm"
              value={stay.roomNightsFolio}
              disabled={!online}
              onChange={(event) =>
                void api.folios
                  .setRoomNightsFolio({ stayId, letter: event.target.value as FolioLetter })
                  .then(() => {
                    toast.success(`Room nights post to Folio ${event.target.value}`)
                    refresh()
                  })
                  .catch((error: unknown) => toast.error(problemMessage(error)))
              }
            >
              {data.folios.map((f) => (
                <option key={f.letter} value={f.letter}>
                  Folio {f.letter}
                </option>
              ))}
            </select>
          </label>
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
