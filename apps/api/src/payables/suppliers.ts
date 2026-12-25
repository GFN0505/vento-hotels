// Suppliers (spec: "Supplier", "Supplier bank change"): group-wide master data, kept by finance, the
// GM and the storekeeper (`supplier.manage`), read by whoever enters or pays bills. Archived and
// restored with a reason, never deleted. Changing the bank or account number of a supplier that has
// any bill is a `setup_changed` exception (masked to the last 4 digits) and an email to the group's
// owners, sent after the change commits through the queued email provider.
import {
  bankAccountLabel,
  type ListSuppliersInput,
  listSuppliersSchema,
  maskPhone,
  pageOffset,
  SUPPLIER_READERS,
  type Supplier,
  type SupplierFields,
  type SupplierList,
  toAmount,
  toPage,
  type UpdateSupplierInput,
  updateSupplierSchema,
} from '@vento/shared'
import { and, asc, count, eq, ilike, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import { type AuditEvent, recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { members, users } from '../db/schema/auth.ts'
import { bills, suppliers } from '../db/schema/payables.ts'
import { securityAlert } from '../email/vento.ts'
import { groupHotels } from '../finance/context.ts'
import { logger } from '../observability/log.ts'
import { takeReveal } from '../privacy/reveal-limit.ts'
import type { EmailProvider } from '../providers/email.ts'
import { type Access, can, scopeToProperties } from '../tenancy/access.ts'
import { requirePayables, type Tx } from './context.ts'
import {
  accountNumberNeeded,
  noPermission,
  SHOW_BANK_ONLY,
  SUPPLIERS_ONLY,
  supplierArchived,
  supplierChanged,
  supplierNameTaken,
  supplierNotFound,
} from './errors.ts'
import { openOf } from './sql.ts'

type Row = typeof suppliers.$inferSelect
export type SupplierDeps = { db: Database; email: EmailProvider; webOrigin?: string }

const likeOf = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

const requireRead = (access: Access) => requirePayables(access, SUPPLIER_READERS, SUPPLIERS_ONLY)
const requireManage = (access: Access) =>
  requirePayables(access, ['supplier.manage'], SUPPLIERS_ONLY)

// What is still owed to each supplier on approved bills at the hotels the reader works at.
async function owedOf(db: Pick<Database, 'select'>, access: Access, ids: string[]) {
  if (ids.length === 0) return new Map<string, { owed: string; openBills: number }>()
  const rows = await db
    .select({
      supplierId: bills.supplierId,
      owed: sql<string>`coalesce(sum(${openOf}), 0)::text`,
      openBills: sql<number>`count(*) filter (where ${openOf} > 0)::int`,
    })
    .from(bills)
    .where(
      and(
        eq(bills.organizationId, access.organizationId),
        inArray(bills.supplierId, ids),
        inArray(bills.status, ['approved', 'part_paid']),
        scopeToProperties(access, bills.propertyId),
      ),
    )
    .groupBy(bills.supplierId)
  return new Map(
    rows.map((r) => [r.supplierId, { owed: toAmount(r.owed), openBills: Number(r.openBills) }]),
  )
}

function toView(row: Row, owed?: { owed: string; openBills: number }): Supplier {
  return {
    id: row.id,
    name: row.name,
    tin: row.tin,
    rcNumber: row.rcNumber,
    contactName: row.contactName,
    // Masked (privacy gaps); suppliers.reveal shows them in full, audited.
    maskedPhone: row.phone ? maskPhone(row.phone) : null,
    email: row.email,
    address: row.address,
    bankName: row.bankName,
    accountLast4: row.accountNumber ? row.accountNumber.slice(-4) : null,
    accountName: row.accountName,
    whtCategory: row.whtCategory,
    payeeType: row.payeeType,
    archived: row.archivedAt !== null,
    archiveReason: row.archiveReason,
    version: row.version,
    owed: owed?.owed ?? '0.00',
    openBills: owed?.openBills ?? 0,
  }
}

export async function listSuppliers(
  db: Database,
  access: Access,
  raw: ListSuppliersInput,
): Promise<SupplierList> {
  requireRead(access)
  const input = listSuppliersSchema.parse(raw)
  const where = and(
    eq(suppliers.organizationId, access.organizationId),
    input.segment === 'archived' ? isNotNull(suppliers.archivedAt) : isNull(suppliers.archivedAt),
    input.q ? ilike(suppliers.name, likeOf(input.q)) : undefined,
  )
  const [rows, [total], [any]] = await Promise.all([
    db
      .select()
      .from(suppliers)
      .where(where)
      .orderBy(asc(sql`lower(${suppliers.name})`), asc(suppliers.id))
      .limit(input.pageSize)
      .offset(pageOffset(input)),
    db.select({ n: count() }).from(suppliers).where(where),
    db
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(eq(suppliers.organizationId, access.organizationId))
      .limit(1),
  ])
  const owed = await owedOf(
    db,
    access,
    rows.map((r) => r.id),
  )
  return {
    ...toPage(
      rows.map((r) => toView(r, owed.get(r.id))),
      total?.n ?? 0,
      input,
    ),
    none: !any,
    can: { manage: can(access, 'supplier.manage'), showBank: canShowBank(access) },
  }
}

async function findRow(db: Pick<Database, 'select'>, access: Access, id: string) {
  const [row] = await db
    .select()
    .from(suppliers)
    .where(and(eq(suppliers.id, id), eq(suppliers.organizationId, access.organizationId)))
  if (!row) throw supplierNotFound()
  return row
}

async function lockRow(tx: Tx, access: Access, id: string) {
  const [row] = await tx
    .select()
    .from(suppliers)
    .where(and(eq(suppliers.id, id), eq(suppliers.organizationId, access.organizationId)))
    .for('update')
  if (!row) throw supplierNotFound()
  return row
}

export async function getSupplier(db: Database, access: Access, id: string): Promise<Supplier> {
  requireRead(access)
  const row = await findRow(db, access, id)
  return toView(row, (await owedOf(db, access, [row.id])).get(row.id))
}

// Show (privacy gaps): a supplier's whole phone, for anyone who reads suppliers, or account
// number, for whoever pays bills or sets up finance (`bill.pay`, `finance.setup`). Each look is
// audited with the masked value only and never cached.
const canShowBank = (access: Access): boolean =>
  can(access, 'bill.pay') || can(access, 'finance.setup')

export async function revealSupplier(
  db: Pick<Database, 'select' | 'insert' | 'delete'>,
  access: Access,
  input: { supplierId: string; which: 'phone' | 'account' },
  resHeaders?: Headers,
): Promise<{ value: string }> {
  requireRead(access)
  if (input.which === 'account' && !canShowBank(access)) throw noPermission(SHOW_BANK_ONLY)
  // Counted after the permission check: a refused permission doesn't use up a try.
  await takeReveal(db, access)
  const row = await findRow(db, access, input.supplierId)
  const value = input.which === 'phone' ? row.phone : row.accountNumber
  if (!value) throw supplierNotFound()
  await recordAudit(db, access, {
    action: input.which === 'phone' ? 'supplier.phone_viewed' : 'supplier.bank_viewed',
    entityType: 'supplier',
    entityId: row.id,
    after:
      input.which === 'phone'
        ? { name: row.name, phone: maskPhone(value) }
        : { name: row.name, bankName: row.bankName, last4: value.slice(-4) },
  })
  resHeaders?.set('cache-control', 'no-store')
  return { value }
}

// The supplier an active bill or expense may name (archived ones can't be picked).
export async function activeSupplier(db: Pick<Database, 'select'>, access: Access, id: string) {
  const row = await findRow(db, access, id)
  if (row.archivedAt) throw supplierArchived(row.name)
  return row
}

const fieldsOf = (input: SupplierFields) => ({
  name: input.name,
  tin: input.tin ?? null,
  rcNumber: input.rcNumber ?? null,
  contactName: input.contactName ?? null,
  phone: input.phone ?? null,
  email: input.email ?? null,
  address: input.address ?? null,
  bankName: input.bankName ?? null,
  accountNumber: input.accountNumber ?? null,
  accountName: input.accountName ?? null,
  whtCategory: input.whtCategory,
  payeeType: input.payeeType,
})

const fieldsOfRow = (row: Row): ReturnType<typeof fieldsOf> => ({
  name: row.name,
  tin: row.tin,
  rcNumber: row.rcNumber,
  contactName: row.contactName,
  phone: row.phone,
  email: row.email,
  address: row.address,
  bankName: row.bankName,
  accountNumber: row.accountNumber,
  accountName: row.accountName,
  whtCategory: row.whtCategory,
  payeeType: row.payeeType,
})

// What the audit events keep: the bank account masked to its last 4 digits and the phone masked.
const audited = (row: ReturnType<typeof fieldsOf>) => ({
  ...row,
  phone: row.phone ? maskPhone(row.phone) : null,
  accountNumber: row.accountNumber ? `••••${row.accountNumber.slice(-4)}` : null,
})
const bankOf = (row: Pick<Row, 'bankName' | 'accountNumber'>) =>
  row.bankName && row.accountNumber
    ? bankAccountLabel({ bankName: row.bankName, accountNumber: row.accountNumber })
    : null

async function nameTaken(db: Pick<Database, 'select'>, access: Access, name: string) {
  const [taken] = await db
    .select({ id: suppliers.id, name: suppliers.name })
    .from(suppliers)
    .where(
      and(
        eq(suppliers.organizationId, access.organizationId),
        isNull(suppliers.archivedAt),
        sql`lower(${suppliers.name}) = lower(${name})`,
      ),
    )
  return taken ? supplierNameTaken(taken.name, taken.id) : null
}

// The insert, inside the caller's transaction (the import's too).
export async function createSupplierInTx(
  tx: Tx,
  access: Access,
  input: SupplierFields,
  importJobId: string | null = null,
): Promise<Row> {
  const fields = fieldsOf(input)
  const [row] = await tx
    .insert(suppliers)
    .values({ organizationId: access.organizationId, ...fields, importJobId })
    .returning()
  if (!row) throw supplierNotFound()
  await recordAudit(tx, access, {
    action: 'supplier.created',
    entityType: 'supplier',
    entityId: row.id,
    after: { ...audited(fields), ...(importJobId ? { importJobId } : {}) },
  })
  return row
}

export async function createSupplier(
  db: Database,
  access: Access,
  input: SupplierFields,
): Promise<Supplier> {
  requireManage(access)
  const taken = await nameTaken(db, access, input.name)
  if (taken) throw taken
  try {
    const row = await db.transaction((tx) => createSupplierInTx(tx, access, input))
    return toView(row)
  } catch (error) {
    if (isUniqueViolation(error) && violatedConstraint(error) === 'suppliers_active_name_unique') {
      throw (await nameTaken(db, access, input.name)) ?? error
    }
    throw error
  }
}

type BankNotice = { name: string; before: string | null; after: string | null }

// The edit form never holds the phone or account number on file (privacy gaps): left blank, they
// stay. The account number stays only while the supplier keeps bank details; clearing the bank
// and account name removes it too.
function keepOnFile(
  fields: ReturnType<typeof fieldsOf>,
  current: Row,
): ReturnType<typeof fieldsOf> {
  const keepsBank = Boolean(fields.bankName || fields.accountName)
  const accountNumber = fields.accountNumber ?? (keepsBank ? current.accountNumber : null)
  if (keepsBank && !accountNumber) throw accountNumberNeeded()
  return { ...fields, phone: fields.phone ?? current.phone, accountNumber }
}

export async function updateSupplier(
  deps: SupplierDeps,
  access: Access,
  raw: UpdateSupplierInput,
): Promise<Supplier> {
  requireManage(access)
  const input = updateSupplierSchema.parse(raw)
  let notice: BankNotice | null = null
  let row: Row
  try {
    row = await deps.db.transaction(async (tx) => {
      const current = await lockRow(tx, access, input.supplierId)
      if (current.archivedAt) throw supplierArchived(current.name)
      if (current.version !== input.version) throw supplierChanged()
      if (current.name.toLowerCase() !== input.name.toLowerCase()) {
        const taken = await nameTaken(tx, access, input.name)
        if (taken) throw taken
      }
      const fields = keepOnFile(fieldsOf(input), current)
      const before = fieldsOfRow(current)
      const changed = (Object.keys(fields) as (keyof typeof fields)[]).filter(
        (key) => fields[key] !== before[key],
      )
      if (changed.length === 0) return current
      const [saved] = await tx
        .update(suppliers)
        .set({ ...fields, version: current.version + 1, updatedAt: new Date() })
        .where(eq(suppliers.id, current.id))
        .returning()
      if (!saved) throw supplierNotFound()
      // The bank or account number changed on a supplier that has bills: someone could be
      // redirecting a payment. An exception on every live hotel's report, and the owners' email.
      const bankChanged =
        (fields.bankName ?? '').toLowerCase() !== (before.bankName ?? '').toLowerCase() ||
        fields.accountNumber !== before.accountNumber
      const exception = bankChanged ? await bankException(tx, access, current.id) : null
      const event: AuditEvent = {
        action: 'supplier.updated',
        entityType: 'supplier',
        entityId: current.id,
        businessDate: exception?.businessDate ?? null,
        before: Object.fromEntries(changed.map((k) => [k, audited(before)[k]])),
        after: {
          name: saved.name,
          ...Object.fromEntries(changed.map((k) => [k, audited(fields)[k]])),
          ...(exception
            ? {
                exception: 'setup_changed',
                bankBefore: bankOf(current),
                bankAfter: bankOf(saved),
                liveProperty: exception.live.length > 0,
                liveProperties: exception.live,
              }
            : {}),
        },
      }
      await recordAudit(tx, access, event)
      if (exception) notice = { name: saved.name, before: bankOf(current), after: bankOf(saved) }
      return saved
    })
  } catch (error) {
    if (isUniqueViolation(error) && violatedConstraint(error) === 'suppliers_active_name_unique') {
      throw (await nameTaken(deps.db, access, input.name)) ?? error
    }
    throw error
  }
  if (notice) await emailOwners(deps, access, notice)
  return toView(row, (await owedOf(deps.db, access, [row.id])).get(row.id))
}

// Only a supplier with a bill raises it (a brand-new supplier's details are being typed in).
async function bankException(tx: Tx, access: Access, supplierId: string) {
  const [bill] = await tx
    .select({ id: bills.id })
    .from(bills)
    .where(and(eq(bills.supplierId, supplierId), eq(bills.organizationId, access.organizationId)))
    .limit(1)
  if (!bill) return null
  const live = (await groupHotels(tx, access.organizationId)).filter((h) => h.live && !h.archived)
  const businessDate =
    live
      .map((h) => h.businessDate)
      .sort()
      .at(-1) ?? null
  return { live: live.map(({ id, name }) => ({ id, name })), businessDate }
}

async function emailOwners(deps: SupplierDeps, access: Access, notice: BankNotice) {
  const owners = await deps.db
    .select({ email: users.email })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.organizationId, access.organizationId), eq(members.role, 'owner')))
  const url = deps.webOrigin ? `${deps.webOrigin}/finance/suppliers` : null
  const said = `${access.userName} changed the bank details of ${notice.name}: ${notice.before ?? 'none'} → ${notice.after ?? 'none'}. Check with the supplier before the next payment.`
  const message = securityAlert({
    subject: `Bank details changed for ${notice.name}`,
    text: url ? `${said} See Suppliers: ${url}` : said,
    title: 'Supplier bank details changed',
    body: [
      `${access.userName} changed the bank details of ${notice.name}. Check with the supplier before the next payment.`,
    ],
    rows: [
      { label: 'Supplier', value: notice.name },
      { label: 'Before', value: notice.before ?? 'none' },
      { label: 'Now', value: notice.after ?? 'none', strong: true },
      { label: 'Changed by', value: access.userName },
    ],
    button: url ? { label: 'See Suppliers', url } : null,
  })
  for (const { email } of owners) {
    try {
      await deps.email.send({ to: email, ...message })
    } catch (error) {
      // The change is saved and audited; the owner's daily report still lists it.
      logger.error({ err: error }, 'Supplier bank change email not queued')
    }
  }
}

export async function archiveSupplier(
  db: Database,
  access: Access,
  input: { supplierId: string; reason: string },
): Promise<Supplier> {
  requireManage(access)
  const row = await db.transaction(async (tx) => {
    const current = await lockRow(tx, access, input.supplierId)
    if (current.archivedAt) return current
    const now = new Date()
    const [saved] = await tx
      .update(suppliers)
      .set({
        archivedAt: now,
        archiveReason: input.reason,
        version: current.version + 1,
        updatedAt: now,
      })
      .where(eq(suppliers.id, current.id))
      .returning()
    await recordAudit(tx, access, {
      action: 'supplier.archived',
      entityType: 'supplier',
      entityId: current.id,
      reason: input.reason,
      after: { name: current.name },
    })
    return saved ?? current
  })
  return toView(row, (await owedOf(db, access, [row.id])).get(row.id))
}

export async function restoreSupplier(
  db: Database,
  access: Access,
  input: { supplierId: string; reason: string },
): Promise<Supplier> {
  requireManage(access)
  try {
    const row = await db.transaction(async (tx) => {
      const current = await lockRow(tx, access, input.supplierId)
      if (!current.archivedAt) return current
      const taken = await nameTaken(tx, access, current.name)
      if (taken) throw taken
      const [saved] = await tx
        .update(suppliers)
        .set({
          archivedAt: null,
          archiveReason: null,
          version: current.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(suppliers.id, current.id))
        .returning()
      await recordAudit(tx, access, {
        action: 'supplier.restored',
        entityType: 'supplier',
        entityId: current.id,
        reason: input.reason,
        after: { name: current.name },
      })
      return saved ?? current
    })
    return toView(row, (await owedOf(db, access, [row.id])).get(row.id))
  } catch (error) {
    if (isUniqueViolation(error)) {
      const row = await findRow(db, access, input.supplierId)
      throw (await nameTaken(db, access, row.name)) ?? error
    }
    throw error
  }
}
