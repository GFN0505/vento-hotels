// The A4 credit note (Stage 5 brick 3, spec "Credit notes"): the invoice's layout language, built
// only from the frozen snapshot (CreditNoteData) plus the print's copy number, so a reprint is the
// same document. `creditNoteLayout` decides every word once; the PDF and the text the tests compare
// are both drawn from it.
import { Document, Page, renderToBuffer, StyleSheet, Text, View } from '@react-pdf/renderer'
import type { CreditNoteData } from '@vento/shared'
import { createElement as h, type ReactElement } from 'react'
import { cacNumber, dateTime, day, figure, naira } from './print-format.ts'
import { FONT, registerFonts } from './registration-card.ts'

export type CreditNotePrint = { copy: number }

type Block = { label: string; lines: string[] }

export type CreditNoteLayout = {
  reprint: string | null
  issuer: { name: string; lines: string[] }
  heading: { title: string; number: string; issued: string; against: string }
  blocks: Block[]
  columns: [string, string]
  rows: { description: string; amount: string }[]
  total: { label: string; value: string }
  words: { label: string; text: string }
  reason: { label: string; text: string }
  footer: string
}

export function creditNoteLayout(data: CreditNoteData, print: CreditNotePrint): CreditNoteLayout {
  const { issuer, billTo } = data
  return {
    reprint: print.copy > 1 ? `REPRINT · copy ${print.copy}` : null,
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
      title: 'Credit note',
      number: data.number,
      issued: `Issued ${day(data.issueDate)}`,
      against: `Against invoice ${data.invoice.number} of ${day(data.invoice.issueDate)}`,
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
      { label: 'Guest', lines: [data.guestName, data.stayLabel] },
      {
        label: 'Reference',
        lines: [
          `Invoice ${data.invoice.number}`,
          `Invoice total ${naira(data.invoice.amount)}`,
          `Account ${billTo.accountNumber}`,
        ],
      },
    ],
    columns: ['Description', 'Amount ₦'],
    rows: data.lines.map((line) => ({
      description: line.description,
      amount: figure(line.amount),
    })),
    total: { label: 'Total credited', value: naira(data.total) },
    words: { label: 'Amount in words', text: data.amountInWords },
    reason: { label: 'Reason', text: data.reason },
    footer: [
      `Drafted by ${data.draftedBy}`,
      `Approved by ${data.approvedBy}`,
      dateTime(data.approvedAt, data.timeZone),
      print.copy > 1 ? `Copy ${print.copy}` : null,
    ]
      .filter(Boolean)
      .join(' · '),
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
  description: { flex: 1, paddingRight: 8 },
  amount: { width: 96, textAlign: 'right', fontVariant: ['tabular-nums'] },
  bottom: { flexDirection: 'row', gap: 18, marginTop: 12 },
  left: { flex: 1 },
  sums: { width: 220 },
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
  footer: {
    position: 'absolute',
    bottom: 24,
    left: 36,
    right: 36,
    fontSize: 7.5,
    color: GREY,
  },
})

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

export function creditNoteDocument(data: CreditNoteData, print: CreditNotePrint): ReactElement {
  registerFonts()
  const l = creditNoteLayout(data, print)
  const line = (
    description: string,
    amount: string,
    key: string,
    style: typeof styles.row | typeof styles.headRow = styles.row,
  ) =>
    h(
      View,
      { key, style, wrap: false },
      h(Text, { style: styles.description }, description),
      h(Text, { style: styles.amount }, amount),
    )
  return h(
    Document,
    { title: `Credit note ${data.number}`, author: data.issuer.entityName },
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
          l.reprint ? h(Text, { style: styles.reprint }, l.reprint) : null,
          h(Text, { style: styles.title }, l.heading.title),
          h(Text, { style: styles.number }, l.heading.number),
          h(Text, { style: styles.right }, l.heading.issued),
          h(Text, { style: styles.right }, l.heading.against),
        ),
      ),
      h(View, { style: styles.blocks }, ...l.blocks.map((b, i) => block(b, `${i}`))),
      line(l.columns[0], l.columns[1], 'head', styles.headRow),
      ...l.rows.map((r, i) => line(r.description, r.amount, `r${i}`)),
      h(
        View,
        { style: styles.bottom, wrap: false },
        h(
          View,
          { style: styles.left },
          block({ label: l.reason.label, lines: [l.reason.text] }, 'reason'),
          h(Text, { style: [styles.label, { marginTop: 8 }] }, l.words.label),
          h(Text, null, l.words.text),
        ),
        h(
          View,
          { style: styles.sums },
          h(
            View,
            { style: styles.due },
            h(Text, null, l.total.label),
            h(Text, null, l.total.value),
          ),
        ),
      ),
      h(View, { style: styles.footer, fixed: true }, h(Text, null, l.footer)),
    ),
  )
}

// Every text the credit note prints, in order (what the tests compare).
export function creditNoteText(data: CreditNoteData, print: CreditNotePrint): string[] {
  const l = creditNoteLayout(data, print)
  return [
    l.issuer.name,
    ...l.issuer.lines,
    ...(l.reprint ? [l.reprint] : []),
    l.heading.title,
    l.heading.number,
    l.heading.issued,
    l.heading.against,
    ...l.blocks.flatMap((b) => [b.label, ...b.lines]),
    l.columns.join(' | '),
    ...l.rows.map((r) => `${r.description} | ${r.amount}`),
    l.reason.label,
    l.reason.text,
    l.words.label,
    l.words.text,
    `${l.total.label} ${l.total.value}`,
    l.footer,
  ]
}

export async function renderCreditNote(data: CreditNoteData, print: CreditNotePrint) {
  return renderToBuffer(creditNoteDocument(data, print) as Parameters<typeof renderToBuffer>[0])
}
