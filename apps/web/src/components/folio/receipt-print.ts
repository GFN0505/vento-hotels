// The 80mm payment receipt (bug report P3-9, printing skill): the hotel and its company's TIN, the
// guest, room, booking and folio, each payment with its method, masked reference, foreign tender
// with its rate and source, tendered and change for cash, the total received, and "REPRINT · copy
// n" from the second print. Built from payments.receipt (which records each print), printed in a
// hidden frame so the app's chrome never leaks in. Black and white, CSS keyword colours only,
// tabular figures, ₦ with kobo. Called a receipt for money received, never a tax invoice.
import { clockAt, formatRateDate, type PaymentReceipt } from '@vento/shared'
// Relative, so the layout's unit test resolves it without the app's alias.
import { esc, printHtml } from '../kitchen/ticket-print'
import { foreignLine, naira, paymentLine, tenderedLine } from './format'

function paymentRows(receipt: PaymentReceipt): string {
  return receipt.payments
    .map((p) => {
      // The folio's words, with who took it, without the shift.
      const how = paymentLine(p)
        .replace(/^Payment · /, '')
        .split(' · ')
        .filter((part) => !/^shift \d+$/.test(part))
        .join(' · ')
      const under = [
        foreignLine(p),
        tenderedLine(p),
        p.transfer && !p.transfer.confirmed && !p.match ? 'Not confirmed in the bank yet' : null,
        p.paystack ? 'Confirmed by Paystack' : null,
        p.voided ? 'Voided' : null,
      ].filter((v): v is string => Boolean(v))
      const sign = p.direction === 'out' ? '−' : ''
      return `<div class="r"><span>${esc(how)}${p.deposit ? ' · deposit' : ''}</span><span>${sign}${naira(p.amountNgn)}</span></div>${under.map((u) => `<div class="m">${esc(u)}</div>`).join('')}`
    })
    .join('')
}

export function receiptHtml(receipt: PaymentReceipt): string {
  const refund = receipt.payments.every((p) => p.direction === 'out')
  const title = refund ? 'Refund receipt' : 'Payment receipt'
  const reprint = receipt.copy > 1 ? `<div class="b">REPRINT · copy ${receipt.copy}</div>` : ''
  const company = [receipt.hotel.entityName, receipt.hotel.tin ? `TIN ${receipt.hotel.tin}` : null]
    .filter(Boolean)
    .join(' · ')
  const printed = `${formatRateDate(receipt.printedAt.slice(0, 10))} ${clockAt(receipt.printedAt, receipt.timeZone)}`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>:root{--w:72mm}@page{size:80mm auto;margin:0}body{margin:0;font:13px/18px Inter,system-ui,sans-serif;color:black;background:white;font-variant-numeric:tabular-nums}
section{width:var(--w);padding:4mm;box-sizing:border-box;display:flex;flex-direction:column;gap:6px}
.c{display:flex;flex-direction:column;align-items:center;text-align:center}.r{display:flex;justify-content:space-between;gap:8px}.r span:last-child{white-space:nowrap}.m{padding-left:10px;font-size:12px}.s{font-size:12px}.b{font-size:16px;font-weight:700}
hr{border:0;border-top:1px dashed black;margin:0;width:100%}</style></head><body><section>
<div class="c"><strong>${esc(receipt.hotel.name)}</strong>${receipt.hotel.address ? `<span class="s">${esc(receipt.hotel.address)}</span>` : ''}<span class="s">${esc(company)}</span><span>${title}</span>${reprint}</div><hr>
<div class="r s"><span>${esc(receipt.guestName)}</span><span>${receipt.roomNumber ? `Room ${esc(receipt.roomNumber)}` : ''}</span></div>
<div class="r s"><span>${esc(receipt.reservationNumber)} · Folio ${receipt.folioLetter}</span><span>Business date ${formatRateDate(receipt.businessDate)}</span></div><hr>
${paymentRows(receipt)}<hr>
<div class="r b"><span>${refund ? 'Refunded' : 'Received'}</span><span>${naira(refund ? receipt.total.replace(/^-/, '') : receipt.total)}</span></div>
<div class="s">This is a receipt for money received, not a tax invoice.</div>
<div class="s">Printed ${printed} by ${esc(receipt.printedBy)}${receipt.deviceName ? ` · ${esc(receipt.deviceName)}` : ''}</div>
</section></body></html>`
}

export const printPaymentReceipt = (receipt: PaymentReceipt) =>
  printHtml(receiptHtml(receipt), 'Payment receipt')
