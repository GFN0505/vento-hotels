// The A4 purchase order (Stage 5 brick 10, spec "Send"): what a supplier needs to deliver and bill
// it — who orders, where to deliver, what at which price, and who approved it. In the invoice's
// layout language, black and white. `purchaseOrderLayout` decides every word once; the PDF and the
// text the tests compare are both drawn from it.
import { Document, Page, renderToBuffer, StyleSheet, Text, View } from '@react-pdf/renderer'
import { createElement as h, type ReactElement } from 'react'
import { day, figure, naira } from './print-format.ts'
import { FONT, registerFonts } from './registration-card.ts'

export type PurchaseOrderData = {
  number: string
  orderDate: string
  expectedDate: string | null
  hotel: { name: string; address: string | null; entityName: string }
  storeName: string
  supplier: {
    name: string
    contactName: string | null
    phone: string | null
    email: string | null
    address: string | null
  }
  lines: { name: string; quantity: string; unit: string; price: string; value: string }[]
  total: string
  note: string | null
  raisedBy: string
  // Null unless the order was approved (never the raiser in its place).
  approvedBy: string | null
}

type Block = { label: string; lines: string[] }

export type PurchaseOrderLayout = {
  issuer: { name: string; lines: string[] }
  heading: { title: string; number: string; dated: string; expected: string }
  blocks: Block[]
  columns: [string, string, string, string]
  rows: [string, string, string, string][]
  total: { label: string; value: string }
  note: Block | null
  terms: string
  footer: string
}

export function purchaseOrderLayout(data: PurchaseOrderData): PurchaseOrderLayout {
  const { supplier } = data
  return {
    issuer: {
      name: data.hotel.name,
      lines: [data.hotel.entityName, data.hotel.address ?? ''].filter(Boolean),
    },
    heading: {
      title: 'Purchase order',
      number: data.number,
      dated: `Dated ${day(data.orderDate)}`,
      expected: data.expectedDate ? `Deliver by ${day(data.expectedDate)}` : '',
    },
    blocks: [
      {
        label: 'Supplier',
        lines: [
          supplier.name,
          supplier.contactName ? `Attn: ${supplier.contactName}` : '',
          supplier.address ?? '',
          [supplier.phone, supplier.email].filter(Boolean).join(' · '),
        ].filter(Boolean),
      },
      { label: 'Deliver to', lines: [data.hotel.name, data.storeName, data.hotel.address ?? ''] },
    ].map((b) => ({ ...b, lines: b.lines.filter(Boolean) })),
    columns: ['Item', 'Quantity', 'Price ₦', 'Amount ₦'],
    rows: data.lines.map((l) => [
      l.name,
      `${l.quantity} ${l.unit}`,
      figure(l.price),
      figure(l.value),
    ]),
    total: { label: 'Total', value: naira(data.total) },
    note: data.note ? { label: 'Note', lines: [data.note] } : null,
    terms: `Please quote ${data.number} on your delivery note and invoice. We pay for what is received at these prices.`,
    footer: data.approvedBy
      ? `Raised by ${data.raisedBy} · Approved by ${data.approvedBy}`
      : `Raised by ${data.raisedBy}`,
  }
}

const INK = '#111111'
const GREY = '#555555'

const styles = StyleSheet.create({
  page: {
    paddingTop: 36,
    paddingHorizontal: 36,
    paddingBottom: 54,
    fontFamily: FONT,
    fontSize: 9,
    color: INK,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderBottomWidth: 1.5,
    borderBottomColor: INK,
    paddingBottom: 10,
    marginBottom: 12,
  },
  hotel: { fontSize: 14, fontWeight: 600, lineHeight: 1.2, marginBottom: 4 },
  faint: { color: GREY },
  title: { fontSize: 16, fontWeight: 600, textAlign: 'right', lineHeight: 1.2, marginBottom: 4 },
  number: { fontSize: 11, fontWeight: 600, textAlign: 'right', marginBottom: 2 },
  right: { textAlign: 'right' },
  blocks: { flexDirection: 'row', gap: 12, marginBottom: 14 },
  block: { flex: 1 },
  label: {
    fontSize: 7.5,
    fontWeight: 600,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    color: '#333333',
    borderBottomWidth: 0.5,
    borderBottomColor: '#999999',
    paddingBottom: 2,
    marginBottom: 4,
  },
  strong: { fontWeight: 600 },
  headRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: INK,
    paddingBottom: 3,
    marginBottom: 2,
    fontSize: 7.5,
    fontWeight: 600,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  row: {
    flexDirection: 'row',
    borderBottomWidth: 0.5,
    borderBottomColor: '#cccccc',
    paddingVertical: 2.5,
  },
  item: { flex: 1, paddingRight: 8 },
  cell: { width: 84, textAlign: 'right', fontVariant: ['tabular-nums'] },
  total: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignSelf: 'flex-end',
    width: 220,
    borderTopWidth: 1.5,
    borderTopColor: INK,
    marginTop: 6,
    paddingTop: 4,
    fontSize: 11,
    fontWeight: 600,
  },
  note: { marginTop: 14 },
  terms: { marginTop: 14, color: GREY },
  footer: { position: 'absolute', bottom: 24, left: 36, right: 36, fontSize: 7.5, color: GREY },
})

function block(item: Block, key: string): ReactElement {
  return h(
    View,
    { key, style: styles.block },
    h(Text, { style: styles.label }, item.label),
    ...item.lines.map((line, i) =>
      h(Text, { key: `${i}`, style: i === 0 ? styles.strong : {} }, line),
    ),
  )
}

function row(
  cells: readonly string[],
  key: string,
  style: typeof styles.row | typeof styles.headRow,
): ReactElement {
  return h(
    View,
    { key, style, wrap: false },
    h(Text, { style: styles.item }, cells[0]),
    ...cells.slice(1).map((c, i) => h(Text, { key: `${i}`, style: styles.cell }, c)),
  )
}

export function purchaseOrderDocument(data: PurchaseOrderData): ReactElement {
  registerFonts()
  const l = purchaseOrderLayout(data)
  return h(
    Document,
    { title: `Purchase order ${data.number}`, author: data.hotel.entityName },
    h(
      Page,
      { size: 'A4', style: styles.page },
      h(
        View,
        { style: styles.header },
        h(
          View,
          { style: { maxWidth: '60%' } },
          h(Text, { style: styles.hotel }, l.issuer.name),
          ...l.issuer.lines.map((text, i) => h(Text, { key: `${i}`, style: styles.faint }, text)),
        ),
        h(
          View,
          null,
          h(Text, { style: styles.title }, l.heading.title),
          h(Text, { style: styles.number }, l.heading.number),
          h(Text, { style: styles.right }, l.heading.dated),
          l.heading.expected ? h(Text, { style: styles.right }, l.heading.expected) : null,
        ),
      ),
      h(View, { style: styles.blocks }, ...l.blocks.map((b, i) => block(b, `${i}`))),
      row(l.columns, 'head', styles.headRow),
      ...l.rows.map((r, i) => row(r, `r${i}`, styles.row)),
      h(
        View,
        { style: styles.total, wrap: false },
        h(Text, null, l.total.label),
        h(Text, null, l.total.value),
      ),
      l.note ? h(View, { style: styles.note }, block(l.note, 'note')) : null,
      h(Text, { style: styles.terms }, l.terms),
      h(View, { style: styles.footer, fixed: true }, h(Text, null, l.footer)),
    ),
  )
}

// Every text the order prints, in order (what the tests compare).
export function purchaseOrderText(data: PurchaseOrderData): string[] {
  const l = purchaseOrderLayout(data)
  return [
    l.issuer.name,
    ...l.issuer.lines,
    l.heading.title,
    l.heading.number,
    l.heading.dated,
    ...(l.heading.expected ? [l.heading.expected] : []),
    ...l.blocks.flatMap((b) => [b.label, ...b.lines]),
    l.columns.join(' | '),
    ...l.rows.map((r) => r.join(' | ')),
    `${l.total.label} ${l.total.value}`,
    ...(l.note ? [l.note.label, ...l.note.lines] : []),
    l.terms,
    l.footer,
  ]
}

export async function renderPurchaseOrder(data: PurchaseOrderData) {
  return renderToBuffer(purchaseOrderDocument(data) as Parameters<typeof renderToBuffer>[0])
}
