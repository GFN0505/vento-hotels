// Chart of accounts (spec: "Account"): per company, a 4-digit number unique in the company, a name
// unique among its active accounts, a type and an optional department. Archived, never deleted; a
// system account (Suspense, the control accounts, retained earnings) is never archived or retyped;
// an account with journal lines keeps its type; an account items are mapped to isn't archived.
import {
  type CreateLedgerAccountInput,
  type LedgerAccount,
  type ListLedgerAccountsInput,
  listLedgerAccountsSchema,
  type Page,
  pageOffset,
  toPage,
  type UpdateLedgerAccountInput,
} from '@vento/shared'
import { and, asc, count, eq, ilike, isNotNull, isNull, or, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { ledgerAccounts, ledgerJournalLines, ledgerMappings } from '../db/schema/ledger.ts'
import type { Access } from '../tenancy/access.ts'
import { ensureChart } from './chart.ts'
import { holdLedger, loadCompany, requireLedger } from './context.ts'
import {
  accountArchived,
  accountChanged,
  accountHasLines,
  accountMapped,
  accountNameTaken,
  accountNotFound,
  accountNumberTaken,
  accountSystem,
  SETUP_ONLY,
} from './errors.ts'

type Row = typeof ledgerAccounts.$inferSelect

export const accountLabel = (row: Pick<Row, 'number' | 'name'>) => `${row.number} ${row.name}`

// Written out in full: inside a subquery a bare column would resolve to the inner table.
const linesOf = sql<boolean>`exists (select 1 from ledger_journal_lines l where l.account_id = "ledger_accounts"."id")`
const mappedOf = sql<number>`(select count(*)::int from ledger_mappings m where m.account_id = "ledger_accounts"."id")`

function viewOf(row: Row, extra: { hasLines: boolean; mapped: number }): LedgerAccount {
  return {
    id: row.id,
    entityId: row.entityId,
    number: row.number,
    name: row.name,
    type: row.type,
    department: row.department,
    role: row.role,
    archived: row.archivedAt !== null,
    hasLines: extra.hasLines,
    mapped: extra.mapped,
    version: row.version,
  }
}

async function oneView(db: Pick<Database, 'select'>, id: string): Promise<LedgerAccount> {
  const [row] = await db
    .select({ row: ledgerAccounts, hasLines: linesOf, mapped: mappedOf })
    .from(ledgerAccounts)
    .where(eq(ledgerAccounts.id, id))
  if (!row) throw accountNotFound()
  return viewOf(row.row, row)
}

export async function listAccounts(
  db: Database,
  access: Access,
  raw: ListLedgerAccountsInput,
): Promise<Page<LedgerAccount>> {
  const input = listLedgerAccountsSchema.parse(raw)
  requireLedger(access)
  const company = await loadCompany(db, access, input.entityId)
  await ensureChart(db, access.organizationId, company)
  const q = input.q?.trim()
  const where = and(
    eq(ledgerAccounts.organizationId, access.organizationId),
    eq(ledgerAccounts.entityId, company.id),
    input.segment === 'archived'
      ? isNotNull(ledgerAccounts.archivedAt)
      : isNull(ledgerAccounts.archivedAt),
    q ? or(ilike(ledgerAccounts.name, `%${q}%`), ilike(ledgerAccounts.number, `${q}%`)) : undefined,
  )
  const [rows, [total]] = await Promise.all([
    db
      .select({ row: ledgerAccounts, hasLines: linesOf, mapped: mappedOf })
      .from(ledgerAccounts)
      .where(where)
      .orderBy(asc(ledgerAccounts.number))
      .limit(input.pageSize)
      .offset(pageOffset(input)),
    db.select({ n: count() }).from(ledgerAccounts).where(where),
  ])
  return toPage(
    rows.map((r) => viewOf(r.row, r)),
    total?.n ?? 0,
    input,
  )
}

// The account named, in the member's organization and a company they can read.
export async function loadAccount(db: Pick<Database, 'select'>, access: Access, id: string) {
  const [row] = await db
    .select()
    .from(ledgerAccounts)
    .where(and(eq(ledgerAccounts.id, id), eq(ledgerAccounts.organizationId, access.organizationId)))
  if (!row) throw accountNotFound()
  const company = await loadCompany(db, access, row.entityId)
  return { row, company }
}

function rethrow(error: unknown, fields: { number?: string; name: string }): never {
  if (isUniqueViolation(error)) {
    const constraint = violatedConstraint(error)
    if (constraint === 'ledger_accounts_number_unique' && fields.number) {
      throw accountNumberTaken(fields.number)
    }
    if (constraint === 'ledger_accounts_active_name_unique') throw accountNameTaken(fields.name)
  }
  throw error
}

export async function createAccount(
  db: Database,
  access: Access,
  input: CreateLedgerAccountInput,
): Promise<LedgerAccount> {
  requireLedger(access, 'ledger.setup', SETUP_ONLY)
  const company = await loadCompany(db, access, input.entityId)
  await ensureChart(db, access.organizationId, company)
  const fields = {
    number: input.number.trim(),
    name: input.name.trim(),
    type: input.type,
    department: input.department ?? null,
  }
  try {
    const id = await db.transaction(async (tx) => {
      await holdLedger(tx, company.id)
      const [made] = await tx
        .insert(ledgerAccounts)
        .values({ organizationId: access.organizationId, entityId: company.id, ...fields })
        .returning()
      if (!made) throw accountNotFound()
      await recordAudit(tx, access, {
        action: 'ledger_account.created',
        entityType: 'ledger_account',
        entityId: made.id,
        after: { ...fields, entityId: company.id, companyName: company.name },
      })
      return made.id
    })
    return oneView(db, id)
  } catch (error) {
    rethrow(error, fields)
  }
}

export async function updateAccount(
  db: Database,
  access: Access,
  input: UpdateLedgerAccountInput,
): Promise<LedgerAccount> {
  requireLedger(access, 'ledger.setup', SETUP_ONLY)
  const { row } = await loadAccount(db, access, input.id)
  const fields = {
    name: input.name.trim(),
    type: input.type,
    department: input.department ?? null,
  }
  try {
    await db.transaction(async (tx) => {
      await holdLedger(tx, row.entityId)
      const [current] = await tx
        .select()
        .from(ledgerAccounts)
        .where(eq(ledgerAccounts.id, row.id))
        .for('update')
      if (!current) throw accountNotFound()
      if (current.version !== input.version) throw accountChanged('Someone', current.updatedAt)
      if (current.archivedAt) throw accountArchived(accountLabel(current))
      if (fields.type !== current.type) {
        if (current.role) throw accountSystem(accountLabel(current), 'retyped')
        const [used] = await tx
          .select({ n: count() })
          .from(ledgerJournalLines)
          .where(eq(ledgerJournalLines.accountId, current.id))
        if ((used?.n ?? 0) > 0) throw accountHasLines(accountLabel(current))
      }
      await tx
        .update(ledgerAccounts)
        .set({ ...fields, version: current.version + 1, updatedAt: new Date() })
        .where(eq(ledgerAccounts.id, current.id))
      await recordAudit(tx, access, {
        action: 'ledger_account.updated',
        entityType: 'ledger_account',
        entityId: current.id,
        before: {
          number: current.number,
          name: current.name,
          type: current.type,
          department: current.department,
        },
        after: { number: current.number, ...fields },
      })
    })
  } catch (error) {
    rethrow(error, fields)
  }
  return oneView(db, row.id)
}

export async function archiveAccount(
  db: Database,
  access: Access,
  input: { id: string; version: number },
): Promise<LedgerAccount> {
  requireLedger(access, 'ledger.setup', SETUP_ONLY)
  const { row } = await loadAccount(db, access, input.id)
  await db.transaction(async (tx) => {
    await holdLedger(tx, row.entityId)
    const [current] = await tx
      .select()
      .from(ledgerAccounts)
      .where(eq(ledgerAccounts.id, row.id))
      .for('update')
    if (!current) throw accountNotFound()
    if (current.archivedAt) return
    if (current.version !== input.version) throw accountChanged('Someone', current.updatedAt)
    if (current.role) throw accountSystem(accountLabel(current), 'archived')
    const [mapped] = await tx
      .select({ n: count() })
      .from(ledgerMappings)
      .where(eq(ledgerMappings.accountId, current.id))
    if ((mapped?.n ?? 0) > 0) throw accountMapped(accountLabel(current), mapped?.n ?? 0)
    const now = new Date()
    await tx
      .update(ledgerAccounts)
      .set({ archivedAt: now, version: current.version + 1, updatedAt: now })
      .where(eq(ledgerAccounts.id, current.id))
    await recordAudit(tx, access, {
      action: 'ledger_account.archived',
      entityType: 'ledger_account',
      entityId: current.id,
      before: { archived: false },
      after: { archived: true, number: current.number, name: current.name },
    })
  })
  return oneView(db, row.id)
}
