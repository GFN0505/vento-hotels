// The A4 payslip (Stage 5 brick 13, design `Payslip`): company, month, the employee, earnings, each
// deduction with its rate, net pay, the employer's costs shown (never deducted), year to date and
// the bank's last 4. Black and white, in the purchase order's layout language. `payslipLayout`
// decides every word once; the PDF and the text the tests compare are both drawn from it. Print
// payslips puts many on one PDF, one per page.
import { Document, Page, renderToBuffer, StyleSheet, Text, View } from '@react-pdf/renderer'
import type { PayslipData } from '@vento/shared'
import { createElement as h, type ReactElement } from 'react'
import { day, figure, naira } from './print-format.ts'
import { FONT, registerFonts } from './registration-card.ts'

type Rows = { label: string; value: string }[]

export type PayslipLayout = {
  issuer: { name: string; lines: string[] }
  heading: { title: string; month: string; paid: string }
  employee: string[]
  earnings: Rows
  gross: { label: string; value: string }
  deductions: Rows
  totalDeductions: { label: string; value: string }
  net: { label: string; value: string }
  employer: Rows
  ytd: Rows
  footer: string
}

export function payslipLayout(data: PayslipData): PayslipLayout {
  const e = data.employee
  return {
    issuer: { name: data.company.name, lines: data.company.lines },
    heading: {
      title: 'Payslip',
      month: data.monthLabel,
      paid: data.paidOn ? `Paid ${day(data.paidOn)}` : 'Not paid yet',
    },
    employee: [
      e.fullName,
      `${e.staffNumber} · ${e.jobTitle} · ${e.department}`,
      `Started ${day(e.startDate)}`,
      [e.bank, e.pfa ? `PFA ${e.pfa}` : null, e.state ? `Tax state ${e.state}` : null]
        .filter(Boolean)
        .join(' · '),
    ].filter(Boolean),
    earnings: data.earnings.map((x) => ({ label: x.name, value: figure(x.amount) })),
    gross: { label: 'Gross pay', value: figure(data.gross) },
    deductions: data.deductions.map((x) => ({ label: x.label, value: figure(x.amount) })),
    totalDeductions: { label: 'Total deductions', value: figure(data.totalDeductions) },
    net: { label: 'Net pay', value: naira(data.net) },
    employer: data.employer.map((x) => ({ label: x.label, value: figure(x.amount) })),
    ytd: [
      { label: 'Gross', value: figure(data.ytd.gross) },
      { label: 'PAYE', value: figure(data.ytd.paye) },
      { label: 'Pension', value: figure(data.ytd.pension) },
    ],
    footer: `Generated ${day(data.generatedOn)} by Vento. Questions about your pay? Ask HR.`,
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
  company: { fontSize: 14, fontWeight: 600, lineHeight: 1.2, marginBottom: 4 },
  faint: { color: GREY },
  title: { fontSize: 16, fontWeight: 600, textAlign: 'right', lineHeight: 1.2, marginBottom: 4 },
  right: { textAlign: 'right' },
  strong: { fontWeight: 600 },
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
    marginTop: 12,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderBottomWidth: 0.5,
    borderBottomColor: '#cccccc',
    paddingVertical: 2.5,
  },
  sum: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 3,
    fontWeight: 600,
  },
  cell: { textAlign: 'right', fontVariant: ['tabular-nums'] },
  net: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopWidth: 1.5,
    borderTopColor: INK,
    borderBottomWidth: 1.5,
    borderBottomColor: INK,
    marginTop: 12,
    paddingVertical: 5,
    fontSize: 12,
    fontWeight: 600,
  },
  columns: { flexDirection: 'row', gap: 24 },
  column: { flex: 1 },
  footer: { position: 'absolute', bottom: 24, left: 36, right: 36, fontSize: 7.5, color: GREY },
})

const line = (
  r: { label: string; value: string },
  key: string,
  style: typeof styles.row | typeof styles.sum | typeof styles.net = styles.row,
) =>
  h(
    View,
    { key, style, wrap: false },
    h(Text, null, r.label),
    h(Text, { style: styles.cell }, r.value),
  )

function section(title: string, rows: Rows, sum?: { label: string; value: string }) {
  return h(
    View,
    { style: styles.column },
    h(Text, { style: styles.label }, title),
    ...rows.map((r, i) => line(r, `${i}`)),
    ...(sum ? [line(sum, 'sum', styles.sum)] : []),
  )
}

function page(data: PayslipData, key: string): ReactElement {
  const l = payslipLayout(data)
  return h(
    Page,
    { key, size: 'A4', style: styles.page },
    h(
      View,
      { style: styles.header },
      h(
        View,
        { style: { maxWidth: '60%' } },
        h(Text, { style: styles.company }, l.issuer.name),
        ...l.issuer.lines.map((t, i) => h(Text, { key: `${i}`, style: styles.faint }, t)),
      ),
      h(
        View,
        null,
        h(Text, { style: styles.title }, l.heading.title),
        h(Text, { style: [styles.right, styles.strong] }, l.heading.month),
        h(Text, { style: [styles.right, styles.faint] }, l.heading.paid),
      ),
    ),
    ...l.employee.map((t, i) =>
      h(Text, { key: `e${i}`, style: i === 0 ? styles.strong : styles.faint }, t),
    ),
    h(
      View,
      { style: styles.columns },
      section('Earnings · ₦', l.earnings, l.gross),
      section('Deductions · ₦', l.deductions, l.totalDeductions),
    ),
    line(l.net, 'net', styles.net),
    h(
      View,
      { style: styles.columns },
      section('Paid by the company, not deducted · ₦', l.employer),
      section('Year to date · ₦', l.ytd),
    ),
    h(Text, { style: styles.footer, fixed: true }, l.footer),
  )
}

export function payslipDocument(slips: readonly PayslipData[]): ReactElement {
  registerFonts()
  const first = slips[0]
  return h(
    Document,
    {
      title: first ? `Payslip ${first.monthLabel}` : 'Payslips',
      author: first?.company.name ?? 'Vento',
    },
    ...slips.map((s, i) => page(s, `${i}`)),
  )
}

export const renderPayslips = (slips: readonly PayslipData[]): Promise<Buffer> =>
  renderToBuffer(payslipDocument(slips) as Parameters<typeof renderToBuffer>[0])
