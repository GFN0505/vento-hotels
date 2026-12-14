// Corporate accounts: create, edit, credit and terms, archive and restore (spec: "Corporate
// accounts"). Group-level master data. The account number comes from the group's counter (upserted,
// so its row lock queues two creates: CL-0001, CL-0002 in order, never given twice). Changes lock the
// account row FOR NO KEY UPDATE (lock 2e, as settlements and receipts take it; foreign keys only take
// KEY SHARE, so bookings and folios that point at it don't wait). Every write is audited in its
// transaction, with the contact phone and billing email masked (NDPA).
import {
  type AccountDetail,
  type CreateAccountInput,
  createAccountSchema,
  dec,
  formatAccountNumber,
  maskEmail,
  maskPhone,
  type SetCreditInput,
  setCreditSchema,
  tinDigits,
  toAmount,
  type UpdateAccountInput,
  updateAccountSchema,
} from '@vento/shared'
import { and, count, desc, eq, inArray, isNull, ne, or, type SQL, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { loadLedgers } from '../city-ledger/balances.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { corporateAccountCounters, corporateAccounts } from '../db/schema/corporate.ts'
import { folios } from '../db/schema/folios.ts'
import { auditEvents } from '../db/schema/governance.ts'
import { reservations, stays } from '../db/schema/reservations.ts'
import { travelAgents } from '../db/schema/travel-agents.ts'
import type { MoneyDb, Reader, Tx } from '../folios/context.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import {
  accountBillsAgents,
  accountChanged,
  accountHasBalance,
  accountHasBookings,
  accountHasOpenFolios,
  accountIsArchived,
  accountNameTaken,
  accountNotFound,
  accountTinTaken,
  CREDIT_ONLY,
  MANAGE_ONLY,
  noPermission,
  tinNeededForCredit,
  tinRequiredForCredit,
} from './errors.ts'
import { accountDetail } from './read.ts'
import { groupHotels, viewOf, visibleAccountIds } from './scope.ts'

type Account = typeof corporateAccounts.$inferSelect

function requireManage(access: Access): void {
  requireFeature(access, 'front_desk')
  // Refused in a PIN session (tenancy/access.ts): setup work needs a personal sign-in.
  if (!can(access, 'corporate.manage')) throw noPermission(MANAGE_ONLY)
}

// Credit limits are group-wide, so whoever sets one works at every hotel.
function requireCredit(access: Access): void {
  requireFeature(access, 'front_desk')
  if (!can(access, 'corporate.credit') || !access.allProperties) throw noPermission(CREDIT_ONLY)
}

// The fields as audit events keep them: contact phone and billing email masked.
const DETAIL_FIELDS = [
  'name',
  'tin',
  'rcNumber',
  'billingAddress',
  'contactName',
  'contactPhone',
  'billingEmail',
  'paysFor',
] as const
type DetailField = (typeof DETAIL_FIELDS)[number]

function forAudit(field: DetailField, value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  if (field === 'contactPhone') return maskPhone(value)
  if (field === 'billingEmail') return maskEmail(value)
  return value
}

function auditedFields(fields: Partial<Record<DetailField, string | null | undefined>>) {
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key, forAudit(key as DetailField, value)]),
  )
}

// --- Uniqueness ---------------------------------------------------------------------------------------

// Names are unique among active accounts whatever the capitals (archived names are free again);
// TINs among all of them, by their digits.
async function requireUnique(
  db: Reader,
  access: Access,
  fields: { name?: string | undefined; tin?: string | null | undefined },
  exceptId?: string,
): Promise<void> {
  const checks: SQL[] = []
  if (fields.name) {
    checks.push(
      and(
        sql`lower(${corporateAccounts.name}) = lower(${fields.name})`,
        isNull(corporateAccounts.archivedAt),
      ) as SQL,
    )
  }
  if (fields.tin) {
    checks.push(
      sql`regexp_replace(${corporateAccounts.tin}, '[^0-9]', '', 'g') = ${tinDigits(fields.tin)}`,
    )
  }
  if (checks.length === 0) return
  const clashes = await db
    .select({
      id: corporateAccounts.id,
      name: corporateAccounts.name,
      number: corporateAccounts.number,
      tin: corporateAccounts.tin,
      archivedAt: corporateAccounts.archivedAt,
    })
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.organizationId, access.organizationId),
        exceptId ? ne(corporateAccounts.id, exceptId) : undefined,
        or(...checks),
      ),
    )
  const view = (c: (typeof clashes)[number]) => ({
    id: c.id,
    name: c.name,
    number: formatAccountNumber(c.number),
  })
  const byName = clashes.find(
    (c) => fields.name && !c.archivedAt && c.name.toLowerCase() === fields.name.toLowerCase(),
  )
  if (byName) throw accountNameTaken(view(byName))
  const byTin = clashes.find(
    (c) => fields.tin && c.tin && tinDigits(c.tin) === tinDigits(fields.tin),
  )
  if (byTin) throw accountTinTaken(view(byTin))
}

// A lost race on the unique indexes: explain it as the pre-check would.
async function explainClash(
  db: Reader,
  access: Access,
  error: unknown,
  fields: { name?: string | undefined; tin?: string | null | undefined },
  exceptId?: string,
): Promise<never> {
  if (isUniqueViolation(error)) await requireUnique(db, access, fields, exceptId)
  throw error
}

// --- Locking ----------------------------------------------------------------------------------------

// The account row, lock 2e, if the caller may see it; anything else is not found.
async function lockAccount(tx: Tx, access: Access, accountId: string): Promise<Account> {
  const [row] = await tx
    .select()
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.id, accountId),
        eq(corporateAccounts.organizationId, access.organizationId),
      ),
    )
    .for('no key update')
  if (!row) throw accountNotFound()
  const view = await viewOf(tx, access, undefined)
  if (!(await visibleAccountIds(tx, access, view, [row.id])).has(row.id)) throw accountNotFound()
  return row
}

const ACCOUNT_ACTIONS = [
  'corporate_account.created',
  'corporate_account.changed',
  'corporate_account.credit_changed',
  'corporate_account.archived',
  'corporate_account.restored',
]

async function staleAccount(tx: Tx, access: Access, row: Account) {
  const [event] = await tx
    .select({ name: auditEvents.actorName, at: auditEvents.createdAt })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, access.organizationId),
        eq(auditEvents.entityType, 'corporate_account'),
        eq(auditEvents.entityId, row.id),
        inArray(auditEvents.action, ACCOUNT_ACTIONS),
      ),
    )
    .orderBy(desc(auditEvents.createdAt))
    .limit(1)
  return accountChanged(
    row.name,
    event ? { name: event.name?.split(' ')[0] ?? 'Someone', at: event.at } : null,
  )
}

const at = (accountId: string) => ({ entityType: 'corporate_account', entityId: accountId })

// --- Create ------------------------------------------------------------------------------------------

// The next account number: the counter row is upserted, so it stays locked until commit and a
// second create waits for it (numbers in order; a create that fails rolls its number back).
async function takeAccountNumber(tx: Tx, organizationId: string): Promise<number> {
  const [row] = await tx
    .insert(corporateAccountCounters)
    .values({ organizationId, nextNumber: 2 })
    .onConflictDoUpdate({
      target: corporateAccountCounters.organizationId,
      set: {
        nextNumber: sql`${corporateAccountCounters.nextNumber} + 1`,
        updatedAt: new Date(),
      },
    })
    .returning({ next: corporateAccountCounters.nextNumber })
  return (row?.next ?? 2) - 1
}

// The insert, number and audit event, inside the caller's transaction (brick 17's import calls it
// in a savepoint per row).
export async function createAccountInTx(
  tx: Tx,
  access: Access,
  input: ReturnType<typeof createAccountSchema.parse>,
): Promise<{ id: string; number: number }> {
  await requireUnique(tx, access, input)
  const number = await takeAccountNumber(tx, access.organizationId)
  const [row] = await tx
    .insert(corporateAccounts)
    .values({
      organizationId: access.organizationId,
      number,
      name: input.name,
      tin: input.tin ?? null,
      rcNumber: input.rcNumber ?? null,
      billingAddress: input.billingAddress ?? null,
      contactName: input.contactName ?? null,
      contactPhone: input.contactPhone ?? null,
      billingEmail: input.billingEmail ?? null,
      paysFor: input.paysFor,
    })
    .returning({ id: corporateAccounts.id })
  if (!row) throw new Error('account insert returned nothing')
  await recordAudit(tx, access, {
    action: 'corporate_account.created',
    ...at(row.id),
    after: {
      number: formatAccountNumber(number),
      ...auditedFields({
        name: input.name,
        tin: input.tin,
        rcNumber: input.rcNumber,
        billingAddress: input.billingAddress,
        contactName: input.contactName,
        contactPhone: input.contactPhone,
        billingEmail: input.billingEmail,
        paysFor: input.paysFor,
      }),
      creditLimit: '0.00',
      paymentTermsDays: 30,
    },
  })
  return { id: row.id, number }
}

export async function createAccount(
  db: MoneyDb,
  access: Access,
  raw: CreateAccountInput,
): Promise<AccountDetail> {
  requireManage(access)
  const input = createAccountSchema.parse(raw)
  try {
    return await db.transaction(async (tx) => {
      const made = await createAccountInTx(tx, access, input)
      return accountDetail(tx, access, { accountId: made.id })
    })
  } catch (error) {
    return explainClash(db, access, error, input)
  }
}

// --- Update -------------------------------------------------------------------------------------------

export async function updateAccount(
  db: MoneyDb,
  access: Access,
  raw: UpdateAccountInput,
): Promise<AccountDetail> {
  requireManage(access)
  const input = updateAccountSchema.parse(raw)
  const changed: Partial<Pick<Account, DetailField>> = {}
  try {
    return await db.transaction(async (tx) => {
      const row = await lockAccount(tx, access, input.accountId)
      if (row.archivedAt) throw accountIsArchived(row.name)
      if (row.version !== input.version) throw await staleAccount(tx, access, row)
      const before: Partial<Pick<Account, DetailField>> = {}
      for (const field of DETAIL_FIELDS) {
        const value = input[field]
        if (value === undefined || value === row[field]) continue
        // Each field keeps its own type; the loop only copies like for like.
        Object.assign(before, { [field]: row[field] })
        Object.assign(changed, { [field]: value })
      }
      if (Object.keys(changed).length === 0) return accountDetail(tx, access, { accountId: row.id })
      if ('tin' in changed && !changed.tin && dec(row.creditLimit).greaterThan(0)) {
        throw tinNeededForCredit(row.name)
      }
      await requireUnique(
        tx,
        access,
        { name: changed.name ?? undefined, tin: changed.tin ?? undefined },
        row.id,
      )
      await tx
        .update(corporateAccounts)
        .set({ ...changed, version: row.version + 1, updatedAt: new Date() })
        .where(eq(corporateAccounts.id, row.id))
      await recordAudit(tx, access, {
        action: 'corporate_account.changed',
        ...at(row.id),
        before: auditedFields(before),
        after: {
          ...auditedFields(changed),
          fields: Object.keys(changed),
          name: changed.name ?? row.name,
          number: formatAccountNumber(row.number),
          // Pays for applies to new bookings only: booked stays keep their routing.
          ...('paysFor' in changed ? { newBookingsOnly: true } : {}),
        },
      })
      return accountDetail(tx, access, { accountId: row.id })
    })
  } catch (error) {
    return explainClash(
      db,
      access,
      error,
      { name: changed.name ?? undefined, tin: changed.tin ?? undefined },
      input.accountId,
    )
  }
}

// --- Credit and terms ---------------------------------------------------------------------------------

export async function setCredit(
  db: MoneyDb,
  access: Access,
  raw: SetCreditInput,
): Promise<AccountDetail> {
  requireCredit(access)
  const input = setCreditSchema.parse(raw)
  return db.transaction(async (tx) => {
    await setCreditInTx(tx, access, input)
    return accountDetail(tx, access, { accountId: input.accountId })
  })
}

// The rules, update and audit event, inside the caller's transaction (brick 17's import too).
export async function setCreditInTx(
  tx: Tx,
  access: Access,
  input: ReturnType<typeof setCreditSchema.parse>,
): Promise<void> {
  const row = await lockAccount(tx, access, input.accountId)
  if (row.archivedAt) throw accountIsArchived(row.name)
  if (row.version !== input.version) throw await staleAccount(tx, access, row)
  const limit = toAmount(input.creditLimit)
  if (dec(limit).greaterThan(0) && !row.tin) throw tinRequiredForCredit(row.name)
  const before = {
    creditLimit: toAmount(row.creditLimit),
    paymentTermsDays: row.paymentTermsDays,
  }
  if (before.creditLimit === limit && before.paymentTermsDays === input.paymentTermsDays) return
  await tx
    .update(corporateAccounts)
    .set({
      creditLimit: limit,
      paymentTermsDays: input.paymentTermsDays,
      version: row.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(corporateAccounts.id, row.id))
  // An exception for the owner's report (setup changed) when any hotel of the group is live, on
  // the live hotels' business date.
  const live = (await groupHotels(tx, access.organizationId)).filter((hotel) => hotel.live)
  const businessDate =
    live
      .map((hotel) => hotel.businessDate)
      .sort()
      .at(-1) ?? null
  await recordAudit(tx, access, {
    action: 'corporate_account.credit_changed',
    ...at(row.id),
    businessDate,
    reason: input.reason,
    before,
    after: {
      name: row.name,
      number: formatAccountNumber(row.number),
      creditLimit: limit,
      paymentTermsDays: input.paymentTermsDays,
      exception: 'setup_changed',
      liveProperty: live.length > 0,
      liveProperties: live.map(({ id, name }) => ({ id, name })),
    },
  })
}

// --- Archive and restore -----------------------------------------------------------------------------

// Archiving is refused while the account owes or is owed anything with any company, has a guest in
// house (an open company folio, or a stay in house billed to it) or a booking still to come.
async function requireArchivable(tx: Tx, access: Access, row: Account): Promise<void> {
  const ledgers = (await loadLedgers(tx, access.organizationId, [row.id])).get(row.id)
  const balances = [...(ledgers?.values() ?? [])].map((ledger) => dec(ledger.allocation.balance))
  if (balances.some((balance) => !balance.isZero())) {
    const owed = balances.filter((b) => b.greaterThan(0)).reduce((sum, b) => sum.plus(b), dec('0'))
    const credit = balances.filter((b) => b.lessThan(0)).reduce((sum, b) => sum.plus(b), dec('0'))
    throw accountHasBalance(row.name, toAmount(owed.greaterThan(0) ? owed : credit))
  }
  const [open] = await tx
    .select({ value: count() })
    .from(folios)
    .where(
      and(
        eq(folios.organizationId, access.organizationId),
        eq(folios.corporateAccountId, row.id),
        eq(folios.status, 'open'),
      ),
    )
  const [inHouse] = await tx
    .select({ value: count() })
    .from(stays)
    .where(
      and(
        eq(stays.organizationId, access.organizationId),
        eq(stays.billToAccountId, row.id),
        eq(stays.status, 'checked_in'),
      ),
    )
  if ((open?.value ?? 0) > 0 || (inHouse?.value ?? 0) > 0) throw accountHasOpenFolios(row.name)
  const [booked] = await tx
    .select({ value: count() })
    .from(reservations)
    .where(
      and(
        eq(reservations.organizationId, access.organizationId),
        eq(reservations.corporateAccountId, row.id),
        eq(reservations.status, 'confirmed'),
      ),
    )
  if ((booked?.value ?? 0) > 0) throw accountHasBookings(row.name, booked?.value ?? 0)
  // An agent's bookings bill here: archived, they'd be refused at booking with no clue why.
  const agents = await tx
    .select({ name: travelAgents.name })
    .from(travelAgents)
    .where(
      and(
        eq(travelAgents.organizationId, access.organizationId),
        eq(travelAgents.billsToAccountId, row.id),
        isNull(travelAgents.archivedAt),
      ),
    )
    .orderBy(travelAgents.name)
  if (agents.length)
    throw accountBillsAgents(
      row.name,
      agents.map((a) => a.name),
    )
}

export async function archiveAccount(
  db: MoneyDb,
  access: Access,
  input: { accountId: string; reason: string },
): Promise<AccountDetail> {
  requireManage(access)
  return db.transaction(async (tx) => {
    const row = await lockAccount(tx, access, input.accountId)
    if (row.archivedAt) return accountDetail(tx, access, { accountId: row.id })
    await requireArchivable(tx, access, row)
    await tx
      .update(corporateAccounts)
      .set({ archivedAt: new Date(), version: row.version + 1, updatedAt: new Date() })
      .where(eq(corporateAccounts.id, row.id))
    await recordAudit(tx, access, {
      action: 'corporate_account.archived',
      ...at(row.id),
      reason: input.reason,
      before: { archived: false },
      after: { archived: true, name: row.name, number: formatAccountNumber(row.number) },
    })
    return accountDetail(tx, access, { accountId: row.id })
  })
}

export async function restoreAccount(
  db: MoneyDb,
  access: Access,
  input: { accountId: string; reason: string },
): Promise<AccountDetail> {
  requireManage(access)
  try {
    return await db.transaction(async (tx) => {
      const row = await lockAccount(tx, access, input.accountId)
      if (!row.archivedAt) return accountDetail(tx, access, { accountId: row.id })
      // Another active account may have taken the name meanwhile.
      await requireUnique(tx, access, { name: row.name }, row.id)
      await tx
        .update(corporateAccounts)
        .set({ archivedAt: null, version: row.version + 1, updatedAt: new Date() })
        .where(eq(corporateAccounts.id, row.id))
      await recordAudit(tx, access, {
        action: 'corporate_account.restored',
        ...at(row.id),
        reason: input.reason,
        before: { archived: true },
        after: { archived: false, name: row.name, number: formatAccountNumber(row.number) },
      })
      return accountDetail(tx, access, { accountId: row.id })
    })
  } catch (error) {
    const [row] = await db
      .select({ name: corporateAccounts.name })
      .from(corporateAccounts)
      .where(
        and(
          eq(corporateAccounts.id, input.accountId),
          eq(corporateAccounts.organizationId, access.organizationId),
        ),
      )
    return explainClash(db, access, error, { name: row?.name }, input.accountId)
  }
}
