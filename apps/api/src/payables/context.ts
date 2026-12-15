// What every payables procedure does first (spec: "Permissions, limits and approvals"): the finance
// switch, a personal sign-in (every payables permission is refused in a PIN session), the
// procedure's permission; then, for bills, payments and petty cash, the hotel in the member's access
// and its company. Suppliers are group-wide. The company's system accounts come from its mapping
// (brick 1): a missing one refuses with "Map … in the chart of accounts first".
import {
  bankAccountLabel,
  type MappingKind,
  type PayablesControl,
  type Permission,
} from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { bankAccounts } from '../db/schema/finance.ts'
import { ledgerAccounts, ledgerMappings } from '../db/schema/ledger.ts'
import { type Hotel, loadHotel } from '../finance/context.ts'
import { type Company, companyById } from '../ledger/context.ts'
import { companyNotFound } from '../ledger/errors.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import {
  accountNotMapped,
  bankAccountNotFound,
  bankNotMapped,
  noPermission,
  personalSignIn,
} from './errors.ts'

export type Reader = Pick<Database, 'select' | 'execute'>
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

export function requirePayables(
  access: Access,
  permissions: readonly Permission[],
  message: string,
): void {
  requireFeature(access, 'finance')
  if (access.deviceId) throw personalSignIn()
  if (!permissions.some((p) => can(access, p))) throw noPermission(message)
}

export type BillHotel = { hotel: Hotel; company: Company }

// A hotel the member works at (not archived), with its company. `hold` keeps the hotel FOR SHARE
// so it can't be archived (or its business date rolled) until the transaction ends.
export async function loadBillHotel(
  db: Pick<Database, 'select'> | Tx,
  access: Access,
  propertyId: string,
  options: { hold?: boolean } = {},
): Promise<BillHotel> {
  const hotel = await loadHotel(db, access, propertyId, options)
  const company = await companyById(db, access.organizationId, hotel.entityId)
  if (!company) throw companyNotFound()
  return { hotel, company }
}

// The company's account for a control (accounts payable, input VAT, WHT payable, cash over and
// short, opening balance equity; the city ledger for an opening invoice after the trial balance):
// mapped and active, else refused in the spec's words.
export async function controlAccount(
  db: Pick<Database, 'select'>,
  entityId: string,
  kind: PayablesControl | 'city_ledger',
): Promise<string> {
  return mappedAccount(db, entityId, kind, '', () => accountNotMapped(kind))
}

async function mappedAccount(
  db: Pick<Database, 'select'>,
  entityId: string,
  kind: MappingKind,
  key: string,
  missing: () => Error,
): Promise<string> {
  const [row] = await db
    .select({ id: ledgerAccounts.id, archivedAt: ledgerAccounts.archivedAt })
    .from(ledgerMappings)
    .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerMappings.accountId))
    .where(
      and(
        eq(ledgerMappings.entityId, entityId),
        eq(ledgerMappings.kind, kind),
        eq(ledgerMappings.key, key),
      ),
    )
  if (!row || row.archivedAt) throw missing()
  return row.id
}

export type BankAccount = { id: string; label: string; ledgerAccountId: string }

// An active NGN bank account of the company, with the ledger account it is mapped to.
export async function companyBank(
  db: Pick<Database, 'select'>,
  access: Access,
  entityId: string,
  bankAccountId: string,
): Promise<BankAccount> {
  const [bank] = await db
    .select()
    .from(bankAccounts)
    .where(
      and(
        eq(bankAccounts.id, bankAccountId),
        eq(bankAccounts.organizationId, access.organizationId),
        eq(bankAccounts.entityId, entityId),
        eq(bankAccounts.currency, 'NGN'),
        isNull(bankAccounts.archivedAt),
      ),
    )
  if (!bank) throw bankAccountNotFound()
  const label = bankAccountLabel(bank)
  const ledgerAccountId = await mappedAccount(db, entityId, 'bank_account', bank.id, () =>
    bankNotMapped(label),
  )
  return { id: bank.id, label, ledgerAccountId }
}
