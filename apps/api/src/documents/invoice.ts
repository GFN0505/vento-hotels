// The A4 invoice (#21, spec "Invoices") with @react-pdf/renderer: black-and-white, tabular figures,
// Inter with the ₦ glyph from its latin-ext file. Built only from the invoice's frozen snapshot
// (InvoiceData) plus what each print adds (its copy number and the VOID stamp), never a query, so a
// reprint is the same document and the builder is tested from fixtures. `invoiceLayout` decides
// every word once; the PDF and the text the snapshot tests compare are both drawn from it.
import { Document, Page, renderToBuffer, StyleSheet, Text, View } from '@react-pdf/renderer'
import { dec, type InvoiceData, toAmount } from '@vento/shared'
import { createElement as h, type ReactElement } from 'react'
import {
  cacNumber,
  dateTime,
  day,
  figure,
  inSentence,
  listOf,
  naira,
  nights,
  stayRange,
} from './print-format.ts'
import { FONT, registerFonts } from './registration-card.ts'

// `emailed`: the copy attached to a reminder (Stage 5 brick 4), marked COPY; it is not a print, so
// it takes no copy number and raises no exception.
export type InvoicePrint = { copy: number; void: boolean; emailed?: boolean }

type Block = { label: string; lines: string[] }
type Row = { date: string; description: string; qty: string; amount: string }
type Sum = { label: string; value: string; strong?: boolean }

export type InvoiceLayout = {
  stamps: { reprint: string | null; void: boolean }
  issuer: { name: string; lines: string[] }
  heading: { title: string; number: string; issued: string; due: string }
  blocks: Block[]
  columns: [string, string, string, string]
  rows: Row[]
  payments: Row[]
  sums: Sum[]
  taxNotes: string[]
  words: { label: string; text: string }
  payBy: Block | null
  notes: string[]
  footer: string
}

function taxNotes(data: InvoiceData): string[] {
  if (data.taxes.length === 0) return []
  const parts = data.taxes.map((tax) => `${tax.name} ${tax.ratePercent}% ${naira(tax.amount)}`)
  const names = listOf(data.taxes.map((tax) => inSentence(tax.name)))
  if (data.pricesIncludeTaxes) {
    return [`Includes ${inSentence(parts.join(' · '))}`, `Prices include ${names}.`]
  }
  return [`Taxes added ${inSentence(parts.join(' · '))}`, `Prices exclude ${names}, added above.`]
}

const qtyOf = (qty: number | null) => (qty === null ? '' : String(qty))

export function invoiceLayout(data: InvoiceData, print: InvoicePrint): InvoiceLayout {
  const { issuer, billTo, stay } = data
  const reprint = print.emailed ? 'COPY' : print.copy > 1 ? `REPRINT · copy ${print.copy}` : null
  const paid = dec(data.paid)
  const sums: Sum[] = [{ label: 'Total', value: naira(data.total) }]
  if (!paid.isZero()) sums.push({ label: 'Paid on the folio', value: naira(toAmount(paid.neg())) })
  sums.push({ label: 'Total due', value: naira(data.totalDue), strong: true })
  return {
    stamps: { reprint, void: print.void },
    issuer: {
      name: issuer.hotelName,
      lines: [
        [issuer.entityName, issuer.rcNumber ? cacNumber(issuer.rcNumber) : null]
          .filter(Boolean)
          .join(' · '),
        [issuer.tin ? `TIN ${issuer.tin}` : null, issuer.vatRegistered ? 'VAT registered' : null]
          .filter(Boolean)
          .join(' · '),
        issuer.hotelAddress ?? '',
      ].filter(Boolean),
    },
    heading: {
      title: 'Invoice',
      number: data.number,
      issued: `Issued ${day(data.issueDate)}`,
      due: `Due ${day(data.dueDate)} · ${data.termsDays} days`,
    },
    blocks: [
      {
        label: 'Bill to',
        lines: [
          billTo.name,
          billTo.contactName ? `Attn: ${billTo.contactName}` : '',
          billTo.billingAddress ?? '',
          billTo.tin ? `TIN ${billTo.tin}` : '',
          billTo.rcNumber ? cacNumber(billTo.rcNumber) : '',
        ].filter(Boolean),
      },
      {
        label: 'Guest',
        lines: [
          stay.guestName,
          stay.roomNumber ? `Room ${stay.roomNumber} · ${stay.roomTypeName}` : stay.roomTypeName,
          `${stayRange(stay.arrival, stay.departure)} · ${nights(stay.nights)}`,
          `Booking ${stay.bookingNumber}`,
        ],
      },
      {
        label: 'Reference',
        lines: [
          data.lpoNumber ? `LPO ${data.lpoNumber}` : '',
          stay.folioLabel,
          `Folio ${stay.folioNumber}`,
          `Account ${billTo.accountNumber}`,
        ].filter(Boolean),
      },
    ],
    columns: ['Date', 'Description', 'Qty', 'Amount ₦'],
    rows: data.lines.map((line) => ({
      date: day(line.date),
      description: line.description,
      qty: qtyOf(line.qty),
      amount: figure(line.amount),
    })),
    payments: data.payments.map((payment) => ({
      date: day(payment.date),
      description: payment.description,
      qty: '',
      amount: figure(toAmount(dec(payment.amount).neg())),
    })),
    sums,
    taxNotes: taxNotes(data),
    words: { label: 'Amount in words', text: data.amountInWords },
    payBy: data.payTo
      ? {
          label: 'Pay by transfer',
          lines: [data.payTo.bank, `Account ${data.payTo.accountNumber}`, data.payTo.accountName],
        }
      : null,
    notes: [
      `Use reference ${data.number}`,
      'If you deduct withholding tax, send us the WHT credit note.',
    ],
    footer: [
      `Issued by ${data.issuedBy}`,
      dateTime(data.issuedAt, data.timeZone),
      !print.emailed && print.copy > 1 ? `Copy ${print.copy}` : null,
    ]
      .filter(Boolean)
      .join(' · '),
  }
}

// --- PDF ------------------------------------------------------------------------------------------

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
    // No lineHeight here: with one on the page, react-pdf 4.9 draws no page-number (render) text.
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderBottomWidth: 1.5,
    borderBottomColor: INK,
    paddingBottom: 10,
    marginBottom: 12,
  },
  // Large text sets its own line height, or the next line overlaps it.
  hotel: { fontSize: 14, fontWeight: 600, lineHeight: 1.2, marginBottom: 4 },
  faint: { color: GREY },
  title: { fontSize: 16, fontWeight: 600, textAlign: 'right', lineHeight: 1.2, marginBottom: 4 },
  number: {
    fontSize: 11,
    fontWeight: 600,
    textAlign: 'right',
    lineHeight: 1.2,
    marginBottom: 2,
    fontVariant: ['tabular-nums'],
  },
  right: { textAlign: 'right' },
  reprint: {
    alignSelf: 'flex-end',
    fontSize: 9,
    fontWeight: 600,
    borderWidth: 1,
    borderColor: INK,
    paddingHorizontal: 4,
    marginBottom: 4,
  },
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
  strongLine: { fontWeight: 600 },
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
  date: { width: 70 },
  description: { flex: 1, paddingRight: 8 },
  qty: { width: 30, textAlign: 'right' },
  amount: { width: 84, textAlign: 'right', fontVariant: ['tabular-nums'] },
  subhead: { marginTop: 8, marginBottom: 2, fontWeight: 600 },
  bottom: { flexDirection: 'row', gap: 18, marginTop: 12 },
  left: { flex: 1 },
  sums: { width: 220 },
  sum: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2 },
  sumValue: { fontVariant: ['tabular-nums'] },
  due: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopWidth: 1.5,
    borderTopColor: INK,
    marginTop: 3,
    paddingTop: 4,
    fontSize: 11,
    fontWeight: 600,
  },
  note: { marginTop: 3, color: '#333333' },
  section: { marginTop: 12 },
  void: {
    position: 'absolute',
    top: 300,
    left: 0,
    right: 0,
    textAlign: 'center',
    fontSize: 120,
    fontWeight: 600,
    color: '#bbbbbb',
    transform: 'rotate(-30deg)',
  },
  footer: {
    position: 'absolute',
    bottom: 24,
    left: 36,
    right: 36,
    flexDirection: 'row',
    justifyContent: 'space-between',
    fontSize: 7.5,
    color: GREY,
  },
})

type Style = (typeof styles)[keyof typeof styles]

function block(item: Block, key: string): ReactElement {
  return h(
    View,
    { key, style: styles.block },
    h(Text, { style: styles.label }, item.label),
    ...item.lines.map((line, i) =>
      h(Text, { key: `${i}`, style: i === 0 ? styles.strongLine : {} }, line),
    ),
  )
}

function row(item: Row, key: string, style: Style = styles.row): ReactElement {
  return h(
    View,
    { key, style, wrap: false },
    h(Text, { style: styles.date }, item.date),
    h(Text, { style: styles.description }, item.description),
    h(Text, { style: styles.qty }, item.qty),
    h(Text, { style: styles.amount }, item.amount),
  )
}

const pageNumbers = (lead: string) =>
  h(Text, {
    render: ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) =>
      `${lead} · Page ${pageNumber} of ${totalPages}`,
  })

export function invoiceDocument(data: InvoiceData, print: InvoicePrint): ReactElement {
  registerFonts()
  const l = invoiceLayout(data, print)
  const [date, description, qty, amount] = l.columns
  return h(
    Document,
    { title: `Invoice ${data.number}`, author: data.issuer.entityName },
    h(
      Page,
      { size: 'A4', style: styles.page },
      l.stamps.void ? h(Text, { style: styles.void, fixed: true }, 'VOID') : null,
      h(
        View,
        { style: styles.header },
        h(
          View,
          { style: { maxWidth: '60%' } },
          h(Text, { style: styles.hotel }, l.issuer.name),
          ...l.issuer.lines.map((line, i) => h(Text, { key: `${i}`, style: styles.faint }, line)),
        ),
        h(
          View,
          null,
          l.stamps.reprint ? h(Text, { style: styles.reprint }, l.stamps.reprint) : null,
          h(Text, { style: styles.title }, l.heading.title),
          h(Text, { style: styles.number }, l.heading.number),
          h(Text, { style: styles.right }, l.heading.issued),
          h(Text, { style: styles.right }, l.heading.due),
        ),
      ),
      h(View, { style: styles.blocks }, ...l.blocks.map((b, i) => block(b, `${i}`))),
      row({ date, description, qty, amount }, 'head', styles.headRow),
      ...l.rows.map((r, i) => row(r, `r${i}`)),
      l.payments.length ? h(Text, { style: styles.subhead }, 'Payments on the folio') : null,
      ...l.payments.map((r, i) => row(r, `p${i}`)),
      h(
        View,
        { style: styles.bottom, wrap: false },
        h(
          View,
          { style: styles.left },
          h(Text, { style: styles.label }, l.words.label),
          h(Text, null, l.words.text),
          ...l.taxNotes.map((note, i) => h(Text, { key: `${i}`, style: styles.note }, note)),
        ),
        h(
          View,
          { style: styles.sums },
          ...l.sums.map((sum) =>
            h(
              View,
              { key: sum.label, style: sum.strong ? styles.due : styles.sum },
              h(Text, null, sum.label),
              h(Text, { style: styles.sumValue }, sum.value),
            ),
          ),
        ),
      ),
      h(
        View,
        { style: styles.bottom, wrap: false },
        l.payBy ? h(View, { style: styles.left }, block(l.payBy, 'pay')) : null,
        h(
          View,
          { style: styles.left },
          h(Text, { style: styles.label }, 'Payment'),
          ...l.notes.map((note, i) => h(Text, { key: `${i}`, style: styles.note }, note)),
        ),
      ),
      h(View, { style: styles.footer, fixed: true }, pageNumbers(l.footer)),
    ),
  )
}

// Every text the invoice prints, in order: what the snapshot tests compare (the PDF bytes change
// with metadata). Page numbers are drawn at render time, shown here as "Page 1 of 1".
export function invoiceText(data: InvoiceData, print: InvoicePrint): string[] {
  const l = invoiceLayout(data, print)
  const cells = (r: Row) => [r.date, r.description, r.qty, r.amount].filter(Boolean).join(' | ')
  return [
    ...(l.stamps.void ? ['VOID'] : []),
    l.issuer.name,
    ...l.issuer.lines,
    ...(l.stamps.reprint ? [l.stamps.reprint] : []),
    l.heading.title,
    l.heading.number,
    l.heading.issued,
    l.heading.due,
    ...l.blocks.flatMap((b) => [b.label, ...b.lines]),
    l.columns.join(' | '),
    ...l.rows.map(cells),
    ...(l.payments.length ? ['Payments on the folio', ...l.payments.map(cells)] : []),
    l.words.label,
    l.words.text,
    ...l.taxNotes,
    ...l.sums.map((sum) => `${sum.label} ${sum.value}`),
    ...(l.payBy ? [l.payBy.label, ...l.payBy.lines] : []),
    'Payment',
    ...l.notes,
    `${l.footer} · Page 1 of 1`,
  ]
}

export async function renderInvoice(data: InvoiceData, print: InvoicePrint): Promise<Buffer> {
  return renderToBuffer(invoiceDocument(data, print) as Parameters<typeof renderToBuffer>[0])
}
