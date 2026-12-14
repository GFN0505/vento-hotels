// Bank reconciliation (spec: "Report"): one company bank account's month as the Bank tab shows it,
// signed (the figures stored at sign off) or as it stands, printable on A4 from the report page. The
// account is the one picked, else the first of the hotel's company the reader can reconcile.
import {
  monthLabel,
  type ReconciliationItem,
  type ReconciliationLine,
  signedNaira,
} from '@vento/shared'
import { getReconciliation, listBankAccounts } from '../bank/reconcile.ts'
import type { BookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { type Body, col, longDate, type Reader, row, shortDate, table } from './context.ts'

const SOURCE = 'Statement lines, the ledger and the records behind them, as they stand'

const itemTable = (title: string, items: ReconciliationItem[], total: string, empty: string) =>
  table(
    [col('date', 'Date'), col('what', 'What'), col('amount', 'Amount', 'money')],
    items.map((item) => row({ date: shortDate(item.date), what: item.words, amount: item.amount })),
    { title, total: items.length ? { date: 'Total', what: null, amount: total } : null, empty },
  )

const lineTable = (title: string, lines: ReconciliationLine[], total: string, empty: string) =>
  table(
    [
      col('date', 'Date'),
      col('what', 'Line'),
      col('note', 'Note'),
      col('amount', 'Amount', 'money'),
    ],
    lines.map((line) =>
      row({
        date: shortDate(line.date),
        what: line.narration,
        note: line.note,
        amount: line.amount,
      }),
    ),
    {
      title,
      total: lines.length ? { date: 'Total', what: null, note: null, amount: total } : null,
      empty,
    },
  )

export async function bankReconciliation(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  month: string,
  bankAccountId: string | undefined,
): Promise<Body> {
  const accounts = (await listBankAccounts(db, access)).items.filter(
    (a) => a.companyId === hotel.entityId,
  )
  const chosen = accounts.find((a) => a.id === bankAccountId) ?? accounts[0]
  if (!chosen) {
    return {
      figures: [],
      tables: [],
      notes: [],
      source: SOURCE,
      empty: `${hotel.entityName} has no bank account you can reconcile.`,
    }
  }
  const view = await getReconciliation(db, access, { bankAccountId: chosen.id, month })
  const account = { id: chosen.id, label: chosen.label }
  const f = view.figures
  if (!f) {
    return { figures: [], tables: [], notes: [], source: SOURCE, empty: view.notice ?? '', account }
  }
  const signed = view.signed
    ? `Signed by ${view.signed.byName}, ${longDate(view.signed.at.slice(0, 10))}`
    : 'Not signed'
  return {
    account,
    figures: [
      {
        label: 'Statement closing balance',
        value: f.closing.balance ?? '0.00',
        kind: 'money',
        context: f.closing.date ? `on ${shortDate(f.closing.date)}` : 'Not set',
        tone: null,
      },
      {
        label: 'Ledger balance',
        value: f.ledgerBalance,
        kind: 'money',
        context: view.account.ledgerAccount,
        tone: null,
      },
      {
        label: 'Difference',
        value: f.difference ?? '0.00',
        kind: 'money',
        context: signed,
        tone: f.difference && f.difference !== '0.00' ? 'rose' : null,
      },
    ],
    tables: [
      itemTable(
        'Money in not yet on the statement',
        f.moneyIn.items,
        f.moneyIn.total,
        'Nothing waiting.',
      ),
      itemTable(
        'Money out not yet on the statement',
        f.moneyOut.items,
        f.moneyOut.total,
        'Nothing waiting.',
      ),
      lineTable(
        'On the statement, in Vento after the month',
        f.later.items,
        f.later.total,
        'None.',
      ),
      lineTable(
        'Statement lines not yet in Vento',
        f.notInVento.items,
        f.notInVento.total,
        'None.',
      ),
    ],
    notes: [
      `${chosen.label} · ${monthLabel(month)} · ${signed}.`,
      `Difference = statement closing balance − money in not yet on the statement + money out not yet on the statement − lines in Vento after the month − ledger balance: ${signedNaira(f.difference ?? '0.00')}.`,
    ],
    source: view.signed ? 'As signed: the figures stored at sign off' : SOURCE,
    empty: null,
  }
}
