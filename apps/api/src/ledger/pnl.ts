// Reports › P&L (spec: "P&L report", plan ⚑ 4): the picked hotel, or every hotel of its company,
// for a month and the year to date (calendar year). Income and expense accounts grouped by USALI
// department (the line's department, else the account's): the operated departments with their
// profit, then undistributed expenses, then fixed charges and anything without a department. Read
// from posted journal lines only. A line without a hotel (a manual journal) counts only in the
// company total. The company total needs access to every hotel of the company (finance, the owner);
// a GM sees their own hotel only.
import {
  dec,
  formatMoney,
  LEDGER_DEPARTMENT_LABELS,
  type LedgerDepartment,
  monthFirstDay,
  monthLabel,
  monthLastDay,
  nothingPostedWords,
  toAmount,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { type Body, col, type Reader, row, table } from '../reports/context.ts'
import type { BookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { companyById, loadCompany, worksAtEvery } from './context.ts'

type Decimal = ReturnType<typeof dec>

const OPERATED: readonly LedgerDepartment[] = [
  'rooms',
  'food',
  'beverage',
  'events',
  'laundry',
  'spa',
  'other_operated',
]
const UNDISTRIBUTED: readonly LedgerDepartment[] = [
  'admin',
  'sales_marketing',
  'maintenance',
  'utilities',
]

type Line = {
  number: string
  name: string
  type: 'income' | 'expense'
  department: LedgerDepartment | null
  month: string
  ytd: string
}

type Shown = Line & { m: Decimal; y: Decimal }

export type PnlBody = Body & { companyWide: boolean; canCompanyWide: boolean }

async function linesOf(
  db: Reader,
  access: Access,
  entityId: string,
  month: string,
  propertyId: string | null,
): Promise<Line[]> {
  const from = monthFirstDay(month)
  const to = monthLastDay(month)
  const yearStart = `${month.slice(0, 4)}-01-01`
  const result = await db.execute<Line>(sql`
    select a.number, a.name, a.type::text as type,
      coalesce(l.department, a.department)::text as department,
      coalesce(sum(l.credit - l.debit) filter (where j.date >= ${from}::date), 0)::text as month,
      coalesce(sum(l.credit - l.debit), 0)::text as ytd
    from ledger_journal_lines l
    join ledger_journals j on j.id = l.journal_id and j.status = 'posted'
    join ledger_accounts a on a.id = l.account_id and a.type in ('income', 'expense')
    where l.organization_id = ${access.organizationId}::uuid and l.entity_id = ${entityId}::uuid
      and j.date between ${yearStart}::date and ${to}::date
      ${propertyId ? sql`and l.property_id = ${propertyId}::uuid` : sql``}
    group by 1, 2, 3, 4
    order by 1, 4
  `)
  return result.rows
}

const signedNaira = (value: Decimal) =>
  `${value.isNegative() ? '−' : ''}${formatMoney({ amount: toAmount(value.abs()), currency: 'NGN' })}`

const sum = (list: Shown[], pick: (l: Shown) => Decimal) =>
  list.reduce((total, l) => total.plus(pick(l)), dec('0'))

const COLUMNS = [
  col('account', 'Account'),
  col('month', 'Month', 'signed'),
  col('ytd', 'Year to date', 'signed'),
]

function section(title: string, list: Shown[], totalLabel: string, showDepartment: boolean) {
  const ordered = [...list].sort(
    (a, b) => a.type.localeCompare(b.type) * -1 || a.number.localeCompare(b.number),
  )
  return table(
    COLUMNS,
    ordered.map((l) =>
      row({
        account: `${l.number} ${l.name}${showDepartment && l.department ? ` · ${LEDGER_DEPARTMENT_LABELS[l.department]}` : ''}`,
        month: toAmount(l.m),
        ytd: toAmount(l.y),
      }),
    ),
    {
      title,
      total: {
        account: totalLabel,
        month: toAmount(sum(list, (l) => l.m)),
        ytd: toAmount(sum(list, (l) => l.y)),
      },
      empty: 'Nothing posted',
    },
  )
}

export async function profitAndLoss(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  month: string,
  wantCompany: boolean,
): Promise<PnlBody> {
  const known = await companyById(db, access.organizationId, hotel.entityId)
  const canCompanyWide = known !== null && worksAtEvery(access, known)
  // The company total: every hotel of it within access, or "ask for access" (never a partial sum).
  const company = wantCompany ? await loadCompany(db, access, hotel.entityId) : known
  const companyName = company?.name ?? hotel.entityName
  const raw = await linesOf(db, access, hotel.entityId, month, wantCompany ? null : hotel.id)
  // Income reads positive, expenses negative: a section's total is its profit.
  const shown: Shown[] = raw.map((l) => ({ ...l, m: dec(l.month), y: dec(l.ytd) }))
  const operated = OPERATED.flatMap((department) => {
    const list = shown.filter((l) => l.department === department)
    return list.length ? [{ department, list }] : []
  })
  const undistributed = shown.filter(
    (l) => l.department !== null && UNDISTRIBUTED.includes(l.department),
  )
  const fixed = shown.filter((l) => l.department === null)
  const income = shown.filter((l) => l.type === 'income')
  const departmental = operated.flatMap((o) => o.list)
  const tables = [
    ...operated.map((o) =>
      section(
        LEDGER_DEPARTMENT_LABELS[o.department],
        o.list,
        `${LEDGER_DEPARTMENT_LABELS[o.department]} profit`,
        false,
      ),
    ),
    ...(undistributed.length
      ? [section('Undistributed expenses', undistributed, 'Total undistributed', true)]
      : []),
    ...(fixed.length
      ? [section('Fixed charges and other', fixed, 'Total fixed and other', false)]
      : []),
    table(
      COLUMNS,
      [
        ['Revenue', income],
        ['Departmental profit', departmental],
        ['Net profit', shown],
      ].map(([label, list]) =>
        row({
          account: label as string,
          month: toAmount(sum(list as Shown[], (l) => l.m)),
          ytd: toAmount(sum(list as Shown[], (l) => l.y)),
        }),
      ),
      { title: 'Totals', empty: 'Nothing posted' },
    ),
  ]
  const figure = (label: string, list: Shown[]) => ({
    label,
    value: toAmount(sum(list, (l) => l.m)),
    kind: 'signed' as const,
    context: `Year to date ${signedNaira(sum(list, (l) => l.y))}`,
    tone: null,
  })
  const nothing = shown.every((l) => l.m.isZero())
  const year = month.slice(0, 4)
  return {
    companyWide: wantCompany,
    canCompanyWide,
    figures: [
      figure('Revenue', income),
      figure('Departmental profit', departmental),
      figure('Net profit', shown),
    ],
    tables,
    notes: [
      wantCompany
        ? `${companyName}: every hotel of the company, and lines with no hotel.`
        : `${hotel.name} only. Lines with no hotel (manual journals) count only in the company total.`,
      `Income is positive, expenses negative. Year to date from 1 January ${year}.`,
    ],
    source: `Posted journals of ${companyName} to ${monthLabel(month)}`,
    empty: nothing ? nothingPostedWords(month) : null,
  }
}
