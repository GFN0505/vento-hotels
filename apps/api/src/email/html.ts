// The building blocks of every Vento email's HTML (decision 0049, "Branded emails"): table-based
// and inline-styled, because Gmail, Outlook and Apple Mail drop most CSS. One shared layout, a
// white card with clear headings, one main button with its plain link below, and a footer with the
// hotel's contacts. No tracking pixels, no remote fonts or images: the only image is the logo,
// attached to the email itself (cid:logo, see inline-logo.ts). Every value is escaped here, so a
// guest called "<script>" stays text.
import type { EmailBrand } from './brand.ts'

// The app's own tokens (apps/web/src/tokens.css), light theme; dark mode overrides them below.
export const COLOURS = {
  page: '#f5f6f8',
  card: '#ffffff',
  soft: '#f9fafb',
  border: '#e4e7ec',
  text: '#101828',
  text2: '#475467',
  text3: '#667085',
  navy: '#0e1630',
  sideText: '#b9c0d8',
  violet: '#6364f0',
  green: '#067647',
  greenBg: '#ecfdf3',
  amber: '#b54708',
  amberBg: '#fffaeb',
  rose: '#c01048',
  roseBg: '#fff1f3',
} as const

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

export const esc = (value: string | number): string =>
  String(value).replace(/[&<>"']/g, (c) => ENTITIES[c] ?? c)

// Only absolute web, mail and phone links ever become an href: anything else (a relative path, a
// javascript: URL) is shown as text, never followed.
export function safeHref(url: string): string | null {
  const trimmed = url.trim()
  return /^(https?:\/\/|mailto:|tel:)[^\s"'<>]+$/i.test(trimmed) ? trimmed : null
}

export const link = (url: string, label: string = url, colour: string = COLOURS.violet) => {
  const href = safeHref(url)
  if (!href) return esc(label)
  return `<a href="${esc(href)}" style="color:${colour};text-decoration:underline;word-break:break-word">${esc(label)}</a>`
}

// A paragraph. Lines in the text become line breaks; web addresses in it become links.
export function para(text: string, options: { muted?: boolean; size?: number } = {}): string {
  const colour = options.muted ? COLOURS.text3 : COLOURS.text2
  const size = options.size ?? 15
  const body = text
    .split('\n')
    .map((line) => linkify(line))
    .join('<br>')
  return `<p class="t2" style="margin:0 0 14px;font-family:${FONT};font-size:${size}px;line-height:1.6;color:${colour}">${body}</p>`
}

// Escapes a line and turns the absolute web addresses in it into links.
export function linkify(line: string): string {
  const parts = line.split(/(https?:\/\/[^\s<>"']+)/g)
  return parts
    .map((part, i) => {
      if (i % 2 === 0) return esc(part)
      // A full stop or comma after a link ends the sentence, not the address.
      const [, url = part, tail = ''] = part.match(/^(.*?)([.,;:!?)]*)$/) ?? []
      return `${link(url)}${esc(tail)}`
    })
    .join('')
}

export const heading = (text: string) =>
  `<h1 class="t1" style="margin:0 0 16px;font-family:${FONT};font-size:22px;line-height:1.3;font-weight:700;color:${COLOURS.text}">${esc(text)}</h1>`

export const subheading = (text: string) =>
  `<h2 class="t1" style="margin:24px 0 10px;font-family:${FONT};font-size:16px;line-height:1.4;font-weight:700;color:${COLOURS.text}">${esc(text)}</h2>`

export type Tone = 'neutral' | 'good' | 'warn' | 'bad'

const TONES: Record<Tone, { fg: string; bg: string }> = {
  neutral: { fg: COLOURS.text2, bg: COLOURS.soft },
  good: { fg: COLOURS.green, bg: COLOURS.greenBg },
  warn: { fg: COLOURS.amber, bg: COLOURS.amberBg },
  bad: { fg: COLOURS.rose, bg: COLOURS.roseBg },
}

// A small status pill: "Due today", "Overdue", "Paid".
export function pill(text: string, tone: Tone = 'neutral'): string {
  const { fg, bg } = TONES[tone]
  return `<span style="display:inline-block;padding:3px 10px;border-radius:999px;background:${bg};color:${fg};font-family:${FONT};font-size:12px;font-weight:600;line-height:1.5">${esc(text)}</span>`
}

export type Row = { label: string; value: string; strong?: boolean; html?: string }

// A summary card: a title, an optional status, then label and value rows. Used for the stay card,
// statements, reminders and payslips. `html` on a row is already-built markup (a pill).
export function card(options: {
  title?: string
  status?: { text: string; tone: Tone }
  big?: { label: string; value: string }
  rows: readonly Row[]
}): string {
  const head =
    options.title || options.status
      ? `<tr><td colspan="2" style="padding:0 0 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="t1" style="font-family:${FONT};font-size:13px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:${COLOURS.text3}">${esc(options.title ?? '')}</td><td align="right">${options.status ? pill(options.status.text, options.status.tone) : ''}</td></tr></table></td></tr>`
      : ''
  const big = options.big
    ? `<tr><td colspan="2" style="padding:0 0 14px"><div class="t3" style="font-family:${FONT};font-size:13px;color:${COLOURS.text3}">${esc(options.big.label)}</div><div class="t1" style="font-family:${FONT};font-size:30px;line-height:1.2;font-weight:700;color:${COLOURS.text};font-variant-numeric:tabular-nums">${esc(options.big.value)}</div></td></tr>`
    : ''
  const rows = options.rows
    .map(
      (row, i) =>
        `<tr><td class="t3 line" style="padding:9px 12px 9px 0;${i > 0 || big ? `border-top:1px solid ${COLOURS.border};` : ''}font-family:${FONT};font-size:14px;color:${COLOURS.text3};vertical-align:top">${esc(row.label)}</td><td class="t1 line" align="right" style="padding:9px 0;${i > 0 || big ? `border-top:1px solid ${COLOURS.border};` : ''}font-family:${FONT};font-size:14px;color:${COLOURS.text};font-weight:${row.strong ? 700 : 500};font-variant-numeric:tabular-nums;text-align:right">${row.html ?? esc(row.value)}</td></tr>`,
    )
    .join('')
  return `<table role="presentation" class="soft" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px;background:${COLOURS.soft};border:1px solid ${COLOURS.border};border-radius:12px"><tr><td style="padding:18px 18px 10px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${head}${big}${rows}</table></td></tr></table>`
}

// Headline figures as big numbers, two to a row (stacks fine on a phone at 50% each).
export function bigNumbers(items: readonly { label: string; value: string; sub?: string }[]) {
  const cells = items.map(
    (item) =>
      `<td class="soft tile" width="50%" style="padding:14px 16px;background:${COLOURS.soft};border:1px solid ${COLOURS.border};border-radius:12px;vertical-align:top"><div class="t3" style="font-family:${FONT};font-size:12px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:${COLOURS.text3}">${esc(item.label)}</div><div class="t1 big" style="padding-top:4px;font-family:${FONT};font-size:26px;line-height:1.2;font-weight:700;color:${COLOURS.text};font-variant-numeric:tabular-nums">${esc(item.value)}</div>${item.sub ? `<div class="t3" style="padding-top:2px;font-family:${FONT};font-size:13px;color:${COLOURS.text3}">${esc(item.sub)}</div>` : ''}</td>`,
  )
  const rows: string[] = []
  for (let i = 0; i < cells.length; i += 2) {
    const second = cells[i + 1] ?? '<td width="50%"></td>'
    rows.push(`<tr>${cells[i]}<td width="10" style="width:10px"></td>${second}</tr>`)
    if (i + 2 < cells.length)
      rows.push(
        '<tr><td colspan="3" height="10" style="height:10px;line-height:10px;font-size:0">&nbsp;</td></tr>',
      )
  }
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px">${rows.join('')}</table>`
}

// A compact list for exceptions: what happened and who on the left, the amount on the right. Two
// columns, so it reads on a 375px phone.
export function itemList(items: readonly { title: string; detail?: string; amount?: string }[]) {
  const rows = items
    .map(
      (item, i) =>
        `<tr><td class="line" style="padding:9px 12px 9px 0;${i > 0 ? `border-top:1px solid ${COLOURS.border};` : ''}vertical-align:top"><div class="t1" style="font-family:${FONT};font-size:14px;line-height:1.45;color:${COLOURS.text}">${esc(item.title)}</div>${item.detail ? `<div class="t3" style="padding-top:2px;font-family:${FONT};font-size:13px;line-height:1.45;color:${COLOURS.text3}">${esc(item.detail)}</div>` : ''}</td><td class="t1 line amt" align="right" style="padding:9px 0;${i > 0 ? `border-top:1px solid ${COLOURS.border};` : ''}vertical-align:top;text-align:right;white-space:nowrap;font-family:${FONT};font-size:14px;font-weight:600;color:${COLOURS.text};font-variant-numeric:tabular-nums">${esc(item.amount ?? '')}</td></tr>`,
    )
    .join('')
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px">${rows}</table>`
}

export type Button = { label: string; url: string }

// The one main button, bulletproof in Outlook (a coloured cell, not a styled link alone), with the
// plain address in small text below for clients that hide buttons or for copying.
export function button(target: Button, colour: string): string {
  const href = safeHref(target.url)
  if (!href) return ''
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 10px"><tr><td class="${colour === COLOURS.text ? 'btn btn-ink' : 'btn'}" bgcolor="${colour}" style="border-radius:10px;background:${colour};padding:13px 24px"><a href="${esc(href)}" style="display:block;font-family:${FONT};font-size:15px;font-weight:600;line-height:1.2;color:#ffffff;text-decoration:none;border-radius:10px">${esc(target.label)}</a></td></tr></table><p class="t3" style="margin:0 0 20px;font-family:${FONT};font-size:12px;line-height:1.5;color:${COLOURS.text3};word-break:break-all">Or open this link: ${link(href, href, COLOURS.text3)}</p>`
}

// One link on its own line ("Get directions").
export const linkLine = (url: string, label: string) =>
  `<p style="margin:0;font-family:${FONT};font-size:14px;line-height:1.5">${link(url, label)}</p>`

// A quiet box for how to pay, notes and the like.
export const note = (inner: string) =>
  `<table role="presentation" class="soft" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px;background:${COLOURS.soft};border-radius:12px"><tr><td style="padding:14px 16px">${inner}</td></tr></table>`

const DARK_CSS = `
:root{color-scheme:light dark;supported-color-schemes:light dark}
@media (prefers-color-scheme:dark){
.bg{background:#0a0f1e!important}
.card{background:#111827!important;border-color:#1f2a44!important}
.soft{background:#172033!important;border-color:#26324d!important}
.t1{color:#f2f4f7!important}
.t2{color:#c4cad6!important}
.t3{color:#98a2b3!important}
.line{border-color:#26324d!important}
.hotel-head{border-color:#26324d!important}
.btn-ink{background:#f2f4f7!important}
.btn-ink a{color:#101828!important}
}
@media only screen and (max-width:620px){
.pad{padding-left:20px!important;padding-right:20px!important}
.big{font-size:21px!important}
.tile{padding:12px!important}
.amt{white-space:normal!important}
}`

function header(brand: EmailBrand): string {
  if (brand.kind === 'vento') {
    // Navy band with the mark (cid:logo, see vento-mark.ts) and the lockup "Vento | Hotels".
    return `<tr><td class="pad" bgcolor="${COLOURS.navy}" style="background:${COLOURS.navy};border-radius:16px 16px 0 0;padding:20px 32px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><!--logo--><td style="padding-right:10px;vertical-align:middle"><img src="cid:logo" width="28" height="28" alt="" style="display:block;border:0;width:28px;height:28px"></td><!--/logo--><td style="vertical-align:middle;font-family:${FONT};font-size:18px;font-weight:700;color:#ffffff">Vento</td><td style="vertical-align:middle;padding:0 10px"><div style="width:1px;height:18px;background:#3a4466"></div></td><td style="vertical-align:middle;font-family:${FONT};font-size:18px;font-weight:500;letter-spacing:0.02em;color:${COLOURS.sideText}">Hotels</td></tr></table></td></tr>`
  }
  // The hotel's (or company's) own name, with its logo beside it when it has one. The name stays
  // when the logo can't be attached, so the header never shows a broken image.
  const logo = brand.logo
    ? `<!--logo--><td style="padding-right:14px;vertical-align:middle"><img src="cid:logo" width="48" height="48" alt="${esc(brand.name)} logo" style="display:block;border:0;width:48px;height:48px;border-radius:10px;object-fit:contain"></td><!--/logo-->`
    : ''
  return `<tr><td class="pad card hotel-head" bgcolor="${COLOURS.card}" style="background:${COLOURS.card};border-radius:16px 16px 0 0;padding:24px 32px 18px;border-bottom:1px solid ${COLOURS.border}"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>${logo}<td class="t1" style="vertical-align:middle;font-family:${FONT};font-size:19px;line-height:1.3;font-weight:700;color:${COLOURS.text}">${esc(brand.name)}</td></tr></table></td></tr>`
}

// The international form of a Nigerian number for wa.me links: +234 801 234 5678 → 2348012345678.
export function waNumber(phone: string): string | null {
  const digits = phone.replace(/\D/g, '')
  if (digits.startsWith('234') && digits.length >= 12) return digits
  if (digits.startsWith('0') && digits.length === 11) return `234${digits.slice(1)}`
  return digits.length >= 10 ? digits : null
}

function footer(brand: EmailBrand, security: string | undefined): string {
  const lines: string[] = []
  if (security) {
    lines.push(
      `<p class="t2" style="margin:0 0 12px;font-family:${FONT};font-size:13px;line-height:1.5;color:${COLOURS.text2}"><strong>${esc(security)}</strong></p>`,
    )
  }
  const small = (html: string) =>
    `<p class="t3" style="margin:0 0 4px;font-family:${FONT};font-size:12px;line-height:1.6;color:${COLOURS.text3}">${html}</p>`
  if (brand.kind === 'vento') {
    lines.push(small('Vento Hotels · Hotel management for Nigerian hotel groups'))
    lines.push(small('You got this email because of your Vento Hotels account.'))
  } else {
    lines.push(small(`<strong>${esc(brand.name)}</strong>`))
    if (brand.address) lines.push(small(esc(brand.address)))
    const contacts: string[] = []
    if (brand.phone) {
      const tel = brand.phone.replace(/[^\d+]/g, '')
      contacts.push(`Call ${link(`tel:${tel}`, brand.phone, COLOURS.text3)}`)
    }
    const wa = brand.whatsapp ? waNumber(brand.whatsapp) : null
    if (brand.whatsapp && wa) {
      contacts.push(`WhatsApp ${link(`https://wa.me/${wa}`, brand.whatsapp, COLOURS.text3)}`)
    }
    if (contacts.length) lines.push(small(contacts.join(' · ')))
    if (brand.email) lines.push(small(link(`mailto:${brand.email}`, brand.email, COLOURS.text3)))
  }
  return `<tr><td class="pad" style="padding:20px 32px 8px">${lines.join('')}</td></tr>`
}

export type Layout = {
  brand: EmailBrand
  // The email's subject, as its <title>.
  subject: string
  // The grey line inbox lists show after the subject.
  preheader: string
  // Already-built blocks (heading, para, card…), in order.
  body: readonly string[]
  button?: Button | null | undefined
  // Blocks after the button.
  after?: readonly string[]
  // Security emails: the short "didn't do this?" line in the footer.
  security?: string | undefined
}

export const buttonColour = (brand: EmailBrand) =>
  brand.kind === 'vento' ? COLOURS.violet : COLOURS.text

export function renderLayout(layout: Layout): string {
  const { brand } = layout
  const main = [
    ...layout.body,
    layout.button ? button(layout.button, buttonColour(brand)) : '',
    ...(layout.after ?? []),
  ].join('')
  // The preheader is padded with zero-width joiners so clients don't pull body text after it.
  const pad = '&#8204;&nbsp;'.repeat(60)
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${esc(layout.subject)}</title><style>${DARK_CSS}</style></head><body class="bg" style="margin:0;padding:0;background:${COLOURS.page};-webkit-text-size-adjust:100%"><div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${esc(layout.preheader)}${pad}</div><table role="presentation" class="bg" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLOURS.page}" style="background:${COLOURS.page}"><tr><td align="center" style="padding:24px 12px 32px"><!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]--><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%">${header(brand)}<tr><td class="pad card" bgcolor="${COLOURS.card}" style="background:${COLOURS.card};border-radius:0 0 16px 16px;padding:28px 32px 16px">${main}</td></tr>${footer(brand, layout.security)}</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`
}

// Takes the logo out of an email's HTML when it can't be attached (no storage, a WebP logo, a file
// too big): the hotel's name stays in the header.
export const withoutLogo = (html: string) => html.replace(/<!--logo-->[\s\S]*?<!--\/logo-->/g, '')

export const hasLogo = (html: string) => html.includes('<!--logo-->')
