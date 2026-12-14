// The A4 statement of account (#21, spec "Statement") with @react-pdf/renderer, from a
// StatementData only (statement-data.ts loads it): the company that is owed as issuer, the account,
// the period's lines with a running balance, ageing as of To and where to pay. Black-and-white,
// tabular figures, Inter with ₦. `statementLayout` decides every word once; the PDF and the text the
// snapshot tests compare are both drawn from it.
import { Document, Page, renderToBuffer, StyleSheet, Text, View } from '@react-pdf/renderer'
import { AGEING_LABELS, dec, type StatementData } from '@vento/shared'
import { createElement as h, type ReactElement } from 'react'
import { cacNumber, day, figure, listOf, naira, period } from './print-format.ts'
import { FONT, registerFonts } from './registration-card.ts'

export { statementData } from './statement-data.ts'

type Cells = [string, string, string, string, string, string]
type Pair = { label: string; value: string }

export type StatementLayout = {
  issuer: { name: string; line: string }
  heading: { title: string; period: string; issued: string }
  account: { label: string; lines: string[] }
  figures: Pair[]
  columns: Cells
  rows: { cells: Cells; strong: boolean }[]
  ageing: { label: string; cells: Pair[] }
  pastTerms: string
  payBy: { label: string; blocks: string[][]; reference: string }
  footer: string
}

const owed = (amount: string): Pair =>
  dec(amount).isNegative()
    ? { label: 'Credit', value: naira(dec(amount).abs().toFixed(2)) }
    : { label: 'Balance due', value: naira(amount) }

export function statementLayout(data: StatementData): StatementLayout {
  const { issuer, account, ageing } = data
  const terms = `${account.termsDays} days from invoice`
  const ageingCells: Pair[] = [
    { label: AGEING_LABELS[0], value: naira(ageing.d0_30) },
    { label: AGEING_LABELS[1], value: naira(ageing.d31_60) },
    { label: AGEING_LABELS[2], value: naira(ageing.d61_90) },
    { label: AGEING_LABELS[3], value: naira(ageing.d90) },
  ]
  if (!dec(ageing.credit).isZero()) {
    ageingCells.push({ label: 'Unallocated', value: naira(dec(ageing.credit).neg().toFixed(2)) })
  }
  ageingCells.push({ label: 'Total', value: naira(ageing.total) })
  return {
    issuer: {
      name: issuer.entityName,
      line: [
        issuer.rcNumber ? cacNumber(issuer.rcNumber) : null,
        issuer.tin ? `TIN ${issuer.tin}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
    },
    heading: {
      title: 'Statement of account',
      period: period(data.from, data.to),
      issued: `Issued ${day(data.issuedOn)}`,
    },
    account: {
      label: 'Account',
      lines: [
        `${account.name} · ${account.number}`,
        account.contactName ? `Attn: ${account.contactName}` : '',
        account.billingAddress ?? '',
      ].filter(Boolean),
    },
    figures: [
      { label: 'Credit limit', value: naira(account.creditLimit) },
      { label: 'Terms', value: terms },
      owed(data.closingBalance),
    ],
    columns: ['Date', 'Reference', 'Detail', 'Charges ₦', 'Payments ₦', 'Balance ₦'],
    rows: [
      {
        cells: [day(data.from), '', 'Opening balance', '', '', figure(data.openingBalance)],
        strong: true,
      },
      ...data.lines.map((line) => ({
        cells: [
          day(line.date),
          line.reference,
          line.detail,
          line.charges ? figure(line.charges) : '',
          line.payments ? figure(line.payments) : '',
          figure(line.balance),
        ] as Cells,
        strong: false,
      })),
      {
        cells: [day(data.to), '', 'Closing balance', '', '', figure(data.closingBalance)],
        strong: true,
      },
    ],
    ageing: { label: 'Ageing', cells: ageingCells },
    // Since Stage 5 brick 3 each payment line names the invoices it paid; nothing is implied.
    pastTerms: dec(ageing.pastTerms).greaterThan(0)
      ? `${naira(ageing.pastTerms)} is past the ${account.termsDays}-day terms.`
      : '',
    payBy: {
      label: 'Pay by transfer',
      blocks: data.payTo.map((pay) => [
        pay.accountName,
        pay.bank,
        `Account ${pay.accountNumber}`,
        `For ${listOf(pay.hotels)}`,
      ]),
      reference: `Reference ${account.number}`,
    },
    footer: data.generatedLine,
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
    fontSize: 8.5,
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
  issuer: { fontSize: 14, fontWeight: 600, lineHeight: 1.2, marginBottom: 4 },
  faint: { color: GREY },
  title: { fontSize: 14, fontWeight: 600, textAlign: 'right', lineHeight: 1.2, marginBottom: 4 },
  right: { textAlign: 'right' },
  top: { flexDirection: 'row', gap: 18, marginBottom: 14 },
  account: { flex: 1.2 },
  figures: { flex: 1 },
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
  pair: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 1.5 },
  num: { fontVariant: ['tabular-nums'] },
  headRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: INK,
    paddingBottom: 3,
    fontSize: 7,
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
  c0: { width: 62 },
  c1: { width: 82, paddingRight: 4 },
  c2: { flex: 1, paddingRight: 6 },
  money: { width: 74, textAlign: 'right', fontVariant: ['tabular-nums'] },
  ageing: { flexDirection: 'row', marginTop: 2 },
  bucket: { flex: 1, paddingRight: 6 },
  key: { fontSize: 7.5, color: GREY },
  section: { marginTop: 14 },
  blocks: { flexDirection: 'row', gap: 18 },
  footer: {
    position: 'absolute',
    bottom: 24,
    left: 36,
    right: 36,
    fontSize: 7.5,
    color: GREY,
  },
})

const COLUMN = [styles.c0, styles.c1, styles.c2, styles.money, styles.money, styles.money]

function tableRow(cells: Cells, key: string, head = false, strong = false): ReactElement {
  return h(
    View,
    { key, style: head ? styles.headRow : styles.row, wrap: false },
    ...cells.map((cell, i) =>
      h(
        Text,
        { key: `${i}`, style: strong ? [COLUMN[i] ?? {}, styles.strong] : (COLUMN[i] ?? {}) },
        cell,
      ),
    ),
  )
}

const pair = (item: Pair, strong = false) =>
  h(
    View,
    { key: item.label, style: styles.pair },
    h(Text, { style: strong ? styles.strong : styles.faint }, item.label),
    h(Text, { style: strong ? [styles.num, styles.strong] : styles.num }, item.value),
  )

export function statementDocument(data: StatementData): ReactElement {
  registerFonts()
  const l = statementLayout(data)
  return h(
    Document,
    { title: `Statement ${data.account.number}`, author: data.issuer.entityName },
    h(
      Page,
      { size: 'A4', style: styles.page },
      h(
        View,
        { style: styles.header },
        h(
          View,
          { style: { maxWidth: '60%' } },
          h(Text, { style: styles.issuer }, l.issuer.name),
          l.issuer.line ? h(Text, { style: styles.faint }, l.issuer.line) : null,
        ),
        h(
          View,
          null,
          h(Text, { style: styles.title }, l.heading.title),
          h(Text, { style: styles.right }, l.heading.period),
          h(Text, { style: [styles.right, styles.faint] }, l.heading.issued),
        ),
      ),
      h(
        View,
        { style: styles.top },
        h(
          View,
          { style: styles.account },
          h(Text, { style: styles.label }, l.account.label),
          ...l.account.lines.map((line, i) =>
            h(Text, { key: `${i}`, style: i === 0 ? styles.strong : {} }, line),
          ),
        ),
        h(
          View,
          { style: styles.figures },
          ...l.figures.map((f, i) => pair(f, i === l.figures.length - 1)),
        ),
      ),
      tableRow(l.columns, 'head', true),
      ...l.rows.map((r, i) => tableRow(r.cells, `r${i}`, false, r.strong)),
      h(
        View,
        { style: styles.section, wrap: false },
        h(Text, { style: styles.label }, l.ageing.label),
        h(
          View,
          { style: styles.ageing },
          ...l.ageing.cells.map((cell) =>
            h(
              View,
              { key: cell.label, style: styles.bucket },
              h(Text, { style: styles.key }, cell.label),
              h(Text, { style: [styles.num, styles.strong] }, cell.value),
            ),
          ),
        ),
        l.pastTerms ? h(Text, { style: { marginTop: 6 } }, l.pastTerms) : null,
      ),
      h(
        View,
        { style: styles.section, wrap: false },
        h(Text, { style: styles.label }, l.payBy.label),
        h(
          View,
          { style: styles.blocks },
          ...l.payBy.blocks.map((lines, i) =>
            h(
              View,
              { key: `${i}` },
              ...lines.map((line, j) =>
                h(Text, { key: `${j}`, style: j === 0 ? styles.strong : {} }, line),
              ),
            ),
          ),
        ),
        h(Text, { style: [styles.strong, { marginTop: 6 }] }, l.payBy.reference),
      ),
      h(Text, {
        style: styles.footer,
        fixed: true,
        render: ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) =>
          `${l.footer} · Page ${pageNumber} of ${totalPages}`,
      }),
    ),
  )
}

// Every text the statement prints, in order, for the snapshot tests ("Page 1 of 1" stands in for
// the page numbers drawn at render time).
export function statementText(data: StatementData): string[] {
  const l = statementLayout(data)
  const cells = (c: readonly string[]) => c.filter(Boolean).join(' | ')
  return [
    l.issuer.name,
    ...(l.issuer.line ? [l.issuer.line] : []),
    l.heading.title,
    l.heading.period,
    l.heading.issued,
    l.account.label,
    ...l.account.lines,
    ...l.figures.map((f) => `${f.label} ${f.value}`),
    cells(l.columns),
    ...l.rows.map((r) => cells(r.cells)),
    l.ageing.label,
    ...l.ageing.cells.map((c) => `${c.label} ${c.value}`),
    ...(l.pastTerms ? [l.pastTerms] : []),
    l.payBy.label,
    ...l.payBy.blocks.flat(),
    l.payBy.reference,
    `${l.footer} · Page 1 of 1`,
  ]
}

export async function renderStatement(data: StatementData): Promise<Buffer> {
  return renderToBuffer(statementDocument(data) as Parameters<typeof renderToBuffer>[0])
}
