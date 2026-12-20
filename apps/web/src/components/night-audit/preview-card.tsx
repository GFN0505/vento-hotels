// "Will post in step 3 · 85 rooms" (design #15's aside): room revenue before taxes, meals in the
// rate, each tax, and what goes to guest and company folios, with the companies listed. Dated the
// business date, said so when the calendar has moved on. The step's primary sits at its foot.
import type { NightAuditState } from '@vento/shared'
import type { ReactNode } from 'react'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/cn'
import { calendarNote, naira, previewRows } from './model'

export function PreviewCard({
  state,
  footer,
  phoneBar = false,
}: {
  state: NightAuditState
  footer?: ReactNode
  phoneBar?: boolean
}) {
  const preview = state.preview
  const note = calendarNote(state)
  const rooms = preview.stays === 1 ? '1 room' : `${preview.stays} rooms`
  return (
    <Card className="flex flex-col">
      <div className="flex items-baseline justify-between gap-3 border-b border-border px-4 py-3">
        <h2 className="font-semibold">Will post in step 3</h2>
        <span className="num text-sm text-text-3">{rooms}</span>
      </div>
      <div className="num flex flex-col gap-1.5 px-4 py-3">
        {preview.unpriced ? (
          <p className="text-text-2">Tonight can't be priced yet. The checks say why.</p>
        ) : preview.stays === 0 ? (
          <p className="text-text-2">Nothing to post: no guests in house tonight.</p>
        ) : (
          <dl className="flex flex-col gap-1.5">
            {previewRows(preview).map((row) => (
              <div
                key={row.label}
                className={cn(
                  'flex justify-between gap-3',
                  row.sub && 'text-sm text-text-2',
                  row.strong && 'mt-1 border-t border-border pt-2 font-semibold',
                )}
              >
                <dt className="min-w-0">{row.label}</dt>
                <dd className="text-right whitespace-nowrap">{naira(row.amount)}</dd>
              </div>
            ))}
          </dl>
        )}
        {preview.companies.length > 0 ? (
          <details className="mt-1 text-sm">
            <summary className="flex min-h-11 cursor-pointer items-center text-pri-ink lg:min-h-8">
              {preview.companies.length === 1
                ? '1 company folio'
                : `${preview.companies.length} company folios`}
            </summary>
            <ul className="flex flex-col gap-1 pt-1 text-text-2">
              {preview.companies.map((c) => (
                <li key={c.accountName} className="flex justify-between gap-3">
                  <span className="min-w-0 break-words">
                    {c.accountName} · {c.stays === 1 ? '1 room' : `${c.stays} rooms`}
                  </span>
                  <span className="whitespace-nowrap">{naira(c.gross)}</span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {note ? <p className="mt-2 text-sm text-text-3">{note}</p> : null}
      </div>
      {footer ? (
        // The primary repeats in a bar stuck to the bottom on phones; a read-only line doesn't.
        <div className={cn('border-t border-border px-4 py-3', phoneBar && 'max-lg:hidden')}>
          {footer}
        </div>
      ) : null}
    </Card>
  )
}
