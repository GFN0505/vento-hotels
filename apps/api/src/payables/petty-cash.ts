// Petty cash (spec: "Petty cash"): one float per hotel, set up and topped up by finance (`bill.pay`),
// spent and counted by the GM and finance (`petty_cash.spend`). Balance = the sum of its entries.
// An expense never takes it below ₦0.00 (the float row is locked while it is checked). A count is
// compared with the balance (shown to the counter, so not blind); its difference posts to cash over and short and, when not ₦0.00, is a
// `petty_cash_variance` exception on the owner's daily report. Each movement posts its own journal
// (source `petty_cash`) on its date; receipt photos go to the private bucket with short links.
import {
  type CountResult,
  dec,
  type ExpenseInput,
  expenseSchema,
  newId,
  PETTY_CASH_READERS,
  type PettyCashEntry,
  type PettyCashView,
  pageOffset,
  type TopUpInput,
  toAmount,
  toPage,
  WORK_ORDER_PHOTO_LINK_SECONDS,
} from '@vento/shared'
import { and, count, desc, eq, inArray, isNull } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { ledgerAccounts } from '../db/schema/ledger.ts'
import { pettyCashEntries, pettyCashFloats, suppliers } from '../db/schema/payables.ts'
import { ensureChart } from '../ledger/chart.ts'
import { storageOff } from '../lost-and-found/context.ts'
import { checkPhoto } from '../maintenance/report.ts'
import type { StorageProvider } from '../providers/storage.ts'
import { type Access, can } from '../tenancy/access.ts'
import {
  type BillHotel,
  companyBank,
  controlAccount,
  loadBillHotel,
  requirePayables,
} from './context.ts'
import {
  accountNotUsable,
  keyReused,
  notPositive,
  PETTY_ONLY,
  pettyCashSetUp,
  pettyCashShort,
  receiptNotFound,
  SET_UP_ONLY,
  supplierArchived,
  supplierNotFound,
  vatTooHigh,
} from './errors.ts'
import { lockFloat } from './payments.ts'
import { pettyBalance } from './petty-balance.ts'
import { postDocument } from './post.ts'

export type PettyDeps = { db: Database; privateStorage?: StorageProvider | undefined }

const requireRead = (access: Access) => requirePayables(access, PETTY_CASH_READERS, PETTY_ONLY)
const requireSpend = (access: Access) => requirePayables(access, ['petty_cash.spend'], PETTY_ONLY)
const requireFund = (access: Access) => requirePayables(access, ['bill.pay'], SET_UP_ONLY)

async function floatOf(db: Pick<Database, 'select'>, propertyId: string) {
  const [float] = await db
    .select()
    .from(pettyCashFloats)
    .where(eq(pettyCashFloats.propertyId, propertyId))
  return float ?? null
}

async function view(db: Database, access: Access, where: BillHotel): Promise<PettyCashView> {
  const float = await floatOf(db, where.hotel.id)
  const can_ = {
    spend: can(access, 'petty_cash.spend'),
    topUp: can(access, 'bill.pay'),
    setUp: can(access, 'bill.pay') && !float,
  }
  if (!float) return { pettyCash: null, can: can_ }
  const [account] = await db
    .select({ number: ledgerAccounts.number, name: ledgerAccounts.name })
    .from(ledgerAccounts)
    .where(eq(ledgerAccounts.id, float.accountId))
  const balance = await pettyBalance(db, float.id)
  const [last] = await db
    .select()
    .from(pettyCashEntries)
    .where(and(eq(pettyCashEntries.pettyCashId, float.id), eq(pettyCashEntries.kind, 'count')))
    .orderBy(desc(pettyCashEntries.createdAt))
    .limit(1)
  const toFloat = dec(float.floatAmount).minus(balance)
  return {
    pettyCash: {
      id: float.id,
      propertyId: where.hotel.id,
      hotelName: where.hotel.name,
      entityId: where.company.id,
      companyName: where.company.name,
      accountLabel: account ? `${account.number} ${account.name}` : '',
      float: toAmount(float.floatAmount),
      balance,
      toFloat: toFloat.greaterThan(0) ? toAmount(toFloat) : '0.00',
      lastCount: last
        ? { on: last.date, byName: last.byName, difference: toAmount(last.amount) }
        : null,
    },
    can: can_,
  }
}

export async function getPettyCash(db: Database, access: Access, propertyId: string) {
  requireRead(access)
  return view(db, access, await loadBillHotel(db, access, propertyId))
}

export async function listEntries(
  db: Database,
  access: Access,
  input: { propertyId: string; page: number; pageSize: number },
) {
  requireRead(access)
  const { hotel } = await loadBillHotel(db, access, input.propertyId)
  const float = await floatOf(db, hotel.id)
  if (!float) return toPage<PettyCashEntry>([], 0, input)
  const where = eq(pettyCashEntries.pettyCashId, float.id)
  const [rows, [total]] = await Promise.all([
    db
      .select({
        entry: pettyCashEntries,
        accountNumber: ledgerAccounts.number,
        accountName: ledgerAccounts.name,
        supplierName: suppliers.name,
      })
      .from(pettyCashEntries)
      .leftJoin(ledgerAccounts, eq(ledgerAccounts.id, pettyCashEntries.accountId))
      .leftJoin(suppliers, eq(suppliers.id, pettyCashEntries.supplierId))
      .where(where)
      .orderBy(desc(pettyCashEntries.date), desc(pettyCashEntries.createdAt))
      .limit(input.pageSize)
      .offset(pageOffset(input)),
    db.select({ n: count() }).from(pettyCashEntries).where(where),
  ])
  return toPage(
    rows.map(({ entry: e, ...r }) => ({
      id: e.id,
      kind: e.kind,
      date: e.date,
      amount: toAmount(e.amount),
      description: e.description,
      accountLabel: r.accountNumber ? `${r.accountNumber} ${r.accountName}` : null,
      department: e.department,
      supplierName: r.supplierName,
      reference: e.reference,
      counted: e.counted ? toAmount(e.counted) : null,
      expected: e.expected ? toAmount(e.expected) : null,
      hasReceipt: e.receiptKey !== null,
      byName: e.byName,
    })),
    total?.n ?? 0,
    input,
  )
}

// An active account of the company of the given types.
async function companyAccount(
  db: Pick<Database, 'select'>,
  entityId: string,
  accountId: string,
  types: ('asset' | 'expense')[],
) {
  const [account] = await db
    .select()
    .from(ledgerAccounts)
    .where(
      and(
        eq(ledgerAccounts.id, accountId),
        eq(ledgerAccounts.entityId, entityId),
        isNull(ledgerAccounts.archivedAt),
        inArray(ledgerAccounts.type, types),
      ),
    )
  if (!account) throw accountNotUsable()
  return account
}

export async function setUpPettyCash(
  db: Database,
  access: Access,
  input: { propertyId: string; accountId: string; float: string },
) {
  requireFund(access)
  const where = await loadBillHotel(db, access, input.propertyId)
  await ensureChart(db, access.organizationId, where.company)
  const floatAmount = toAmount(input.float)
  if (!dec(floatAmount).greaterThan(0)) throw notPositive('float')
  await companyAccount(db, where.company.id, input.accountId, ['asset'])
  try {
    await db.transaction(async (tx) => {
      const { hotel } = await loadBillHotel(tx, access, input.propertyId, { hold: true })
      if (await floatOf(tx, hotel.id)) throw pettyCashSetUp()
      const [made] = await tx
        .insert(pettyCashFloats)
        .values({
          organizationId: access.organizationId,
          entityId: hotel.entityId,
          propertyId: hotel.id,
          accountId: input.accountId,
          floatAmount,
          setUpByName: access.userName,
        })
        .returning()
      await recordAudit(tx, access, {
        action: 'petty_cash.set_up',
        entityType: 'petty_cash',
        entityId: made?.id ?? null,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        after: { hotelName: hotel.name, float: floatAmount, accountId: input.accountId },
      })
    })
  } catch (error) {
    if (isUniqueViolation(error)) throw pettyCashSetUp()
    throw error
  }
  return view(db, access, where)
}

async function entryByKey(db: Pick<Database, 'select'>, access: Access, key: string) {
  const [row] = await db
    .select()
    .from(pettyCashEntries)
    .where(
      and(
        eq(pettyCashEntries.organizationId, access.organizationId),
        eq(pettyCashEntries.idempotencyKey, key),
      ),
    )
  if (row && row.byMemberId !== access.memberId) throw keyReused()
  return row
}

export async function recordExpense(deps: PettyDeps, access: Access, raw: ExpenseInput) {
  requireSpend(access)
  const input = expenseSchema.parse(raw)
  const where = await loadBillHotel(deps.db, access, input.propertyId)
  if (await entryByKey(deps.db, access, input.idempotencyKey)) {
    return view(deps.db, access, where)
  }
  await ensureChart(deps.db, access.organizationId, where.company)
  const amount = toAmount(input.amount)
  if (!dec(amount).greaterThan(0)) throw notPositive('amount')
  const vat = toAmount(input.inputVat ?? '0')
  if (dec(vat).lessThan(0)) throw notPositive('inputVat')
  if (dec(vat).greaterThanOrEqualTo(amount) && !dec(vat).isZero()) throw vatTooHigh()
  await companyAccount(deps.db, where.company.id, input.accountId, ['asset', 'expense'])
  if (input.supplierId) {
    const [supplier] = await deps.db
      .select()
      .from(suppliers)
      .where(
        and(
          eq(suppliers.id, input.supplierId),
          eq(suppliers.organizationId, access.organizationId),
        ),
      )
    if (!supplier) throw supplierNotFound()
    if (supplier.archivedAt) throw supplierArchived(supplier.name)
  }
  const photo = input.receipt ? checkPhoto(Buffer.from(input.receipt.data, 'base64')) : null
  if (photo && !deps.privateStorage) throw storageOff()
  // Ids only in the key; stored before the transaction, deleted if it fails.
  const receiptKey = photo
    ? `petty-cash/${access.organizationId}/${where.hotel.id}/${input.idempotencyKey}.jpg`
    : null
  if (photo && receiptKey) await deps.privateStorage?.put(receiptKey, photo.bytes, photo.type)
  try {
    await deps.db.transaction(async (tx) => {
      const { hotel, company } = await loadBillHotel(tx, access, input.propertyId, { hold: true })
      const float = await lockFloat(tx, hotel.id)
      const balance = await pettyBalance(tx, float.id)
      if (dec(amount).greaterThan(balance)) throw pettyCashShort(balance)
      const vatAccount = dec(vat).isZero()
        ? null
        : await controlAccount(tx, company.id, 'input_vat')
      const posted = await postDocument(tx, access, company, {
        date: input.date,
        source: 'petty_cash',
        memo: `Petty cash · ${input.note}`,
        idempotencyKey: newId(),
        lines: [
          {
            accountId: input.accountId,
            propertyId: hotel.id,
            department: input.department ?? null,
            debit: toAmount(dec(amount).minus(vat)),
            credit: '0.00',
            memo: input.note,
          },
          ...(vatAccount
            ? [
                {
                  accountId: vatAccount,
                  propertyId: hotel.id,
                  department: null,
                  debit: vat,
                  credit: '0.00',
                  memo: 'Input VAT',
                },
              ]
            : []),
          {
            accountId: float.accountId,
            propertyId: hotel.id,
            department: null,
            debit: '0.00',
            credit: amount,
            memo: 'Petty cash',
          },
        ],
      })
      const [entry] = await tx
        .insert(pettyCashEntries)
        .values({
          organizationId: access.organizationId,
          entityId: company.id,
          propertyId: hotel.id,
          pettyCashId: float.id,
          kind: 'expense',
          date: input.date,
          amount: toAmount(dec(amount).negated()),
          accountId: input.accountId,
          department: input.department ?? null,
          inputVat: dec(vat).isZero() ? null : vat,
          description: input.note,
          supplierId: input.supplierId ?? null,
          receiptKey,
          receiptContentType: photo?.type ?? null,
          journalId: posted.id,
          byMemberId: access.memberId,
          byName: access.userName,
          idempotencyKey: input.idempotencyKey,
        })
        .returning()
      await recordAudit(tx, access, {
        action: 'petty_cash.expense',
        entityType: 'petty_cash',
        entityId: entry?.id ?? null,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        after: {
          date: input.date,
          amount,
          inputVat: vat,
          note: input.note,
          accountId: input.accountId,
          department: input.department ?? null,
          receipt: receiptKey !== null,
          balanceAfter: toAmount(dec(balance).minus(amount)),
          journalNumber: posted.number,
        },
      })
    })
  } catch (error) {
    if (receiptKey && deps.privateStorage) {
      const kept =
        isUniqueViolation(error) && (await entryByKey(deps.db, access, input.idempotencyKey))
      if (!kept) await deps.privateStorage.delete(receiptKey).catch(() => undefined)
      if (kept) return view(deps.db, access, where)
    } else if (
      isUniqueViolation(error) &&
      (await entryByKey(deps.db, access, input.idempotencyKey))
    ) {
      return view(deps.db, access, where)
    }
    throw error
  }
  return view(deps.db, access, where)
}

export async function topUp(db: Database, access: Access, input: TopUpInput) {
  requireFund(access)
  const where = await loadBillHotel(db, access, input.propertyId)
  if (await entryByKey(db, access, input.idempotencyKey)) return view(db, access, where)
  await ensureChart(db, access.organizationId, where.company)
  const amount = toAmount(input.amount)
  if (!dec(amount).greaterThan(0)) throw notPositive('amount')
  try {
    await db.transaction(async (tx) => {
      const { hotel, company } = await loadBillHotel(tx, access, input.propertyId, { hold: true })
      const float = await lockFloat(tx, hotel.id)
      const bank = await companyBank(tx, access, company.id, input.bankAccountId)
      const posted = await postDocument(tx, access, company, {
        date: input.date,
        source: 'petty_cash',
        memo: `Petty cash top up · ${hotel.name} · ${input.reference}`,
        idempotencyKey: newId(),
        lines: [
          {
            accountId: float.accountId,
            propertyId: hotel.id,
            department: null,
            debit: amount,
            credit: '0.00',
            memo: 'Petty cash',
          },
          {
            accountId: bank.ledgerAccountId,
            propertyId: hotel.id,
            department: null,
            debit: '0.00',
            credit: amount,
            memo: bank.label,
          },
        ],
      })
      const [entry] = await tx
        .insert(pettyCashEntries)
        .values({
          organizationId: access.organizationId,
          entityId: company.id,
          propertyId: hotel.id,
          pettyCashId: float.id,
          kind: 'top_up',
          date: input.date,
          amount,
          description: `From ${bank.label}`,
          bankAccountId: bank.id,
          reference: input.reference,
          journalId: posted.id,
          byMemberId: access.memberId,
          byName: access.userName,
          idempotencyKey: input.idempotencyKey,
        })
        .returning()
      await recordAudit(tx, access, {
        action: 'petty_cash.topped_up',
        entityType: 'petty_cash',
        entityId: entry?.id ?? null,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        after: {
          date: input.date,
          amount,
          from: bank.label,
          reference: input.reference,
          journalNumber: posted.number,
        },
      })
    })
  } catch (error) {
    if (isUniqueViolation(error) && (await entryByKey(db, access, input.idempotencyKey))) {
      return view(db, access, where)
    }
    throw error
  }
  return view(db, access, where)
}

// A count: the counter types what is in the box; the balance it is compared with is worked out here
// at that moment (the page shows the balance, which spenders need, so the count isn't blind). On the
// hotel's business date.
export async function countCash(
  db: Database,
  access: Access,
  input: { propertyId: string; counted: string; note?: string | undefined; idempotencyKey: string },
): Promise<CountResult> {
  requireSpend(access)
  const where = await loadBillHotel(db, access, input.propertyId)
  const stored = async (): Promise<CountResult | null> => {
    const replay = await entryByKey(db, access, input.idempotencyKey)
    if (!replay?.counted || !replay.expected) return null
    return {
      counted: toAmount(replay.counted),
      expected: toAmount(replay.expected),
      difference: toAmount(replay.amount),
    }
  }
  const replayed = await stored()
  if (replayed) return replayed
  await ensureChart(db, access.organizationId, where.company)
  const counted = toAmount(input.counted)
  if (dec(counted).lessThan(0)) throw notPositive('counted')
  try {
    return await countInTx(db, access, input, counted)
  } catch (error) {
    // The same count sent twice at once: the one that landed is the answer.
    const landed = isUniqueViolation(error) ? await stored() : null
    if (landed) return landed
    throw error
  }
}

async function countInTx(
  db: Database,
  access: Access,
  input: { propertyId: string; note?: string | undefined; idempotencyKey: string },
  counted: string,
): Promise<CountResult> {
  return db.transaction(async (tx) => {
    const { hotel, company } = await loadBillHotel(tx, access, input.propertyId, { hold: true })
    const float = await lockFloat(tx, hotel.id)
    const expected = await pettyBalance(tx, float.id)
    const difference = toAmount(dec(counted).minus(expected))
    const short = dec(difference).lessThan(0)
    let journal: { id: string; number: string } | null = null
    if (!dec(difference).isZero()) {
      const overShort = await controlAccount(tx, company.id, 'cash_over_short')
      const size = toAmount(dec(difference).abs())
      journal = await postDocument(tx, access, company, {
        date: hotel.businessDate,
        source: 'petty_cash',
        memo: `Petty cash count · ${hotel.name} · ${short ? 'short' : 'over'}`,
        idempotencyKey: newId(),
        lines: short
          ? [
              {
                accountId: overShort,
                propertyId: hotel.id,
                department: null,
                debit: size,
                credit: '0.00',
                memo: 'Petty cash short',
              },
              {
                accountId: float.accountId,
                propertyId: hotel.id,
                department: null,
                debit: '0.00',
                credit: size,
                memo: 'Petty cash',
              },
            ]
          : [
              {
                accountId: float.accountId,
                propertyId: hotel.id,
                department: null,
                debit: size,
                credit: '0.00',
                memo: 'Petty cash',
              },
              {
                accountId: overShort,
                propertyId: hotel.id,
                department: null,
                debit: '0.00',
                credit: size,
                memo: 'Petty cash over',
              },
            ],
      })
    }
    const [entry] = await tx
      .insert(pettyCashEntries)
      .values({
        organizationId: access.organizationId,
        entityId: company.id,
        propertyId: hotel.id,
        pettyCashId: float.id,
        kind: 'count',
        date: hotel.businessDate,
        amount: difference,
        description: input.note?.trim() || null,
        expected,
        counted,
        journalId: journal?.id ?? null,
        byMemberId: access.memberId,
        byName: access.userName,
        idempotencyKey: input.idempotencyKey,
      })
      .returning()
    await recordAudit(tx, access, {
      action: 'petty_cash.counted',
      entityType: 'petty_cash',
      entityId: entry?.id ?? null,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      reason: input.note?.trim() || null,
      after: {
        hotelName: hotel.name,
        expected,
        counted,
        difference,
        journalNumber: journal?.number ?? null,
        // A difference is an exception on the owner's daily report (spec: "Leakage exceptions").
        ...(dec(difference).isZero()
          ? {}
          : { exception: 'petty_cash_variance', liveProperty: hotel.live }),
      },
    })
    return { counted, expected, difference }
  })
}

// A short link to an expense's receipt photo, for whoever may read the hotel's petty cash.
export async function receiptLink(deps: PettyDeps, access: Access, entryId: string) {
  requireRead(access)
  const [entry] = await deps.db
    .select()
    .from(pettyCashEntries)
    .where(
      and(
        eq(pettyCashEntries.id, entryId),
        eq(pettyCashEntries.organizationId, access.organizationId),
      ),
    )
  if (!entry || !(access.allProperties || access.propertyIds.includes(entry.propertyId))) {
    throw receiptNotFound()
  }
  if (!entry.receiptKey || !entry.receiptContentType) throw receiptNotFound()
  if (!deps.privateStorage) throw storageOff()
  const url = await deps.privateStorage.signedDownload(
    entry.receiptKey,
    WORK_ORDER_PHOTO_LINK_SECONDS,
    {
      contentType: entry.receiptContentType,
      disposition: 'inline',
    },
  )
  return {
    url,
    contentType: entry.receiptContentType,
    expiresInSeconds: WORK_ORDER_PHOTO_LINK_SECONDS,
  }
}
