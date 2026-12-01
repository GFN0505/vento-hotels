// Companies (spec: "Kinds"): corporate accounts, group-wide, through brick 12's services in the
// row's savepoint: corporate.create's insert and number counter (CL-0001… in file order), then
// corporate.setCredit's rules for a limit (credit needs a TIN and the right to set credit). The same
// name or TIN as an account in Vento is "already in Vento".
import {
  type AccountFields,
  accountFieldsSchema,
  DEFAULT_PAYMENT_TERMS_DAYS,
  formatAccountNumber,
  formatMoney,
  MAX_PAYMENT_TERMS_DAYS,
  PAYS_FOR_LABELS,
  type PaysFor,
  parseAccountNumber,
  tinDigits,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import { createAccountInTx, setCreditInTx } from '../../../corporate/accounts.ts'
import { corporateAccounts } from '../../../db/schema/corporate.ts'
import type { Reader } from '../../../folios/context.ts'
import { type Access, can } from '../../../tenancy/access.ts'
import { headerOf, moneyCell, type Problem, wholeNumber } from '../cells.ts'
import { checked, type Kind, plural } from './types.ts'

export type CompanyRow = { fields: AccountFields; creditLimit: string; terms: number }

const h = (key: string) => headerOf('companies', key)
export const IMPORT_REASON = 'Imported from the old system'

const PAYS_FOR_WORDS: Record<string, PaysFor> = {
  roomnights: 'room_nights',
  rooms: 'room_nights',
  everything: 'everything',
  all: 'everything',
  nothing: 'nothing',
  ratesonly: 'nothing',
  nothingratesonly: 'nothing',
}

export type Account = {
  id: string
  number: number
  name: string
  tin: string | null
  archived: boolean
}

// The group's accounts, for "CL-0042" or an exact name in a file.
export async function accountsOf(db: Reader, access: Access): Promise<Account[]> {
  const rows = await db
    .select({
      id: corporateAccounts.id,
      number: corporateAccounts.number,
      name: corporateAccounts.name,
      tin: corporateAccounts.tin,
      archivedAt: corporateAccounts.archivedAt,
    })
    .from(corporateAccounts)
    .where(eq(corporateAccounts.organizationId, access.organizationId))
  return rows.map(({ archivedAt, ...row }) => ({ ...row, archived: archivedAt !== null }))
}

export function findAccount(accounts: readonly Account[], text: string) {
  const number = parseAccountNumber(text)
  if (number !== null) return accounts.find((a) => a.number === number)
  return accounts.find((a) => a.name.toLowerCase() === text.trim().toLowerCase())
}

const FIELD_COLUMN: Record<string, string> = {
  name: 'name',
  tin: 'tin',
  rcNumber: 'rcNumber',
  billingAddress: 'billingAddress',
  contactName: 'contactName',
  contactPhone: 'contactPhone',
  billingEmail: 'billingEmail',
  paysFor: 'paysFor',
}

const orUndefined = (value: string | undefined) => (value ? value : undefined)

export const companiesKind: Kind<CompanyRow> = {
  async check({ db, access }, rows) {
    const accounts = await accountsOf(db, access)
    const mayCredit = can(access, 'corporate.credit')
    const seen = new Map<string, number>()
    return rows.map((row) => {
      const c = row.cells
      const errors: Problem[] = []
      const paysFor = PAYS_FOR_WORDS[(c.paysFor ?? '').toLowerCase().replace(/[^a-z]/g, '')]
      if (!paysFor)
        errors.push({ field: h('paysFor'), message: 'Enter Room nights, Everything or Nothing' })
      const parsed = accountFieldsSchema.safeParse({
        name: c.name ?? '',
        tin: orUndefined(c.tin),
        rcNumber: orUndefined(c.rcNumber),
        billingAddress: orUndefined(c.billingAddress),
        contactName: orUndefined(c.contactName),
        contactPhone: c.contactPhone ?? '',
        billingEmail: c.billingEmail ?? '',
        paysFor: paysFor ?? 'room_nights',
      })
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          errors.push({
            field: h(FIELD_COLUMN[String(issue.path[0])] ?? 'name'),
            message: issue.message,
          })
        }
      }
      const credit = moneyCell(c.creditLimit ?? '')
      if (!credit.ok) errors.push({ field: h('creditLimit'), message: credit.message })
      const limit = credit.ok ? (credit.value ?? '0.00') : '0.00'
      const terms = wholeNumber(
        c.terms ?? '',
        DEFAULT_PAYMENT_TERMS_DAYS,
        0,
        MAX_PAYMENT_TERMS_DAYS,
      )
      if (!terms.ok) errors.push({ field: h('terms'), message: 'Use 0 to 120 days' })
      if (limit !== '0.00' && parsed.success && !parsed.data.tin) {
        errors.push({ field: h('tin'), message: 'A credit limit needs the TIN' })
      }
      const termsSet = terms.ok && terms.value !== DEFAULT_PAYMENT_TERMS_DAYS
      if ((limit !== '0.00' || termsSet) && !mayCredit) {
        errors.push({
          field: h(limit !== '0.00' ? 'creditLimit' : 'terms'),
          message:
            'Credit limits and terms need the right to set credit. Leave them empty or ask finance.',
        })
      }
      const name = parsed.success ? parsed.data.name.toLowerCase() : ''
      const tin = parsed.success && parsed.data.tin ? tinDigits(parsed.data.tin) : ''
      const twin = (name && seen.get(name)) || (tin && seen.get(`tin:${tin}`))
      if (twin) errors.push({ field: h('name'), message: `Same company as row ${twin}` })
      if (name && !seen.has(name)) seen.set(name, row.rowNumber)
      if (tin && !seen.has(`tin:${tin}`)) seen.set(`tin:${tin}`, row.rowNumber)
      if (errors.length || !parsed.success || !terms.ok) return checked(row, errors, null)
      const existing = accounts.find(
        (a) =>
          a.name.toLowerCase() === name ||
          (tin !== '' && a.tin !== null && tinDigits(a.tin) === tin),
      )
      const normalized: CompanyRow = { fields: parsed.data, creditLimit: limit, terms: terms.value }
      return checked(
        row,
        [],
        normalized,
        existing
          ? `Already in Vento: ${existing.name} (${formatAccountNumber(existing.number)})`
          : undefined,
      )
    })
  },

  async apply({ tx, access }, row) {
    const made = await createAccountInTx(tx, access, row.fields)
    let version = 1
    if (row.creditLimit !== '0.00' || row.terms !== DEFAULT_PAYMENT_TERMS_DAYS) {
      await setCreditInTx(tx, access, {
        accountId: made.id,
        version,
        creditLimit: row.creditLimit,
        paymentTermsDays: row.terms,
        reason: IMPORT_REASON,
      })
      version = 2
    }
    return { created: [{ kind: 'company', id: made.id, version }] }
  },

  previewHeaders: ['Company', 'Pays for', 'Credit limit', 'Terms'],
  previewCells: (row) => [
    row.fields.name,
    PAYS_FOR_LABELS[row.fields.paysFor],
    row.creditLimit === '0.00'
      ? 'No credit'
      : formatMoney({ amount: row.creditLimit, currency: 'NGN' }),
    `${row.terms} days`,
  ],
  summary(list) {
    const withCredit = list.filter((row) => row.creditLimit !== '0.00').length
    return [
      { label: 'Companies added', value: plural(list.length, 'company', 'companies') },
      { label: 'With a credit limit', value: plural(withCredit, 'company', 'companies') },
    ]
  },
}
