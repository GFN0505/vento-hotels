// The A4 "Guest folio" (spec "Print folio", owner's answer to question 4; printing skill): a browser
// print layout, black and white friendly, tabular figures, ₦ amounts with a true minus. Titled Guest
// folio, never an invoice, and no number sequence. Built from folios.print (which writes
// folio.printed), in a frame on this page so nothing leaves the browser.
import {
  type AuditEventView,
  clockAt,
  dec,
  type FolioPrint,
  formatRateDate,
  toAmount,
} from '@vento/shared'
import type { AuditLine } from '@/components/audit/audit-sheet'
import { naira, tenderedLine } from './format'

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  )

export function folioHtml(data: FolioPrint): string {
  const rows = data.postings
    .map((p) => {
      const lines = p.taxLines.length
        ? `<div class="inc">Includes ${p.taxLines.map((l) => `${escapeHtml(l.name)} ${naira(l.amount)}`).join(' · ')}</div>`
        : ''
      const foreign = p.payment?.fx
        ? `<div class="inc">${escapeHtml(p.payment.currency)} ${escapeHtml(p.payment.amount)} at ₦${escapeHtml(p.payment.fx.rate)} (${p.payment.fx.source.toUpperCase()}, ${formatRateDate(p.payment.fx.date)})</div>`
        : ''
      // Bug report P3-10: naira cash's tendered and change.
      const tendered = p.payment ? tenderedLine(p.payment) : null
      const cash = tendered ? `<div class="inc">${escapeHtml(tendered)}</div>` : ''
      // Brick 11b: the guest's Paystack fee is a note, never a line on the folio.
      const fee =
        p.payment?.paystack && p.payment.paystack.guestFee !== '0.00'
          ? `<div class="inc">Confirmed by Paystack · Guest also paid the ${naira(p.payment.paystack.guestFee)} Paystack fee</div>`
          : ''
      return `<tr><td>${formatRateDate(p.businessDate, false)}</td><td>${escapeHtml(p.description)}${lines}${foreign}${cash}${fee}</td><td class="n">${naira(p.gross)}</td></tr>`
    })
    .join('')
  const taxes = data.taxes.map((t) => `${escapeHtml(t.name)} ${naira(t.amount)}`).join(' · ')
  const company = [
    data.hotel.entityName,
    data.hotel.rcNumber,
    data.hotel.tin ? `TIN ${data.hotel.tin}` : null,
  ]
    .filter(Boolean)
    .map((v) => escapeHtml(String(v)))
    .join(' · ')
  const printed = `${formatRateDate(data.printedAt.slice(0, 10))} ${clockAt(data.printedAt, data.timeZone)}`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Guest folio · ${escapeHtml(data.number)}</title>
<style>
@page { size: A4; margin: 16mm 14mm; }
body { font: 11pt/1.4 system-ui, sans-serif; color: black; margin: 0; }
h1 { font-size: 18pt; margin: 0 0 2mm; }
.top { display: flex; justify-content: space-between; gap: 8mm; border-bottom: 1px solid black; padding-bottom: 4mm; margin-bottom: 4mm; }
.muted, .inc { color: dimgray; font-size: 9pt; }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
th { text-align: left; border-bottom: 1px solid black; padding: 2mm 1mm; font-size: 9pt; text-transform: uppercase; }
td { border-bottom: 1px solid silver; padding: 2mm 1mm; vertical-align: top; }
.n { text-align: right; white-space: nowrap; }
.totals { margin-top: 4mm; margin-left: auto; width: 60%; }
.totals div { display: flex; justify-content: space-between; padding: 1mm 0; }
.balance { font-weight: 700; font-size: 13pt; border-top: 1px solid black; }
footer { margin-top: 8mm; font-size: 9pt; color: dimgray; }
</style></head><body>
<div class="top"><div><h1>Guest folio</h1><div>${escapeHtml(data.hotel.name)}</div><div class="muted">${escapeHtml(data.hotel.address ?? '')}</div><div class="muted">${company}</div></div>
<div><div><strong>${escapeHtml(data.guestName)}</strong></div><div>${escapeHtml(data.folioLabel)} · ${escapeHtml(data.number)}</div>
<div>${data.roomNumber ? `Room ${escapeHtml(data.roomNumber)} · ` : ''}${escapeHtml(data.roomTypeName)}</div>
<div>${formatRateDate(data.arrival, false)} – ${formatRateDate(data.departure)} · ${data.nights} ${data.nights === 1 ? 'night' : 'nights'}</div></div></div>
<table><thead><tr><th>Date</th><th>Description</th><th class="n">Amount</th></tr></thead><tbody>${rows}</tbody></table>
<div class="totals"><div><span>Charges</span><span>${naira(data.charges)}</span></div>
${taxes ? `<div class="muted"><span>Includes</span><span>${taxes}</span></div>` : ''}
<div><span>Payments</span><span>${naira(toAmount(dec(data.payments).negated()))}</span></div>
<div class="balance"><span>Balance</span><span>${naira(data.balance)}</span></div></div>
<footer>Printed ${printed} by ${escapeHtml(data.printedBy)}${data.deviceName ? ` · ${escapeHtml(data.deviceName)}` : ''}. Prices include taxes and service charge. This is not a tax invoice.</footer>
</body></html>`
}

export function printFolio(data: FolioPrint) {
  const frame = document.createElement('iframe')
  frame.title = 'Guest folio'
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
  doc.write(folioHtml(data))
  doc.close()
  setTimeout(() => {
    frame.contentWindow?.focus()
    frame.contentWindow?.print()
    setTimeout(() => frame.remove(), 60_000)
  }, 50)
}

type Fields = Record<string, unknown>
const fields = (value: unknown): Fields =>
  value && typeof value === 'object' ? (value as Fields) : {}

const WORDS: Record<string, string> = {
  'posting.charged': 'Charge posted',
  'minibar.posted': 'Minibar posted',
  'posting.reversed': 'Posting reversed',
  'posting.moved': 'Moved between folios',
  'payment.taken': 'Payment taken',
  'payment.voided': 'Payment voided',
  'payment.refunded': 'Refund',
  'payment.transfer_confirmed': 'Transfer confirmed',
  'penalty.charged': 'Penalty posted',
  'deposit.forfeited': 'Deposit forfeited',
  'folio.created': 'Folio added',
  'folio.payer_changed': 'Payer changed',
  'folio.printed': 'Folio printed',
  'payment.receipt_printed': 'Receipt printed',
}

const at = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Africa/Lagos',
})

export function describeFolioEvent(event: AuditEventView): AuditLine {
  const after = fields(event.after)
  const amount = after.gross ?? after.amountNgn ?? after.amount
  const change = [
    typeof after.chargeCode === 'string' ? after.chargeCode.replaceAll('_', ' ') : null,
    typeof after.method === 'string' ? after.method.replaceAll('_', ' ') : null,
    typeof amount === 'string' ? naira(amount) : null,
    typeof after.reference === 'string' ? `ref ${after.reference}` : null,
    typeof after.approverName === 'string' ? `approved by ${after.approverName}` : null,
  ].filter((v): v is string => Boolean(v))
  return {
    id: event.id,
    title: WORDS[event.action] ?? event.action,
    changes: change.length ? [change.join(' · ')] : [],
    who: event.actorName ?? 'Vento',
    when: at.format(new Date(event.createdAt)),
    reason: event.reason,
  }
}
