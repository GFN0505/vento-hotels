import type { ReportView } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { cellText, coverLabel, figureWidth, pnlSummary, reportCsv, reportFileName } from './format'

const view = {
  report: 'revenue',
  title: 'Revenue by department and payment method',
  hotel: {
    id: '0190a0a0-0000-7000-8000-000000000001',
    name: 'Kora Victoria Island',
    entityId: '0190a0a0-0000-7000-8000-000000000002',
    entityName: 'Kora Hospitality Ltd',
    businessDate: '2026-12-01',
    timeZone: 'Africa/Lagos',
  },
  date: null,
  from: '2026-11-02',
  to: '2026-11-30',
  latest: '2026-12-01',
  foreignOnly: false,
  companyWide: false,
  canCompanyWide: false,
  account: null,
  figures: [{ label: 'Received', value: '1500.00', kind: 'money', context: null, tone: null }],
  tables: [
    {
      title: 'Revenue by department',
      columns: [
        { key: 'department', label: 'Department', kind: 'text' },
        { key: 'net', label: 'Revenue before taxes', kind: 'signed' },
      ],
      rows: [
        { cells: { department: 'Rooms, "main"', net: '1200.00' }, tone: null, reservationId: null },
        { cells: { department: 'Corrections', net: '-50.00' }, tone: 'muted', reservationId: null },
      ],
      total: { department: 'Total', net: '1150.00' },
      empty: 'No revenue.',
    },
  ],
  notes: ['Revenue excludes service charge and taxes.'],
  source: "From night audit's 29 day closes",
  empty: null,
  truncated: false,
  generatedAt: '2026-12-01T07:00:00.000Z',
} satisfies ReportView

describe('report cells', () => {
  it('formats money with a true minus, counts, percents and dates', () => {
    expect(cellText('money', '166200.00')).toBe('₦166,200.00')
    expect(cellText('signed', '-50.00')).toBe('−₦50.00')
    expect(cellText('percent', '82.5')).toBe('82.5%')
    expect(cellText('date', '2026-11-30')).toBe('30 Nov')
    expect(cellText('text', null)).toBe('–')
  })
  it('names what a report covers', () => {
    expect(coverLabel(view)).toBe('2 Nov–30 Nov 2026')
    expect(coverLabel({ date: '2026-11-30', from: null, to: null })).toBe('30 Nov 2026')
    expect(coverLabel({ date: null, from: null, to: null })).toBe('As of now')
  })
})

describe('the Excel file', () => {
  it('keeps raw numbers, quotes commas and quotes, and ends each table with its total', () => {
    const csv = reportCsv(view)
    expect(csv.startsWith('﻿')).toBe(true)
    expect(csv).toContain('"Rooms, ""main""",1200.00')
    expect(csv).toContain('Corrections,-50.00')
    expect(csv).toContain('Total,1150.00')
    expect(csv).toContain('Received,1500.00')
  })
  it('keeps a typed formula from running in Excel', () => {
    const table = view.tables[0]
    if (!table) throw new Error('no table')
    const csv = reportCsv({
      ...view,
      tables: [
        {
          ...table,
          rows: [
            {
              ...table.rows[0],
              cells: { department: '=HYPERLINK("x")', net: '-5.00' },
              tone: null,
              reservationId: null,
            },
          ],
        },
      ],
    })
    expect(csv).toContain(`"'=HYPERLINK(""x"")",-5.00`)
  })
  it('names the file after the report, hotel and date', () => {
    expect(reportFileName(view, 'csv')).toBe(
      'revenue-by-department-and-payment-method-kora-victoria-island-2026-11-30.csv',
    )
  })
})

describe('P&L summary', () => {
  const pnl = (month: string, ytd: string, companyWide = false): ReportView => ({
    ...view,
    report: 'profit_and_loss',
    title: 'P&L',
    from: '2026-11-01',
    companyWide,
    tables: [
      {
        title: 'Totals',
        columns: [
          { key: 'account', label: 'Account', kind: 'text' },
          { key: 'month', label: 'Month', kind: 'signed' },
          { key: 'ytd', label: 'Year to date', kind: 'signed' },
        ],
        rows: [{ cells: { account: 'Net profit', month, ytd }, tone: null, reservationId: null }],
        total: null,
        empty: 'Nothing posted',
      },
    ],
  })
  it('says the hotel made a profit, with the year to date', () => {
    expect(pnlSummary(pnl('1250000.00', '9800000.00'))).toBe(
      'Kora Victoria Island made a ₦1,250,000.00 profit in November 2026 (₦9,800,000.00 profit year to date).',
    )
  })
  it('says loss when the net is negative, and names the company when it covers every hotel', () => {
    expect(pnlSummary(pnl('-40000.00', '0.00', true))).toBe(
      'Kora Hospitality Ltd made a ₦40,000.00 loss in November 2026 (broke even year to date).',
    )
  })
  it('says nothing for other reports', () => {
    expect(pnlSummary(view)).toBeNull()
  })
})

describe('figure columns across tables', () => {
  it('gives one table no fixed width', () => {
    expect(figureWidth({ tables: [view.tables[0] as ReportView['tables'][number]] })).toBeNull()
  })

  it('sizes every figure column to the longest figure or heading in any table', () => {
    const section = (title: string, month: string) => ({
      title,
      columns: [
        { key: 'account', label: 'Account', kind: 'text' as const },
        { key: 'month', label: 'Month', kind: 'signed' as const },
        { key: 'ytd', label: 'Year to date', kind: 'signed' as const },
      ],
      rows: [
        {
          cells: { account: 'Room revenue', month, ytd: '10.00' },
          tone: null,
          reservationId: null,
        },
      ],
      total: null,
      empty: 'Nothing',
    })
    // ₦12,345,678.90 is 14 characters, longer than "Year to date".
    expect(
      figureWidth({ tables: [section('Rooms', '12345678.90'), section('Food', '5.00')] }),
    ).toBe('calc(15ch + 1.75rem)')
  })
})
