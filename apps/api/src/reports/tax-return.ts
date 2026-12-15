// Tax return (spec: "Report"): one return of the hotel's company for a month, as filed (the figures
// stored at filing) or live, with the lines behind each figure and the payments, printable on A4
// from the report page. The return is the one picked, else the company's first that month.
import { monthLabel, type TaxReturnCard } from '@vento/shared'
import type { BookingHotel } from '../reservations/context.ts'
import { getTaxLines, getTaxMonth } from '../tax/month.ts'
import type { Access } from '../tenancy/access.ts'
import { type Body, col, longDate, type Reader, row, shortDate, table } from './context.ts'

const SOURCE = 'Posted ledger lines dated in the month, as they stand'

export async function taxReturnReport(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  month: string,
  key: string | undefined,
): Promise<Body> {
  const view = await getTaxMonth(db, access, { entityId: hotel.entityId, month })
  const options = view.returns.map((r) => ({ key: r.key, label: r.label }))
  const card: TaxReturnCard | undefined = view.returns.find((r) => r.key === key) ?? view.returns[0]
  if (!card || view.month !== month) {
    return {
      figures: [],
      tables: [],
      notes: [],
      source: SOURCE,
      empty: `${hotel.entityName} has no tax return for ${monthLabel(month)}.`,
    }
  }
  const f = card.filed?.figures ?? card.live
  const figures: Body['figures'] = []
  if (card.kind === 'vat') {
    figures.push(
      { label: 'Output VAT', value: f.output, kind: 'money', context: null, tone: null },
      { label: 'Input VAT', value: f.input ?? '0.00', kind: 'money', context: null, tone: null },
    )
  } else {
    figures.push({
      label: card.kind === 'wht' ? 'WHT deducted' : 'Consumption tax',
      value: f.output,
      kind: 'money',
      context: card.authority,
      tone: null,
    })
  }
  figures.push(
    {
      label: card.kind === 'vat' ? 'VAT to pay' : 'To pay',
      value: f.toPay,
      kind: 'money',
      context: card.statusWords,
      tone: card.status === 'overdue' ? 'rose' : null,
    },
    {
      label: 'Paid',
      value: card.paid,
      kind: 'money',
      context: card.due?.words ?? null,
      tone: null,
    },
  )
  const linesTable = async (side: 'output' | 'input', title: string) => {
    const lines = await getTaxLines(db, access, {
      entityId: view.company.id,
      month,
      key: card.key,
      side,
    })
    return table(
      [
        col('date', 'Date'),
        col('journal', 'Journal'),
        col('what', 'What'),
        col('hotel', 'Hotel'),
        col('amount', 'Amount', 'signed'),
      ],
      lines.items.map((l) =>
        row({
          date: shortDate(l.date),
          journal: l.journalNumber,
          what: `${l.source} · ${l.words}`,
          hotel: l.hotelName,
          amount: l.amount,
        }),
      ),
      {
        title,
        total: lines.items.length
          ? { date: 'Total', journal: null, what: null, hotel: null, amount: lines.total }
          : null,
        empty: f.preGoLive ? 'From before go-live: no lines in Vento.' : 'Nothing posted.',
      },
    )
  }
  const tables = [
    await linesTable('output', card.kind === 'vat' ? 'Output VAT lines' : `${card.label} lines`),
    ...(card.kind === 'vat' ? [await linesTable('input', 'Input VAT lines')] : []),
    table(
      [
        col('date', 'Date paid'),
        col('bank', 'Bank account'),
        col('receipt', 'Receipt'),
        col('journal', 'Journal'),
        col('amount', 'Amount', 'money'),
      ],
      card.payments.map((p) =>
        row(
          {
            date: shortDate(p.paidOn),
            bank: p.bank,
            receipt: p.receiptNumber,
            journal: p.reversed
              ? `${p.journalNumber} · reversed: ${p.reversed.reason}`
              : p.journalNumber,
            amount: p.amount,
          },
          { tone: p.reversed ? 'muted' : null },
        ),
      ),
      { title: 'Payments', total: null, empty: 'No payment recorded.' },
    ),
  ]
  const filed = card.filed
    ? `Filed by ${card.filed.byName} on ${longDate(card.filed.filedOn)}${card.filed.reference ? ` · reference ${card.filed.reference}` : ''}`
    : 'Not filed'
  return {
    taxReturn: { key: card.key, options },
    figures,
    tables,
    notes: [
      `${view.company.name} · ${card.label} · ${monthLabel(month)} · ${filed}.`,
      ...card.notes,
      ...(card.kind === 'vat' ? ['VAT to pay = Output VAT − Input VAT, when above ₦0.00.'] : []),
    ],
    source: card.filed ? 'As filed: the figures stored when the return was filed' : SOURCE,
    empty: null,
  }
}
