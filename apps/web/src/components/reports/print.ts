// A report on A4 (printing skill; spec "User flow" 5): what's on screen, black and white, tabular
// figures, ₦ with a true minus; landscape when a table is wide. The browser's own dialog gives
// Print or Save as PDF. Built in a frame on this page, so nothing leaves the browser.
import type { ReportView } from '@vento/shared'
import { cellText, coverLabel, figureWidth, isNumeric } from './format'

const esc = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  )

export function reportHtml(view: ReportView, printedAt: string): string {
  const wide = view.tables.some((t) => t.columns.length > 7)
  const figures = view.figures
    .map(
      (f) =>
        `<div class="fig"><div class="lbl">${esc(f.label)}</div><div class="val">${esc(cellText(f.kind, f.value))}</div>${f.context ? `<div class="muted">${esc(f.context)}</div>` : ''}</div>`,
    )
    .join('')
  // Several tables: the figure columns line up from one to the next, as on screen.
  const width = figureWidth(view)
  const tables = view.tables
    .map((table) => {
      const cols = width
        ? `<colgroup>${table.columns.map((c) => (isNumeric(c.kind) ? `<col style="width:${width}">` : '<col>')).join('')}</colgroup>`
        : ''
      const head = table.columns
        .map((c) => `<th class="${isNumeric(c.kind) ? 'n' : ''}">${esc(c.label)}</th>`)
        .join('')
      const line = (cells: Record<string, string | null>, total = false) =>
        `<tr${total ? ' class="total"' : ''}>${table.columns
          .map(
            (c) =>
              `<td class="${isNumeric(c.kind) ? 'n' : ''}">${esc(cells[c.key] == null && total ? '' : cellText(c.kind, cells[c.key]))}</td>`,
          )
          .join('')}</tr>`
      const body = table.rows.length
        ? table.rows.map((r) => line(r.cells)).join('')
        : `<tr><td colspan="${table.columns.length}">${esc(table.empty)}</td></tr>`
      return `<section>${table.title ? `<h2>${esc(table.title)}</h2>` : ''}<table${width ? ' style="table-layout:fixed"' : ''}>${cols}<thead><tr>${head}</tr></thead><tbody>${body}${table.total ? line(table.total, true) : ''}</tbody></table></section>`
    })
    .join('')
  const notes = view.notes.map((n) => `<p class="muted">${esc(n)}</p>`).join('')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(view.title)} · ${esc(view.hotel.name)} · ${esc(coverLabel(view))}</title>
<style>
@page { size: A4 ${wide ? 'landscape' : 'portrait'}; margin: 12mm; }
body { font: 9pt/1.35 system-ui, sans-serif; color: black; margin: 0; }
h1 { font-size: 14pt; margin: 0 0 1mm; }
h2 { font-size: 8.5pt; text-transform: uppercase; letter-spacing: .04em; margin: 3mm 0 1mm; }
.top { border-bottom: 1.5px solid black; padding-bottom: 2mm; margin-bottom: 3mm; }
.muted { color: dimgray; margin: 1mm 0 0; }
.figs { display: flex; gap: 6mm; margin-bottom: 3mm; }
.lbl { font-size: 8pt; color: dimgray; }
.val { font-size: 12pt; font-weight: 600; font-variant-numeric: tabular-nums; }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
th, td { padding: .7mm 1mm; border-bottom: 1px solid silver; text-align: left; vertical-align: top; }
th { font-size: 8pt; font-weight: 600; border-bottom: 1px solid black; }
tr { break-inside: avoid; }
thead { display: table-header-group; }
.n { text-align: right; white-space: nowrap; }
.total td { font-weight: 700; border-top: 1px solid black; }
footer { margin-top: 4mm; font-size: 8pt; color: dimgray; }
</style></head><body>
<div class="top"><h1>${esc(view.title)} · ${esc(view.hotel.name)}</h1>
<div>${esc(view.hotel.entityName)} · ${esc(coverLabel(view))}${view.foreignOnly ? ' · foreign nationals only' : ''}</div></div>
<div class="figs">${figures}</div>
${tables}
${notes}
<footer>${esc(view.source)} · Printed ${esc(printedAt)}</footer>
</body></html>`
}

export function printReport(view: ReportView, printedAt: string) {
  const frame = document.createElement('iframe')
  frame.title = view.title
  Object.assign(frame.style, { position: 'fixed', width: '0', height: '0', border: '0' })
  document.body.append(frame)
  const doc = frame.contentDocument
  if (!doc) {
    frame.remove()
    return
  }
  doc.open()
  doc.write(reportHtml(view, printedAt))
  doc.close()
  setTimeout(() => {
    frame.contentWindow?.focus()
    frame.contentWindow?.print()
    setTimeout(() => frame.remove(), 60_000)
  }, 50)
}
