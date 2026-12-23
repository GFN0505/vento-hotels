// The 80mm bill and receipt (design #21 Receipt, printing skill): outlet, "Bill 42" with REPRINT ·
// copy n from the second print, table, covers and server, each item with its choices and seat, what
// the total includes, the total; a receipt adds each payment and "Paid in full". Built from the
// check on the tablet only, so it prints offline. Black and white, CSS keyword colours only, tabular
// figures, ₦ with kobo.
import {
  billTitle,
  clockOf,
  dec,
  INCLUDES_WORDS,
  includesLineWords,
  METHOD_WORDS,
  type PosCheck,
  seatWords,
  totalWords,
} from '@vento/shared'
import { esc, printHtml } from '@/components/kitchen/ticket-print'

// place: "Table 12", or "Room 502" for a room-service order (brick 6b).
type Where = { outlet: string; place: string; timeZone: string }

const when = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  }).format(new Date(iso))

type Kind = 'bill' | 'receipt' | 'room'
type Room = { roomNumber: string; guestName: string }

function body(check: PosCheck, where: Where, kind: Kind, room?: Room): string {
  const lines = check.lines
    .map((line) => {
      const under = [
        ...(line.seat !== null ? [seatWords(line.seat)] : []),
        ...line.modifiers.map((modifier) => modifier.name),
        ...(line.note ? [line.note] : []),
        ...(line.comp ? [`Comp · ${line.comp.reason}`] : []),
      ].map((text) => `<div class="m">${esc(text)}</div>`)
      return `<div class="r"><span>${line.quantity} × ${esc(line.name)}</span><span>${totalWords(line.lineTotal)}</span></div>${under.join('')}`
    })
    .join('')
  // Before taxes over the total, and under it "Includes" with service charge, VAT and consumption
  // tax, each with its rate, and any rounding kobo, so the lines add up to the total (D10); or one
  // line saying taxes are included when the hotel's taxes aren't known.
  const taxes = check.taxes?.lines.length ? check.taxes : null
  const net = taxes
    ? `<div class="r s"><span>Before taxes</span><span>${totalWords(taxes.net)}</span></div>`
    : ''
  const includes = taxes
    ? `<div class="s">Includes</div>${taxes.lines
        .map(
          (line) =>
            `<div class="r s"><span>${esc(includesLineWords(line))}</span><span>${totalWords(line.amount)}</span></div>`,
        )
        .join('')}${
        dec(taxes.rounding).isZero()
          ? ''
          : `<div class="r s"><span>Rounding</span><span>${totalWords(taxes.rounding)}</span></div>`
      }`
    : `<div class="s">${INCLUDES_WORDS}</div>`
  const paid =
    kind === 'receipt'
      ? `<hr>${check.payments
          .map(
            (payment) =>
              `<div class="r"><span>${METHOD_WORDS[payment.method]}${payment.reference ? ` · ${esc(payment.reference)}` : ''}${payment.notConfirmed ? ' · not confirmed' : ''}</span><span>${totalWords(payment.amount)}</span></div>`,
          )
          .join(
            '',
          )}<div class="r b"><span>Paid in full</span><span>${totalWords(check.total)}</span></div>`
      : ''
  const title =
    kind === 'receipt'
      ? `Receipt · check ${check.number}`
      : kind === 'room'
        ? `Room charge · check ${check.number}`
        : billTitle(check)
  // The guest signs the printed bill: there is no guest PIN (owner, 8 Dec 2026).
  const charge =
    kind === 'room' && room
      ? `<hr><div class="r b"><span>Charge to room ${esc(room.roomNumber)}</span></div><div>${esc(room.guestName)}</div><div class="sig"><span>Guest signature</span></div>`
      : ''
  return `<section><div class="c"><strong>${esc(where.outlet)}</strong><span>${esc(title)}</span></div>
<div class="r s"><span>${esc(where.place)}${check.room ? '' : ` · ${check.covers} ${check.covers === 1 ? 'cover' : 'covers'}`}</span><span>${when(check.billedAt ?? check.openedAt, where.timeZone)}</span></div>
<div class="r s"><span>${esc(check.serverName)}</span><span>${clockOf(check.openedAt, where.timeZone)}</span></div><hr>${lines}<hr>${net}
<div class="r b"><span>Total</span><span>${totalWords(check.total)}</span></div>${includes}${paid}${charge}</section>`
}

function page(check: PosCheck, where: Where, kind: Kind, room?: Room): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${kind === 'receipt' ? 'Receipt' : 'Bill'}</title>
<style>:root{--w:72mm}@page{size:80mm auto;margin:0}body{margin:0;font:13px/18px Inter,system-ui,sans-serif;color:black;background:white;font-variant-numeric:tabular-nums}
section{width:var(--w);padding:4mm;box-sizing:border-box;display:flex;flex-direction:column;gap:6px}
.c{display:flex;flex-direction:column;align-items:center;font-size:15px}.r{display:flex;justify-content:space-between;gap:8px}.m{padding-left:14px;font-size:12px}.s{font-size:12px}.b{font-size:16px;font-weight:700}
hr{border:0;border-top:1px dashed black;margin:0;width:100%}.sig{margin-top:28px;border-top:1px solid black;padding-top:2px;font-size:12px}</style></head><body>${body(check, where, kind, room)}</body></html>`
}

export const billPageHtml = (check: PosCheck, where: Where) => page(check, where, 'bill')
export const receiptPageHtml = (check: PosCheck, where: Where) => page(check, where, 'receipt')
export const printBill = (check: PosCheck, where: Where) =>
  printHtml(billPageHtml(check, where), 'Bill')
export const printReceipt = (check: PosCheck, where: Where) =>
  printHtml(receiptPageHtml(check, where), 'Receipt')
export const roomSlipPageHtml = (check: PosCheck, where: Where, room: Room) =>
  page(check, where, 'room', room)
export const printRoomSlip = (check: PosCheck, where: Where, room: Room) =>
  printHtml(roomSlipPageHtml(check, where, room), 'Room charge')
