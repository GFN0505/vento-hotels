// City ledger opening balances (spec: "Kinds"): what each company still owes on the old system's
// invoices, for the company that owns the hotel. Applied through cityLedger.addOpeningBalance's
// transaction body (kind `opening`, the old number and date kept, so ageing starts there), with the
// job id. A company that already has that old invoice number is "already in Vento".
import { dec, formatAccountNumber, formatMoney, toAmount } from '@vento/shared'
import { and, eq, ne } from 'drizzle-orm'
import { addOpeningBalanceInTx } from '../../../city-ledger/opening.ts'
import { cityLedgerInvoices } from '../../../db/schema/city-ledger.ts'
import { dateLabel } from '../../../finance/context.ts'
import { dateCell, headerOf, moneyCell, type Problem } from '../cells.ts'
import { accountsOf, findAccount } from './companies.ts'
import { checked, type Kind, plural } from './types.ts'

export type OpeningRow = {
  accountId: string
  accountName: string
  accountNumber: string
  invoice: string
  date: string
  amount: string
}

const h = (key: string) => headerOf('opening_balances', key)

export const openingKind: Kind<OpeningRow> = {
  async check({ db, access, hotel }, rows) {
    const accounts = await accountsOf(db, access)
    const existing = await db
      .select({ accountId: cityLedgerInvoices.accountId, legacy: cityLedgerInvoices.legacyNumber })
      .from(cityLedgerInvoices)
      .where(
        and(
          eq(cityLedgerInvoices.organizationId, access.organizationId),
          eq(cityLedgerInvoices.entityId, hotel.entityId),
          eq(cityLedgerInvoices.kind, 'opening'),
          ne(cityLedgerInvoices.status, 'void'),
        ),
      )
    const known = new Set(
      existing.map((row) => `${row.accountId}:${(row.legacy ?? '').toUpperCase()}`),
    )
    const seen = new Map<string, number>()
    return rows.map((row) => {
      const c = row.cells
      const errors: Problem[] = []
      const account = findAccount(accounts, c.company ?? '')
      if (!account) {
        errors.push({ field: h('company'), message: 'No company with that account number or name' })
      } else if (account.archived) {
        errors.push({
          field: h('company'),
          message: `${account.name} is archived. Restore it first.`,
        })
      }
      const invoice = (c.invoice ?? '').trim()
      if (!invoice || invoice.length > 40) {
        errors.push({
          field: h('invoice'),
          message: 'Enter the old invoice number (up to 40 characters)',
        })
      }
      const date = dateCell(c.date ?? '')
      if (!date) errors.push({ field: h('date'), message: 'Not a real date' })
      else if (date > hotel.businessDate) {
        errors.push({
          field: h('date'),
          message: `An old invoice is dated on or before ${dateLabel(hotel.businessDate)}`,
        })
      }
      const amount = moneyCell(c.amount ?? '')
      if (!amount.ok) errors.push({ field: h('amount'), message: amount.message })
      else if (amount.value === null)
        errors.push({ field: h('amount'), message: 'Enter what is still owed' })
      const key = account ? `${account.id}:${invoice.toUpperCase()}` : ''
      const twin = key ? seen.get(key) : undefined
      if (twin) errors.push({ field: h('invoice'), message: `Same invoice as row ${twin}` })
      if (key && !twin) seen.set(key, row.rowNumber)
      if (errors.length || !account || !date || !amount.ok || !amount.value)
        return checked(row, errors, null)
      const normalized: OpeningRow = {
        accountId: account.id,
        accountName: account.name,
        accountNumber: formatAccountNumber(account.number),
        invoice,
        date,
        amount: amount.value,
      }
      return checked(
        row,
        [],
        normalized,
        known.has(key) ? `${account.name} already has ${invoice} in Vento` : undefined,
      )
    })
  },

  async apply({ tx, access, hotel, jobId }, row) {
    const made = await addOpeningBalanceInTx(tx, access, {
      entityId: hotel.entityId,
      accountId: row.accountId,
      legacyNumber: row.invoice,
      issueDate: row.date,
      amount: row.amount,
      importJobId: jobId,
    })
    return { created: [{ kind: 'opening_invoice', id: made.id }] }
  },

  previewHeaders: ['Company', 'Old invoice', 'Date', 'Outstanding'],
  previewCells: (row) => [
    `${row.accountName} · ${row.accountNumber}`,
    row.invoice,
    dateLabel(row.date),
    formatMoney({ amount: row.amount, currency: 'NGN' }),
  ],
  summary(list) {
    const total = list.reduce((sum, row) => sum.plus(row.amount), dec('0'))
    const companies = new Set(list.map((row) => row.accountId)).size
    return [
      { label: 'Opening balances', value: plural(list.length, 'invoice', 'invoices') },
      { label: 'Companies', value: plural(companies, 'company', 'companies') },
      {
        label: 'Total outstanding',
        value: formatMoney({ amount: toAmount(total), currency: 'NGN' }),
      },
    ]
  },
}
