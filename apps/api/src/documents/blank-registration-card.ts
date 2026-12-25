// The blank registration card ("Print blank cards", paper-first check-in): the filled card's layout
// (registration-card.ts) with boxes to write in, in the walk-in screen's order so the desk types
// straight down it. One A4 page per copy; black-and-white (printing skill): thin black rules, no
// fills, the logo the only image. Built from BlankRegistrationCardData only, never a query.
import { Document, Image, Page, renderToBuffer, Text, View } from '@react-pdf/renderer'
import {
  type BlankRegistrationCardData,
  ID_TYPE_LABELS,
  ID_TYPES,
  PORT_OF_ENTRY_LABELS,
  PORTS_OF_ENTRY,
  VISA_TYPE_LABELS,
  VISA_TYPES,
  VISIT_PURPOSE_LABELS,
  VISIT_PURPOSES,
} from '@vento/shared'
import { createElement as h, type ReactElement } from 'react'
import { registerFonts, cardStyles as styles } from './registration-card.ts'

// PNG or JPEG bytes (react-pdf can't embed WebP; such a logo is left out and the name stands).
export type CardLogo = { data: Buffer; format: 'png' | 'jpg' }

const BOX = 16
const INK = '#111111'

const box = {
  height: BOX,
  borderWidth: 0.75,
  borderColor: INK,
}

// Labels sit tight above their boxes: one line, no inherited line height.
const fieldLabel = { fontSize: 7, color: '#444444', lineHeight: 1, marginBottom: 2 }
const optionText = { fontSize: 7.5, lineHeight: 1 }

// One field: its label above an empty box to write in, `width` of the row.
function field(label: string, width: string, child?: ReactElement): ReactElement {
  return h(
    View,
    { key: label, style: { width, paddingRight: 6 } },
    h(Text, { style: fieldLabel }, label),
    child ?? h(View, { style: box }),
  )
}

// Character boxes, for an ID number or a date: one letter or digit in each.
function chars(count: number, groups: number[] = []): ReactElement {
  const cells: ReactElement[] = []
  for (let i = 0; i < count; i++) {
    if (groups.includes(i)) {
      cells.push(
        h(Text, { key: `s${i}`, style: { width: 8, textAlign: 'center', lineHeight: 1 } }, '/'),
      )
    }
    cells.push(
      h(View, {
        key: `c${i}`,
        style: { width: 13, height: BOX, borderWidth: 0.75, borderColor: INK, marginRight: -0.75 },
      }),
    )
  }
  return h(View, { style: { flexDirection: 'row', alignItems: 'center' } }, ...cells)
}

const date = () => chars(8, [2, 4])

// Tick boxes, one per option.
function ticks(options: string[]): ReactElement {
  return h(
    View,
    { style: { flexDirection: 'row', flexWrap: 'wrap', minHeight: BOX, alignItems: 'center' } },
    ...options.map((option) =>
      h(
        View,
        {
          key: option,
          style: { flexDirection: 'row', alignItems: 'center', marginRight: 8, marginVertical: 1 },
        },
        h(View, {
          style: { width: 8, height: 8, borderWidth: 0.75, borderColor: INK, marginRight: 3 },
        }),
        h(Text, { style: optionText }, option),
      ),
    ),
  )
}

function row(...fields: ReactElement[]): ReactElement {
  return h(View, { style: { flexDirection: 'row', marginBottom: 4 }, wrap: false }, ...fields)
}

function section(title: string, ...body: ReactElement[]): ReactElement {
  return h(
    View,
    { style: { marginBottom: 6 }, wrap: false },
    h(Text, { style: [styles.label, { lineHeight: 1, paddingBottom: 3, marginBottom: 4 }] }, title),
    ...body,
  )
}

const idTypes = ID_TYPES.map((t) => (t === 'ecowas_id' ? 'ECOWAS ID card' : ID_TYPE_LABELS[t]))
const purposes = VISIT_PURPOSES.map((p) => VISIT_PURPOSE_LABELS[p])
const visas = VISA_TYPES.map((v) => VISA_TYPE_LABELS[v])
const ports = PORTS_OF_ENTRY.map((p) => PORT_OF_ENTRY_LABELS[p])

// The guide line under the header.
export const BLANK_CARD_GUIDE =
  'Please write clearly in capital letters. Show the desk your ID. The desk fills in the stay.'

function page(data: BlankRegistrationCardData, logo: CardLogo | null, n: number): ReactElement {
  return h(
    Page,
    { key: `card-${n}`, size: 'A4', style: styles.page },
    h(
      View,
      { style: [styles.header, { lineHeight: 1.25, paddingBottom: 6, marginBottom: 8 }] },
      h(
        View,
        { style: { maxWidth: '60%', flexDirection: 'row', gap: 10 } },
        logo
          ? h(Image, {
              src: logo,
              style: { maxHeight: 40, maxWidth: 80, objectFit: 'contain' },
            })
          : null,
        h(
          View,
          { style: { flexShrink: 1 } },
          h(Text, { style: styles.hotel }, data.hotel.name),
          h(Text, { style: styles.faint }, data.hotel.company),
          data.hotel.address ? h(Text, { style: styles.faint }, data.hotel.address) : null,
        ),
      ),
      h(
        View,
        { style: { width: 170 } },
        h(Text, { style: styles.title }, 'Guest registration card'),
        h(
          View,
          { style: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 8 } },
          h(Text, { style: [fieldLabel, { width: 40, marginBottom: 0 }] }, 'No.'),
          h(View, { style: { flex: 1, borderBottomWidth: 0.75, borderBottomColor: INK } }),
        ),
        h(
          View,
          { style: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 10 } },
          h(Text, { style: [fieldLabel, { width: 40, marginBottom: 0 }] }, 'Booking'),
          h(View, { style: { flex: 1, borderBottomWidth: 0.75, borderBottomColor: INK } }),
        ),
      ),
    ),
    h(
      Text,
      { style: [styles.faint, { marginBottom: 6, fontSize: 8, lineHeight: 1 }] },
      BLANK_CARD_GUIDE,
    ),
    section(
      '1 · Guest',
      row(field('Phone', '50%'), field('Email (optional)', '50%')),
      row(field('Title', '16%'), field('First name', '42%'), field('Last name', '42%')),
      row(field('Nationality', '32%'), field('ID type', '68%', ticks(idTypes))),
      row(field('ID number', '100%', chars(20))),
      row(field('Home address', '100%')),
      row(field('Town or city', '40%'), field('State or region', '30%'), field('Country', '30%')),
      row(
        field('Date of birth (DD/MM/YYYY)', '34%', date()),
        field('Vehicle plate', '22%'),
        field('Purpose of visit', '44%', ticks(purposes)),
      ),
    ),
    section(
      'Other guests in the room · name and nationality',
      row(field('Guest 2', '50%'), field('Guest 3', '50%')),
    ),
    section(
      '2 · Stay · for the desk',
      row(
        field('Room', '20%'),
        field('Arrival', '20%'),
        field('Departure', '20%'),
        field('Nights', '15%'),
        field('Adults · children', '25%'),
      ),
      row(field('Rate', '100%')),
    ),
    section(
      '3 · Foreign national · guests who are not Nigerian',
      row(
        field('Passport issuing country', '34%'),
        field('Passport expiry (DD/MM/YYYY)', '34%', date()),
        field('Occupation', '32%'),
      ),
      row(field('Visa or permit', '100%', ticks(visas))),
      row(field('Visa or permit number', '50%'), field('Valid until (DD/MM/YYYY)', '50%', date())),
      row(
        field('Date of entry to Nigeria (DD/MM/YYYY)', '34%', date()),
        field('Port of entry', '66%', ticks(ports)),
      ),
      row(field('Arriving from', '50%'), field('Next destination', '50%')),
    ),
    section(
      '4 · Terms',
      h(
        View,
        null,
        ...data.terms.map((term) =>
          h(Text, { key: term, style: [styles.term, { fontSize: 8, lineHeight: 1.3 }] }, term),
        ),
      ),
    ),
    h(
      View,
      { style: [styles.signatures, { marginTop: 6 }], wrap: false },
      h(
        View,
        { style: styles.sign },
        h(View, { style: [styles.signBox, { height: 26 }] }),
        h(Text, { style: fieldLabel }, 'Guest signature · date'),
      ),
      h(
        View,
        { style: styles.sign },
        h(View, { style: [styles.signBox, { height: 26 }] }),
        h(Text, { style: fieldLabel }, 'Checked in by · date'),
      ),
    ),
    h(
      View,
      { style: styles.footer, fixed: true },
      h(Text, null, data.printedLine),
      h(Text, null, `Blank card ${n} of ${data.copies}`),
    ),
  )
}

export function blankRegistrationCard(
  data: BlankRegistrationCardData,
  logo: CardLogo | null = null,
): ReactElement {
  registerFonts()
  return h(
    Document,
    { title: 'Blank registration cards', author: data.hotel.name },
    ...Array.from({ length: data.copies }, (_, i) => page(data, logo, i + 1)),
  )
}

// Every label one card prints, in order: what the tests compare (the boxes have no text).
export function blankRegistrationCardText(data: BlankRegistrationCardData): string[] {
  return [
    data.hotel.name,
    data.hotel.company,
    ...(data.hotel.address ? [data.hotel.address] : []),
    'Guest registration card',
    BLANK_CARD_GUIDE,
    '1 · Guest',
    'Phone',
    'Email (optional)',
    'Title',
    'First name',
    'Last name',
    'Nationality',
    'ID type',
    ...idTypes,
    'ID number',
    'Home address',
    'Town or city',
    'State or region',
    'Country',
    'Date of birth (DD/MM/YYYY)',
    'Vehicle plate',
    'Purpose of visit',
    ...purposes,
    '2 · Stay · for the desk',
    '3 · Foreign national · guests who are not Nigerian',
    ...visas,
    ...ports,
    ...data.terms,
    'Guest signature · date',
    'Checked in by · date',
    data.printedLine,
  ]
}

export async function renderBlankRegistrationCards(
  data: BlankRegistrationCardData,
  logo: CardLogo | null = null,
): Promise<Buffer> {
  return renderToBuffer(blankRegistrationCard(data, logo) as Parameters<typeof renderToBuffer>[0])
}
