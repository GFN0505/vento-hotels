// How a report's cells read on screen, on paper and in Excel (spec: stage-1-reports.md, "User flow"
// 5). Pure, so it is tested without a browser. Screen and print share the words; the CSV keeps the
// raw values (amounts as plain numbers, dates as YYYY-MM-DD) so Excel can add them up.
import {
  dec,
  formatMoney,
  formatRateDate,
  monthLabel,
  type ReportCellKind,
  type ReportColumn,
  type ReportView,
} from '@vento/shared'

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// −₦5,000.00 with a true minus.
export const signedNaira = (amount: string) =>
  dec(amount).isNegative() ? `−${naira(dec(amount).abs().toFixed(2))}` : naira(amount)

const NUMERIC: readonly ReportCellKind[] = ['money', 'signed', 'count', 'percent']
export const isNumeric = (kind: ReportCellKind) => NUMERIC.includes(kind)

export function cellText(kind: ReportCellKind, value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '–'
  switch (kind) {
    case 'money':
      return naira(value)
    case 'signed':
      return signedNaira(value)
    case 'count':
      return Number(value).toLocaleString('en-NG')
    case 'percent':
      return `${value}%`
    case 'date':
      return formatRateDate(value, false)
    default:
      return value
  }
}

// "30 Nov 2026" · "1–30 Nov 2026" · "As of now"
export function coverLabel(view: Pick<ReportView, 'date' | 'from' | 'to'>): string {
  if (view.date) return formatRateDate(view.date)
  if (view.from && view.to) {
    if (view.from === view.to) return formatRateDate(view.from)
    return `${formatRateDate(view.from, view.from.slice(0, 4) !== view.to.slice(0, 4))}–${formatRateDate(view.to)}`
  }
  return 'As of now'
}

// --- Columns that line up across tables ------------------------------------------------------

// A report in several tables (the P&L's Rooms, Food, Beverage… sections): every figure column gets
// one width, wide enough for the longest figure or heading in any of them, so Month and Year to
// date sit at the same place in every section. The first text column takes the rest. One table
// sizes itself (null).
export function figureWidth(view: Pick<ReportView, 'tables'>): string | null {
  if (view.tables.length < 2) return null
  let chars = 0
  for (const table of view.tables) {
    for (const c of table.columns) {
      if (!isNumeric(c.kind)) continue
      const cells = [...table.rows.map((r) => r.cells), ...(table.total ? [table.total] : [])]
      for (const text of [c.label, ...cells.map((cells) => cellText(c.kind, cells[c.key]))]) {
        chars = Math.max(chars, text.length)
      }
    }
  }
  // A digit is 1ch in tabular figures; one more for the ₦ and headings, and the cell's padding.
  return chars ? `calc(${chars + 1}ch + 1.75rem)` : null
}

// --- P&L in one sentence -----------------------------------------------------------------------

// The P&L's opening line for an owner who isn't an accountant, built only from the Totals table the
// report already returns: "Kora Victoria Island made a ₦1,250,000.00 profit in November 2026
// (₦9,800,000.00 profit year to date)." A negative figure is a loss.
export function pnlSummary(view: ReportView): string | null {
  if (view.report !== 'profit_and_loss' || view.empty || !view.from) return null
  const totals = view.tables.find((t) => t.title === 'Totals')
  const net = totals?.rows.find((r) => r.cells.account === 'Net profit')?.cells
  if (!net?.month || !net.ytd) return null
  const who = view.companyWide ? view.hotel.entityName : view.hotel.name
  const month = dec(net.month)
  const made = month.isZero()
    ? 'broke even'
    : `made a ${naira(month.abs().toFixed(2))} ${month.isNegative() ? 'loss' : 'profit'}`
  const ytd = dec(net.ytd)
  const year = ytd.isZero()
    ? 'broke even'
    : `${naira(ytd.abs().toFixed(2))} ${ytd.isNegative() ? 'loss' : 'profit'}`
  return `${who} ${made} in ${monthLabel(view.from.slice(0, 7))} (${year} year to date).`
}

// --- Excel (CSV) -------------------------------------------------------------------------------

const csvCell = (value: string) =>
  /[",\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value

// A text cell starting like a formula (= + - @, a tab or a return) would run in Excel: a guest
// typed "=HYPERLINK(…)" as their name. Text gets a leading apostrophe; amounts keep their minus.
const FORMULA = /^[=+\-@\t\r]/
const safeText = (value: string) => (FORMULA.test(value) ? `'${value}` : value)

function csvTable(
  columns: readonly ReportColumn[],
  rows: readonly Record<string, string | null>[],
) {
  return rows.map((cells) =>
    columns
      .map((c) => {
        const value = cells[c.key] ?? ''
        return csvCell(isNumeric(c.kind) || c.kind === 'date' ? value : safeText(value))
      })
      .join(','),
  )
}

// One file: a title block, then each table with its header and total, a blank line between.
export function reportCsv(view: ReportView): string {
  const lines = [
    csvCell(safeText(`${view.title} · ${view.hotel.name}`)),
    csvCell(coverLabel(view)),
    ...view.figures.map((f) => [csvCell(f.label), csvCell(f.value)].join(',')),
    '',
  ]
  for (const table of view.tables) {
    if (table.title) lines.push(csvCell(table.title))
    lines.push(table.columns.map((c) => csvCell(c.label)).join(','))
    lines.push(
      ...csvTable(
        table.columns,
        table.rows.map((r) => r.cells),
      ),
    )
    if (table.total) lines.push(...csvTable(table.columns, [table.total]))
    lines.push('')
  }
  lines.push(...view.notes.map(csvCell), csvCell(view.source))
  // The byte-order mark tells Excel the file is UTF-8 (₦, names with accents).
  return `﻿${lines.join('\r\n')}\r\n`
}

export function reportFileName(view: ReportView, extension: string): string {
  const slug = `${view.title}-${view.hotel.name}-${view.date ?? view.to ?? view.hotel.businessDate}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  return `${slug}.${extension}`
}

export function downloadCsv(view: ReportView) {
  const blob = new Blob([reportCsv(view)], { type: 'text/csv;charset=utf-8' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = reportFileName(view, 'csv')
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}
