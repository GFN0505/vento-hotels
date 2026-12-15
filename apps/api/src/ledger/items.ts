// What a company maps to its accounts (spec: "Mapping"): every charge code; VAT, the state taxes of
// its hotels' states and its hotels' service charges; each payment method at each of its hotels; its
// bank accounts; its hotels' POS terminals; the city ledger, guest deposits and WHT receivable (Stage 5
// brick 3: WHT companies deduct from city ledger invoices); accounts payable, input VAT, WHT payable,
// cash over and short and opening balance equity (Stage 5 brick 6: bills and petty cash); each stock
// category's stock and cost accounts (Stage 5 brick 9). Read live, so a new
// bank account or terminal appears at once (unmapped until someone maps it).
import {
  CHARGE_CODES,
  chargeOf,
  DEFAULT_BANK_ACCOUNT,
  DEFAULT_CHARGE_ACCOUNTS,
  DEFAULT_CONTROL_ACCOUNTS,
  DEFAULT_PAYMENT_ACCOUNTS,
  DEFAULT_PAYROLL_COST_ACCOUNTS,
  DEFAULT_PAYROLL_PAYABLE_ACCOUNTS,
  DEFAULT_STOCK_ACCOUNTS,
  DEFAULT_TAX_ACCOUNTS,
  DEFAULT_TERMINAL_ACCOUNT,
  MAPPED_PAYMENT_METHOD_LABELS,
  MAPPED_PAYMENT_METHODS,
  MAPPING_KIND_LABELS,
  type MappingKind,
  maskAccountNumber,
  PAYABLES_CONTROLS,
  PAYROLL_COST_KEYS,
  PAYROLL_COST_LABELS,
  PAYROLL_PAYABLE_KEYS,
  PAYROLL_PAYABLE_LABELS,
  STOCK_CATEGORIES,
  STOCK_CATEGORY_LABELS,
  stateCodeOf,
} from '@vento/shared'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { bankAccounts, posTerminals, taxes } from '../db/schema/finance.ts'
import { properties } from '../db/schema/tenancy.ts'
import type { Company, Reader } from './context.ts'

export type MappingItem = {
  kind: MappingKind
  key: string
  label: string
  hotelId: string | null
  hotelName: string | null
  // The seeded chart's account number it posts to by default.
  defaultNumber: string
}

export async function mappingItems(
  db: Pick<Reader, 'select'>,
  organizationId: string,
  company: Company,
): Promise<MappingItem[]> {
  const items: MappingItem[] = CHARGE_CODES.map((code) => ({
    kind: 'charge_code',
    key: code,
    label: chargeOf(code).label,
    hotelId: null,
    hotelName: null,
    defaultNumber: DEFAULT_CHARGE_ACCOUNTS[code],
  }))
  const hotelIds = company.hotels.map((h) => h.id)
  const hotelStates = hotelIds.length
    ? await db
        .select({ id: properties.id, state: properties.state })
        .from(properties)
        .where(inArray(properties.id, hotelIds))
    : []
  const states = new Set(hotelStates.map((h) => stateCodeOf(h.state)).filter(Boolean))
  const hotelName = new Map(company.hotels.map((h) => [h.id, h.name]))
  const taxRows = await db
    .select({
      id: taxes.id,
      kind: taxes.kind,
      name: taxes.name,
      stateCode: taxes.stateCode,
      propertyId: taxes.propertyId,
    })
    .from(taxes)
    .where(eq(taxes.organizationId, organizationId))
    .orderBy(asc(taxes.kind), asc(taxes.name))
  for (const tax of taxRows) {
    const applies =
      tax.kind === 'vat' ||
      (tax.kind === 'state_tax' && tax.stateCode !== null && states.has(tax.stateCode)) ||
      (tax.kind === 'service_charge' && tax.propertyId !== null && hotelName.has(tax.propertyId))
    if (!applies) continue
    items.push({
      kind: 'tax',
      key: tax.id,
      label: tax.name,
      hotelId: tax.propertyId,
      hotelName: tax.propertyId ? (hotelName.get(tax.propertyId) ?? null) : null,
      defaultNumber: DEFAULT_TAX_ACCOUNTS[tax.kind],
    })
  }
  for (const hotel of company.hotels) {
    for (const method of MAPPED_PAYMENT_METHODS) {
      items.push({
        kind: 'payment_method',
        key: `${hotel.id}:${method}`,
        label: MAPPED_PAYMENT_METHOD_LABELS[method],
        hotelId: hotel.id,
        hotelName: hotel.name,
        defaultNumber: DEFAULT_PAYMENT_ACCOUNTS[method],
      })
    }
  }
  const banks = await db
    .select({
      id: bankAccounts.id,
      bankName: bankAccounts.bankName,
      accountNumber: bankAccounts.accountNumber,
    })
    .from(bankAccounts)
    .where(
      and(
        eq(bankAccounts.organizationId, organizationId),
        eq(bankAccounts.entityId, company.id),
        isNull(bankAccounts.archivedAt),
      ),
    )
    .orderBy(asc(bankAccounts.bankName))
  for (const bank of banks) {
    items.push({
      kind: 'bank_account',
      key: bank.id,
      label: `${bank.bankName} ${maskAccountNumber(bank.accountNumber)}`,
      hotelId: null,
      hotelName: null,
      defaultNumber: DEFAULT_BANK_ACCOUNT,
    })
  }
  const terminals = hotelIds.length
    ? await db
        .select({
          id: posTerminals.id,
          name: posTerminals.name,
          propertyId: posTerminals.propertyId,
        })
        .from(posTerminals)
        .where(
          and(
            eq(posTerminals.organizationId, organizationId),
            inArray(posTerminals.propertyId, hotelIds),
            isNull(posTerminals.archivedAt),
          ),
        )
        .orderBy(asc(posTerminals.name))
    : []
  for (const terminal of terminals) {
    items.push({
      kind: 'pos_terminal',
      key: terminal.id,
      label: terminal.name,
      hotelId: terminal.propertyId,
      hotelName: hotelName.get(terminal.propertyId) ?? null,
      defaultNumber: DEFAULT_TERMINAL_ACCOUNT,
    })
  }
  items.push(
    {
      kind: 'city_ledger',
      key: '',
      label: 'City ledger',
      hotelId: null,
      hotelName: null,
      defaultNumber: DEFAULT_CONTROL_ACCOUNTS.city_ledger,
    },
    {
      kind: 'deposits',
      key: '',
      label: 'Guest deposits',
      hotelId: null,
      hotelName: null,
      defaultNumber: DEFAULT_CONTROL_ACCOUNTS.deposits,
    },
    {
      kind: 'wht_receivable',
      key: '',
      label: 'WHT receivable',
      hotelId: null,
      hotelName: null,
      defaultNumber: DEFAULT_CONTROL_ACCOUNTS.wht_receivable,
    },
    // Stage 5 brick 6: supplier bills, their payments and petty cash.
    ...PAYABLES_CONTROLS.map((kind) => ({
      kind,
      key: '',
      label: MAPPING_KIND_LABELS[kind],
      hotelId: null,
      hotelName: null,
      defaultNumber: DEFAULT_CONTROL_ACCOUNTS[kind],
    })),
    // Stage 5 brick 7: the fees inside card terminal and Paystack settlements.
    {
      kind: 'card_fees',
      key: '',
      label: MAPPING_KIND_LABELS.card_fees,
      hotelId: null,
      hotelName: null,
      defaultNumber: DEFAULT_CONTROL_ACCOUNTS.card_fees,
    },
    // Stage 5 brick 9: each stock category's stock account and cost account.
    ...STOCK_CATEGORIES.flatMap((category) => [
      {
        kind: 'stock' as const,
        key: category,
        label: `Stock · ${STOCK_CATEGORY_LABELS[category].toLowerCase()}`,
        hotelId: null,
        hotelName: null,
        defaultNumber: DEFAULT_STOCK_ACCOUNTS[category].stock,
      },
      {
        kind: 'stock_cost' as const,
        key: category,
        label: `Stock cost · ${STOCK_CATEGORY_LABELS[category].toLowerCase()}`,
        hotelId: null,
        hotelName: null,
        defaultNumber: DEFAULT_STOCK_ACCOUNTS[category].cost,
      },
    ]),
    // Stage 5 brick 13: what a payroll run posts to.
    ...PAYROLL_COST_KEYS.map((key) => ({
      kind: 'payroll_cost' as const,
      key,
      label: PAYROLL_COST_LABELS[key],
      hotelId: null,
      hotelName: null,
      defaultNumber: DEFAULT_PAYROLL_COST_ACCOUNTS[key],
    })),
    ...PAYROLL_PAYABLE_KEYS.map((key) => ({
      kind: 'payroll_payable' as const,
      key,
      label: PAYROLL_PAYABLE_LABELS[key],
      hotelId: null,
      hotelName: null,
      defaultNumber: DEFAULT_PAYROLL_PAYABLE_ACCOUNTS[key],
    })),
  )
  return items
}
