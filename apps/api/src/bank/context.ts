// What every bank procedure does first (spec: "Permissions", "Property scoping"): the finance switch,
// a personal sign-in (refused in a PIN session), `bank.reconcile`; then the bank account: in the
// member's organization (else "not found") and its company's every active hotel within their access
// (the ledger's rule: the reconciliation reads the company's ledger). The account's ledger account
// comes from the company's mapping (brick 1).
import { bankAccountLabel } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { bankAccounts } from '../db/schema/finance.ts'
import { ledgerAccounts, ledgerMappings } from '../db/schema/ledger.ts'
import { type Company, companyById, worksAtEvery } from '../ledger/context.ts'
import { shortAccount } from '../matching/pool.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import { accountNotFound, companyAccess, noPermission, personalSignIn } from './errors.ts'

export type Reader = Pick<Database, 'select' | 'execute'>
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

export function requireBank(access: Access): void {
  requireFeature(access, 'finance')
  if (access.deviceId) throw personalSignIn()
  if (!can(access, 'bank.reconcile')) throw noPermission()
}

export type BankAccount = {
  id: string
  label: string
  short: string
  currency: string
  accountNumber: string
  company: Company
  // The mapped ledger account, active; null when not mapped.
  ledgerAccountId: string | null
  ledgerAccountLabel: string | null
}

export async function ledgerAccountOf(
  db: Pick<Database, 'select'>,
  entityId: string,
  bankAccountId: string,
): Promise<{ id: string; label: string } | null> {
  const [row] = await db
    .select({
      id: ledgerAccounts.id,
      number: ledgerAccounts.number,
      name: ledgerAccounts.name,
      archivedAt: ledgerAccounts.archivedAt,
    })
    .from(ledgerMappings)
    .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerMappings.accountId))
    .where(
      and(
        eq(ledgerMappings.entityId, entityId),
        eq(ledgerMappings.kind, 'bank_account'),
        eq(ledgerMappings.key, bankAccountId),
      ),
    )
  if (!row || row.archivedAt) return null
  return { id: row.id, label: `${row.number} ${row.name}` }
}

// The account, readable by this member: another group's id is "not found"; a company with a hotel
// outside their access is refused in words.
export async function loadAccount(
  db: Pick<Database, 'select'>,
  access: Access,
  bankAccountId: string,
): Promise<BankAccount> {
  const [row] = await db
    .select()
    .from(bankAccounts)
    .where(
      and(
        eq(bankAccounts.id, bankAccountId),
        eq(bankAccounts.organizationId, access.organizationId),
      ),
    )
  if (!row) throw accountNotFound()
  const company = await companyById(db, access.organizationId, row.entityId)
  if (!company) throw accountNotFound()
  if (!worksAtEvery(access, company)) throw companyAccess(company.name)
  const ledger = await ledgerAccountOf(db, company.id, row.id)
  return {
    id: row.id,
    label: bankAccountLabel(row),
    short: shortAccount(row.bankName, row.accountNumber.slice(-4)),
    currency: row.currency,
    accountNumber: row.accountNumber,
    company,
    ledgerAccountId: ledger?.id ?? null,
    ledgerAccountLabel: ledger?.label ?? null,
  }
}

// Bank accounts of a company the member can reconcile, by id (for the Money out list and the
// owner's report): those whose company's every hotel is within their access.
export async function reconcilableAccounts(
  db: Reader,
  access: Access,
  ids: readonly string[],
): Promise<Map<string, { entityId: string; companyName: string }>> {
  if (ids.length === 0) return new Map()
  const rows = await db
    .execute<{ id: string; entity_id: string; company: string; hotels: string[] }>(sql`
      select a.id, a.entity_id, e.name as company,
        coalesce(array_agg(p.id::text) filter (where p.id is not null), '{}') as hotels
      from bank_accounts a
      join entities e on e.id = a.entity_id
      left join properties p on p.entity_id = a.entity_id and p.archived_at is null
      where a.organization_id = ${access.organizationId}::uuid
        and a.id in (${sql.join(
          ids.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})
      group by a.id, a.entity_id, e.name`)
    .then((r) => r.rows)
  return new Map(
    rows
      .filter(
        (row) =>
          row.hotels.length > 0 &&
          (access.allProperties || row.hotels.every((h) => access.propertyIds.includes(h))),
      )
      .map((row) => [row.id, { entityId: row.entity_id, companyName: row.company }]),
  )
}
