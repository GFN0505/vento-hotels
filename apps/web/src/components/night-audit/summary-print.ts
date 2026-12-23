// The night audit summary (spec: step 4, "Summary (A4)"; printing skill): one A4 page of a day
// close's frozen figures, black and white, tabular figures, ₦ with a true minus. No guest names,
// contact details or ID data: no-shows by reservation number only. Built from closes.print (which
// records day_close.printed), in a frame on this page so nothing leaves the browser.
import {
  type DayClosePrint,
  DEPARTMENT_LABELS,
  type Department,
  dec,
  differenceWords,
  formatRateDate,
  ROOM_FIGURES,
} from '@vento/shared'
import { naira } from './model'
import { closedAtLabel, methodLabel } from './run-model'

const esc = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  )

// −₦5,000.00 with a true minus.
const signed = (amount: string) =>
  dec(amount).isNegative() ? `−${naira(dec(amount).abs().toFixed(2))}` : naira(amount)

const row = (label: string, value: string) =>
  `<tr><td>${esc(label)}</td><td class="n">${value}</td></tr>`

const section = (title: string, rows: string) =>
  rows ? `<section><h2>${esc(title)}</h2><table>${rows}</table></section>` : ''

export function summaryHtml(data: DayClosePrint): string {
  const f = data.figures
  const D = formatRateDate(data.businessDate)
  const r = f.rooms
  const rooms = [
    row('Rooms available', `${r.available}`),
    row('Out of order', `${r.outOfOrder}`),
    row('Occupied', `${r.occupied}`),
    row('Occupancy', `${r.occupancyPercent}%`),
    row(`${ROOM_FIGURES.adr.name} (${ROOM_FIGURES.adr.code})`, naira(r.adr)),
    row(`${ROOM_FIGURES.revpar.name} (${ROOM_FIGURES.revpar.code})`, naira(r.revpar)),
    row('Arrivals · departures', `${r.arrivals} · ${r.departures}`),
  ].join('')
  const revenue = f.revenue
    .map((line) =>
      row(
        `${DEPARTMENT_LABELS[line.department as Department] ?? line.department} · ${line.source.replaceAll('_', ' ')}`,
        signed(line.net),
      ),
    )
    .concat(row('Revenue before taxes', `<strong>${signed(f.revenueNet)}</strong>`))
    .join('')
  const taxes = f.taxes
    .map((t) => row(`${t.name} ${t.ratePercent}% on ${naira(t.base)}`, signed(t.amount)))
    .join('')
  const payments = f.payments
    .map((p) =>
      row(
        `${methodLabel(p.method)} · ${p.direction === 'in' ? 'received' : 'refunded'} (${p.count})`,
        p.direction === 'in' ? naira(p.amountNgn) : signed(`-${p.amountNgn}`),
      ),
    )
    .concat(
      f.foreignCash.map((c) =>
        row(`Foreign cash tendered · ${c.currency}`, esc(`${c.currency} ${c.amount}`)),
      ),
    )
    .join('')
  const other = [
    row(`City ledger invoiced (${f.cityLedger.invoices})`, naira(f.cityLedger.invoiced)),
    row('City ledger received', naira(f.cityLedger.received)),
    row('Deposits held', naira(f.depositsHeld)),
    row(
      `No-shows ${f.noShows.count}${f.noShows.waived ? ` · ${f.noShows.waived} waived` : ''}${f.noShows.numbers.length ? ` · ${f.noShows.numbers.join(', ')}` : ''}`,
      naira(f.noShows.charged),
    ),
  ].join('')
  const shifts = f.shifts
    .map((s) => {
      const words = differenceWords(s.difference)
      return row(
        `Shift ${s.number} · ${s.drawerName} · ${s.cashierName}${s.closedByName ? ` · closed by ${s.closedByName}` : ''}`,
        words ? `${words.amount} ${words.words}` : 'Balanced',
      )
    })
    .join('')
  const balances = f.balances
    .map(
      (b) =>
        `<tr><td>${esc(b.label)}</td><td class="n">${signed(b.broughtForward)}</td><td class="n">${signed(b.movement)}</td><td class="n">${signed(b.carriedForward)}</td></tr>`,
    )
    .join('')
  const printed = closedAtLabel(data.printedAt, data.timeZone)
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Night audit summary · ${esc(data.hotelName)} · ${D}</title>
<style>
@page { size: A4; margin: 12mm 12mm; }
body { font: 9pt/1.35 system-ui, sans-serif; color: black; margin: 0; }
h1 { font-size: 14pt; margin: 0 0 1mm; }
h2 { font-size: 8.5pt; text-transform: uppercase; letter-spacing: .04em; margin: 0 0 1mm; border-bottom: 1px solid black; padding-bottom: .5mm; }
.top { border-bottom: 1.5px solid black; padding-bottom: 2mm; margin-bottom: 3mm; }
.muted { color: dimgray; }
.cols { columns: 2; column-gap: 8mm; }
section { break-inside: avoid; margin-bottom: 3mm; }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
td, th { padding: .6mm .5mm; border-bottom: 1px solid silver; vertical-align: top; text-align: left; }
th { font-size: 8pt; font-weight: 600; }
.n { text-align: right; white-space: nowrap; }
.bal { margin-top: 2mm; }
.ok { font-weight: 700; margin-top: 1mm; }
footer { margin-top: 4mm; font-size: 8pt; color: dimgray; }
</style></head><body>
<div class="top"><h1>Night audit summary · ${esc(data.hotelName)} · business date ${D}</h1>
<div>${esc(data.entityName)} · ${data.vatRegistered ? 'VAT registered' : 'Not VAT registered'}</div>
<div class="muted">Closed ${closedAtLabel(data.closedAt, data.timeZone)} by ${esc(data.closedByName)}${data.firstClose ? ' · first night audit (go-live)' : ''}</div></div>
<div class="cols">
${section('Rooms', rooms)}
${section('Revenue by department', revenue)}
${section('Taxes and service charge', taxes)}
${section('Payments and refunds', payments)}
${section('City ledger, deposits and no-shows', other)}
${section('Shifts closed', shifts)}
</div>
<section class="bal"><h2>Balances</h2><table><thead><tr><th></th><th class="n">Brought forward</th><th class="n">Movement</th><th class="n">Carried forward</th></tr></thead><tbody>${balances}</tbody></table>
<div class="ok">${f.balanced ? 'Balanced' : 'Not balanced'}</div></section>
<footer>Printed ${printed} by ${esc(data.printedBy)}</footer>
</body></html>`
}

export function printSummary(data: DayClosePrint) {
  const frame = document.createElement('iframe')
  frame.title = 'Night audit summary'
  Object.assign(frame.style, {
    position: 'fixed',
    width: '0',
    height: '0',
    border: '0',
    right: '0',
    bottom: '0',
  })
  document.body.append(frame)
  const doc = frame.contentDocument
  if (!doc) return
  doc.open()
  doc.write(summaryHtml(data))
  doc.close()
  setTimeout(() => {
    frame.contentWindow?.focus()
    frame.contentWindow?.print()
    setTimeout(() => frame.remove(), 60_000)
  }, 50)
}
