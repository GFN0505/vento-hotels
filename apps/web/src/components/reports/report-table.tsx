// One report table (design #35 `.tbl`): typed columns, figures right-aligned in tabular numerals, a
// bold total row, rose and amber rows with their words in the cells (never colour alone), and a
// row's reservation number linking to it. Scrolls sideways inside its own box on a phone. In a
// report of several tables, figure columns take one fixed width (figureWidth) so they line up.

import { Link } from '@tanstack/react-router'
import type { ReportTable as Table } from '@vento/shared'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { cn } from '@/lib/cn'
import { cellText, isNumeric } from './format'

const TONE = { rose: 'bg-ro-bg/50', amber: 'bg-am-bg/50', muted: 'text-text-2' } as const

export function ReportTable({
  table,
  label,
  figures,
}: {
  table: Table
  label: string
  // The width every figure column takes, when the report has several tables.
  figures?: string | null | undefined
}) {
  const texts = table.columns.filter((c) => !isNumeric(c.kind)).length
  // Inline styles rather than classes: the first page's CSS is at its budget (bundle-budget.json).
  const fixed = figures
    ? {
        tableLayout: 'fixed' as const,
        overflowWrap: 'anywhere' as const,
        // On a phone the text columns keep room to read; the box scrolls sideways instead.
        minWidth: `calc(${table.columns.length - texts} * ${figures} + ${texts} * 9rem)`,
      }
    : undefined
  return (
    <div className="flex flex-col">
      {table.title ? (
        <h2 className="border-b border-border px-4 py-2.5 text-sm font-semibold">{table.title}</h2>
      ) : null}
      <ScrollRegion label={table.title ?? label} className="overflow-x-auto">
        <table className="w-full border-collapse text-sm" style={fixed}>
          {figures ? (
            <colgroup>
              {table.columns.map((c) => (
                <col key={c.key} style={isNumeric(c.kind) ? { width: figures } : undefined} />
              ))}
            </colgroup>
          ) : null}
          <thead>
            <tr className="border-b border-border bg-surface-2 text-left text-[13px] text-text-2">
              {table.columns.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  className={cn(
                    'px-3 py-2 font-medium whitespace-nowrap first:pl-4 last:pr-4',
                    isNumeric(c.kind) && 'text-right',
                  )}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {table.rows.length === 0 ? (
              <tr>
                <td colSpan={table.columns.length} className="px-4 py-8 text-center text-text-2">
                  {table.empty}
                </td>
              </tr>
            ) : (
              table.rows.map((r, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: report rows have no id; each load replaces the whole table.
                <tr key={`${r.reservationId ?? ''}${index}`} className={r.tone ? TONE[r.tone] : ''}>
                  {table.columns.map((c) => {
                    const value = r.cells[c.key]
                    const text = cellText(c.kind, value)
                    return (
                      <td
                        key={c.key}
                        className={cn(
                          'px-3 py-2 align-top first:pl-4 last:pr-4',
                          isNumeric(c.kind) ? 'num text-right whitespace-nowrap' : 'min-w-24',
                          c.kind === 'date' && 'num whitespace-nowrap',
                          value === 'Missing' || value === 'Not registered'
                            ? 'font-medium text-ro'
                            : undefined,
                        )}
                      >
                        {c.key === 'number' && r.reservationId && value ? (
                          <Link
                            to="/reservations/$reservationId"
                            params={{ reservationId: r.reservationId }}
                            className="num font-medium text-pri-ink hover:underline"
                          >
                            {text}
                          </Link>
                        ) : (
                          text
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))
            )}
          </tbody>
          {table.total ? (
            <tfoot>
              <tr className="border-t-2 border-border-strong font-semibold">
                {table.columns.map((c) => {
                  const value = table.total?.[c.key]
                  return (
                    <td
                      key={c.key}
                      className={cn(
                        'px-3 py-2 first:pl-4 last:pr-4',
                        isNumeric(c.kind) && 'num text-right whitespace-nowrap',
                      )}
                    >
                      {value == null ? '' : isNumeric(c.kind) ? cellText(c.kind, value) : value}
                    </td>
                  )
                })}
              </tr>
            </tfoot>
          ) : null}
        </table>
      </ScrollRegion>
    </div>
  )
}
