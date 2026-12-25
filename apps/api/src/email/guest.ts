// Guest messages as branded email (decision 0049): the hotel's own template stays the words, in
// the text and the HTML alike. The HTML lifts the facts into a stay card (confirmation and
// pre-arrival) and the link into one button; a template line made only of card facts isn't
// repeated beside the card. The card shows only the facts the template itself uses, so the text
// and the HTML always say the same things.
import {
  type GuestMessageKind,
  type Placeholder,
  type PlaceholderValues,
  renderTemplate,
} from '@vento/shared'
import { type HotelBrand, type RenderedEmail, rendered } from './brand.ts'
import { card, linkLine, note, para, type Row, renderLayout } from './html.ts'

const PLACEHOLDER = /\{([a-z_]+)\}/g

// The facts the stay card shows, in its order.
const CARD: readonly { key: Placeholder; label: string; strong?: boolean }[] = [
  { key: 'room_type', label: 'Room' },
  { key: 'arrival_date', label: 'Check-in' },
  { key: 'departure_date', label: 'Check-out' },
  { key: 'nights', label: 'Nights' },
  { key: 'total', label: 'Total incl. taxes', strong: true },
  { key: 'amount_paid', label: 'Paid' },
  { key: 'balance', label: 'Balance', strong: true },
  { key: 'reservation_number', label: 'Confirmation' },
  { key: 'check_in_time', label: 'Check-in from' },
]
const CARD_KEYS = new Set<string>(CARD.map((c) => c.key))
const WITH_CARD: ReadonlySet<GuestMessageKind> = new Set(['confirmation', 'pre_arrival'])

const LINKS: Partial<Record<Placeholder, string>> = {
  manage_link: 'Manage your booking',
  review_link: 'Leave a review',
}

const placeholdersIn = (line: string) => [...line.matchAll(PLACEHOLDER)].map((m) => m[1] ?? '')

export const mapsLink = (hotelName: string, address: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${hotelName}, ${address}`)}`

// "Total {total} incl. taxes", "Check-in is from {check_in_time}.": a label and its facts, a few
// words at most. "We look forward to welcoming you on {arrival_date}." is a sentence and stays.
const isFactLine = (line: string) =>
  (line.replace(PLACEHOLDER, ' ').match(/[a-z][a-z.'-]*/gi) ?? []).length <= 4

type Parts = { paragraphs: string[]; button: { label: string; url: string } | null }

// The template's lines, rendered, minus what the card and the button show.
function bodyParts(kind: GuestMessageKind, template: string, values: PlaceholderValues): Parts {
  const withCard = WITH_CARD.has(kind)
  const kept: string[] = []
  let button: Parts['button'] = null
  for (const line of template.split('\n')) {
    const names = placeholdersIn(line)
    const linkName = names.find((n) => n in LINKS) as Placeholder | undefined
    if (linkName) {
      const url = values[linkName]
      if (!url) continue
      // "Manage your booking: {manage_link}" becomes the button itself; a sentence with a link
      // in it keeps the sentence, and the button carries the link.
      const without = line
        .replace(`{${linkName}}`, '')
        .replace(/[\s:–-]+$/, '')
        .trim()
      const rest = renderTemplate(without, values)
      const short = rest.length > 0 && rest.length <= 40 && placeholdersIn(without).length === 0
      button ??= { label: short ? rest : (LINKS[linkName] ?? 'Open'), url }
      // "We'd love to hear how we did: {review_link}" ends as a sentence once the link moves out.
      if (!short && rest) kept.push(/[.!?]$/.test(rest) ? rest : `${rest}.`)
      continue
    }
    if (withCard && names.length > 0 && names.every((n) => CARD_KEYS.has(n)) && isFactLine(line)) {
      continue
    }
    // The address gets its own line with a map link under the card.
    if (withCard && names.length === 1 && names[0] === 'hotel_address') continue
    kept.push(line === '' ? '' : renderTemplate(line, values))
  }
  const paragraphs = kept
    .join('\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
  return { paragraphs, button }
}

function stayCard(template: string, values: PlaceholderValues): string | null {
  const used = new Set(placeholdersIn(template))
  const rows: Row[] = CARD.filter((c) => used.has(c.key) && values[c.key]).map((c) => ({
    label: c.label,
    value: values[c.key] ?? '',
    ...(c.strong ? { strong: true } : {}),
  }))
  return rows.length ? card({ title: 'Your stay', rows }) : null
}

export function guestEmail(input: {
  kind: GuestMessageKind
  subject: string
  // The hotel's template, before its placeholders are filled.
  template: string
  values: PlaceholderValues
  brand: HotelBrand
  // Review requests: the NDPA way out, never editable.
  optOut?: { line: string; url: string } | undefined
}): RenderedEmail {
  const { kind, template, values, brand } = input
  let text = renderTemplate(template, values)
  if (input.optOut) text += `\n\n--\n${input.optOut.line} ${input.optOut.url}`
  const { paragraphs, button } = bodyParts(kind, template, values)
  const blocks: string[] = []
  const [greeting, ...rest] = paragraphs
  if (greeting) blocks.push(para(greeting))
  const stay = WITH_CARD.has(kind) ? stayCard(template, values) : null
  // The card sits after the opening lines ("Your booking … is confirmed.").
  const opening = rest.length > 1 ? rest.slice(0, 1) : []
  for (const p of opening) blocks.push(para(p))
  if (stay) blocks.push(stay)
  const address = values.hotel_address
  if (WITH_CARD.has(kind) && address && template.includes('{hotel_address}')) {
    blocks.push(
      note(
        `${para(address, { size: 14 })}${linkLine(mapsLink(values.hotel_name ?? brand.name, address), 'Get directions')}`,
      ),
    )
  }
  const closing = rest.slice(opening.length)
  const after = closing.map((p) => para(p))
  if (input.optOut) {
    after.push(para(`${input.optOut.line} ${input.optOut.url}`, { muted: true, size: 12 }))
  }
  const html = renderLayout({
    brand,
    subject: input.subject,
    preheader: rest[0] ?? greeting ?? input.subject,
    body: blocks,
    button,
    after,
  })
  return rendered(brand, { subject: input.subject, text, html })
}
