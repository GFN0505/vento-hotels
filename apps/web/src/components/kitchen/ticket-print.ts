// The 80mm kitchen ticket (design #21 KitchenTicket, printing skill): station, time, the table big,
// outlet, check, server and covers, then each item large with its choices and the kitchen note
// indented, and no prices. Built from a KitchenTicket only, so the sending tablet prints it from its
// own data while offline. Printed in a frame of its own so the app's chrome never prints; black and
// white, CSS keyword colours only.
import { clockOf, type KitchenTicket, seatWords } from '@vento/shared'

export const esc = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c,
  )

const seconds = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone,
  }).format(new Date(iso))

function ticketHtml(ticket: KitchenTicket, timeZone: string): string {
  const lines = ticket.lines
    .map((line) => {
      const under = [...(line.seat !== null ? [seatWords(line.seat)] : []), ...line.modifiers].map(
        (text) => `<div class="m">– ${esc(text)}</div>`,
      )
      const note = line.note ? `<div class="m n">– ${esc(line.note.toUpperCase())}</div>` : ''
      return `<div class="i"><div class="q">${line.quantity} × ${esc(line.name.toUpperCase())}</div>${under.join('')}${note}</div>`
    })
    .join('')
  const check = ticket.checkNumber === null ? '' : ` · check ${ticket.checkNumber}`
  const number = ticket.number === null ? 'Not yet numbered (offline)' : `Ticket #${ticket.number}`
  return `<section><div class="h"><span>${ticket.kind === 'void' ? 'VOID · ' : ''}${esc(ticket.station)}</span><span>${clockOf(ticket.sentAt, timeZone)}</span></div>
<div class="t"><div class="b"><small>${ticket.room ? 'ROOM' : 'TABLE'}</small><strong>${esc(ticket.room ?? ticket.table)}</strong></div><div class="w"><span>${esc(ticket.room ? `${ticket.outlet} · Room ${ticket.room}` : ticket.outlet)}${check}</span><span>Server: ${esc(ticket.server)}</span>${ticket.room ? '' : `<span>${ticket.covers} ${ticket.covers === 1 ? 'cover' : 'covers'}</span>`}</div></div>
<hr>${lines}<hr>
<div class="f"><span>Sent ${seconds(ticket.sentAt, timeZone)}</span><span>${number}</span></div>
${ticket.device ? `<div class="f"><span>Device ${esc(ticket.device)}</span>${ticket.printedOffline ? '<span>Printed offline</span>' : ''}</div>` : ''}</section>`
}

// One page per ticket, on an 80mm roll (the printable width is a variable: rolls differ).
export function ticketsHtml(tickets: readonly KitchenTicket[], timeZone: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Kitchen ticket</title>
<style>:root{--w:72mm}@page{size:80mm auto;margin:0}body{margin:0;font:13px/18px Inter,system-ui,sans-serif;color:black;background:white;font-variant-numeric:tabular-nums}
section{width:var(--w);padding:4mm;box-sizing:border-box;display:flex;flex-direction:column;gap:8px}section:not(:last-child){break-after:page}
.h,.f{display:flex;justify-content:space-between;gap:8px}.h{font-weight:700;font-size:14px;letter-spacing:.06em}
.t{display:flex;gap:10px}.b{background:white;color:black;border:2px solid black;padding:4px 12px;display:flex;flex-direction:column;align-items:center;min-width:70px}.b small{font-size:11px;font-weight:600}.b strong{font-size:30px;line-height:34px}
.w{display:flex;flex-direction:column;justify-content:center}hr{border:0;border-top:2px solid black;margin:0;width:100%}
.i{display:flex;flex-direction:column}.q{font-size:19px;line-height:25px;font-weight:700}.m{font-size:15px;padding-left:14px}.n{font-weight:700}</style></head>
<body>${tickets.map((ticket) => ticketHtml(ticket, timeZone)).join('')}</body></html>`
}

// Prints a page on this device's printer through the browser (kiosk printing makes it silent, set up
// per device). The browser can't tell whether paper came out; the screens say what to do if it didn't.
export function printHtml(html: string, title: string) {
  const frame = document.createElement('iframe')
  frame.title = title
  frame.setAttribute('aria-hidden', 'true')
  // 1×1 and invisible: some browsers won't print a frame of no size.
  frame.style.position = 'fixed'
  frame.style.width = '1px'
  frame.style.height = '1px'
  frame.style.opacity = '0'
  frame.style.border = '0'
  frame.style.pointerEvents = 'none'
  document.body.append(frame)
  setTimeout(() => frame.remove(), 60_000)
  const doc = frame.contentDocument
  if (!doc) {
    frame.remove()
    return
  }
  doc.open()
  doc.write(html)
  doc.close()
  frame.contentWindow?.focus()
  frame.contentWindow?.print()
}

export function printTickets(tickets: readonly KitchenTicket[], timeZone: string) {
  if (tickets.length === 0) return
  printHtml(ticketsHtml(tickets, timeZone), 'Kitchen ticket')
}
