// Corporate accounts reads: the list, search for New reservation, the account page, its invoices
// and receipts (spec: "Corporate accounts list", "Account page", "Property scoping"). Balances are
// derived (city-ledger/balances.ts: issued invoices − active receipts, oldest first per company);
// figures only for CITY_LEDGER_READERS and only over the invoices the reader may see (scope.ts); the
// credit meter is always the group-wide exposure. Lists are small per group, so segments that need
// figures (Owes, Over limit) are worked out over the matching accounts and then paged.
import {
  type AccountDetail,
  type AccountList,
  type AccountRow,
  type AccountSearchItem,
  type Ageing,
  ageingBuckets,
  type CreditView,
  creditLeft,
  creditStatus,
  creditUsedPercent,
  daysPastTerms,
  dec,
  formatAccountNumber,
  formatRateDate,
  type InvoiceRow,
  invoiceStatus,
  type ListAccountsInput,
  listAccountsSchema,
  MATCH_UNDO_SECONDS,
  maskPhone,
  nightsBetween,
  type Page,
  parseAccountNumber,
  type ReceiptRow,
  tinDigits,
  toAmount,
} from '@vento/shared'
import { and, asc, eq, inArray, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import {
  type CompanyLedger,
  creditNoteAllocation,
  type LedgerInvoiceRow,
  loadLedgers,
  receiptAllocation,
  sumAgeing,
} from '../city-ledger/balances.ts'
import {
  approverNames,
  creditableOn,
  creditNoteRow,
  statusesOf,
} from '../city-ledger/credit-notes.ts'
import { invoiceLabel } from '../city-ledger/receive.ts'
import { canRemind } from '../city-ledger/reminders/service.ts'
import type { Database } from '../db/client.ts'
import { corporateAccountPlans, corporateAccounts } from '../db/schema/corporate.ts'
import { bankAccounts } from '../db/schema/finance.ts'
import { statementLines } from '../db/schema/matching.ts'
import { guests, stays } from '../db/schema/reservations.ts'
import { entities } from '../db/schema/tenancy.ts'
import type { Reader } from '../folios/context.ts'
import { shortAccount } from '../matching/pool.ts'
import { takeReveal } from '../privacy/reveal-limit.ts'
import { type Access, can } from '../tenancy/access.ts'
import { accountNotFound } from './errors.ts'
import { exposureOf, exposures } from './exposure.ts'
import { negotiatedRates } from './rates-table.ts'
import {
  asOfFor,
  invoiceVisible,
  requireCorporateRead,
  requireFigures,
  seesFigures,
  type View,
  viewOf,
  visibleAccountIds,
  visibleAccounts,
  visibleToReader,
  worksAtEveryHotelOf,
} from './scope.ts'

type AccountPage = {
  accountId: string
  propertyId?: string | undefined
  entityId?: string | undefined
  page?: number
  pageSize?: number
}

type Account = typeof corporateAccounts.$inferSelect

// --- Figures -----------------------------------------------------------------------------------------

type CompanyFigures = { entityId: string; balance: string; ageing: Ageing }

// What the reader sees of one company ledger: the visible invoices' open amounts (oldest first at
// company level), aged as of the company's date; any credit only when every hotel of the company is
// in view (a credit isn't any one hotel's).
function companyFigures(view: View, ledger: CompanyLedger): CompanyFigures | null {
  if (!view.entityIds.has(ledger.entityId)) return null
  const visible = ledger.invoices.filter((i) => i.status === 'issued' && invoiceVisible(view, i))
  const whole = view.group
    .filter((hotel) => hotel.entityId === ledger.entityId)
    .every((hotel) => view.hotelIds.has(hotel.id))
  const credit = whole ? ledger.allocation.credit : '0.00'
  if (visible.length === 0 && dec(credit).isZero()) return null
  const ageing = ageingBuckets(
    visible.map((i) => ({
      issueDate: i.issueDate,
      dueDate: i.dueDate,
      open: ledger.allocation.open.get(i.id) ?? '0.00',
    })),
    asOfFor(view, ledger.entityId),
    credit,
  )
  return { entityId: ledger.entityId, balance: ageing.total, ageing }
}

function figuresOf(
  view: View,
  ledgers: Map<string, CompanyLedger> | undefined,
  entityId?: string,
): CompanyFigures[] {
  const out: CompanyFigures[] = []
  for (const ledger of ledgers?.values() ?? []) {
    if (entityId && ledger.entityId !== entityId) continue
    const figures = companyFigures(view, ledger)
    if (figures) out.push(figures)
  }
  return out.sort((a, b) =>
    (view.entityNames.get(a.entityId) ?? '').localeCompare(view.entityNames.get(b.entityId) ?? ''),
  )
}

const EMPTY_AGEING: Ageing = {
  d0_30: '0.00',
  d31_60: '0.00',
  d61_90: '0.00',
  d90: '0.00',
  pastTerms: '0.00',
  credit: '0.00',
  total: '0.00',
}

function totals(list: readonly CompanyFigures[]): { balance: string; ageing: Ageing } {
  const ageing = list.length ? sumAgeing(list.map((f) => f.ageing)) : EMPTY_AGEING
  return { balance: ageing.total, ageing }
}

export function creditView(
  account: Pick<Account, 'creditLimit'>,
  exposure: string,
  figures: boolean,
  parts?: { owes: string; inHouse: string },
): CreditView {
  const limit = toAmount(account.creditLimit)
  const hasCredit = dec(limit).greaterThan(0)
  return {
    status: creditStatus(exposure, limit),
    limit,
    exposure: figures ? toAmount(exposure) : null,
    owes: figures && parts ? toAmount(parts.owes) : null,
    inHouse: figures && parts ? toAmount(parts.inHouse) : null,
    left: figures && hasCredit ? creditLeft(exposure, limit) : null,
    usedPercent: figures && hasCredit ? creditUsedPercent(exposure, limit) : null,
  }
}

// --- The list ----------------------------------------------------------------------------------------

const likeOf = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

// Name, account number ("CL-0001", "cl 1") or TIN (by its digits).
function searchOf(q: string | undefined): SQL | undefined {
  const text = q?.trim()
  if (!text) return undefined
  const checks: SQL[] = [sql`${corporateAccounts.name} ilike ${likeOf(text)}`]
  const number = parseAccountNumber(text)
  if (number !== null) checks.push(eq(corporateAccounts.number, number))
  const digits = tinDigits(text)
  // A TIN by its digits (not an account number's "0001", which every TIN suffix would match).
  if (number === null && digits.length >= 6) {
    checks.push(
      sql`regexp_replace(coalesce(${corporateAccounts.tin}, ''), '[^0-9]', '', 'g') like ${`%${digits}%`}`,
    )
  }
  return or(...checks)
}

// With a hotel selected: a rate there, or an invoice there (open ones are kept below); an opening
// balance with no hotel is never one hotel's.
function atHotel(view: View): { where: SQL; hasRate: SQL } {
  const hotelId = view.hotel?.id ?? ''
  const hasRate = sql<boolean>`exists (select 1 from corporate_account_plans p where p.account_id = ${corporateAccounts.id} and p.property_id = ${hotelId}::uuid)`
  return {
    hasRate,
    where: sql`(${hasRate} or exists (select 1 from city_ledger_invoices i where i.account_id = ${corporateAccounts.id} and i.status = 'issued'
      and i.property_id = ${hotelId}::uuid))`,
  }
}

const listColumns = {
  id: corporateAccounts.id,
  number: corporateAccounts.number,
  name: corporateAccounts.name,
  tin: corporateAccounts.tin,
  paysFor: corporateAccounts.paysFor,
  creditLimit: corporateAccounts.creditLimit,
  archivedAt: corporateAccounts.archivedAt,
}

export async function listAccounts(
  db: Reader,
  access: Access,
  raw: ListAccountsInput,
): Promise<AccountList> {
  requireCorporateRead(access)
  const input = listAccountsSchema.parse(raw)
  const view = await viewOf(db, access, input.propertyId)
  const figures = seesFigures(access)
  const hotel = view.hotel ? atHotel(view) : null
  const candidates = await db
    .select({ ...listColumns, hasRate: hotel ? hotel.hasRate : sql<boolean>`true` })
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.organizationId, access.organizationId),
        input.segment === 'archived'
          ? isNotNull(corporateAccounts.archivedAt)
          : isNull(corporateAccounts.archivedAt),
        searchOf(input.q),
        hotel ? hotel.where : visibleAccounts(access, view),
      ),
    )
    .orderBy(asc(sql`lower(${corporateAccounts.name})`), asc(corporateAccounts.number))
  // Figures for every candidate only when the segment or the hotel needs them; else for the page.
  const needsAll = input.segment === 'owes' || input.segment === 'over' || hotel !== null
  const offset = (input.page - 1) * input.pageSize
  const pool = needsAll ? candidates : candidates.slice(offset, offset + input.pageSize)
  const ids = pool.map((row) => row.id)
  const [ledgers, exposed] = await Promise.all([
    loadLedgers(db, access.organizationId, ids, { entityIds: [...view.entityIds] }),
    exposures(db, access.organizationId, ids),
  ])
  let rows = pool.map((row) => {
    const mine = figuresOf(view, ledgers.get(row.id))
    const sum = totals(mine)
    const exposure = exposed.get(row.id) ?? '0.00'
    const item: AccountRow = {
      id: row.id,
      number: formatAccountNumber(row.number),
      name: row.name,
      tin: row.tin,
      paysFor: row.paysFor,
      archived: row.archivedAt !== null,
      credit: creditView(row, exposure, figures),
      figures: figures
        ? {
            balance: sum.balance,
            ageing: sum.ageing,
            companies: mine.map((f) => view.entityNames.get(f.entityId) ?? ''),
          }
        : null,
    }
    const open = mine.some((f) => dec(f.balance).greaterThan(0))
    return { item, keep: Boolean(row.hasRate) || open || !hotel, owes: open }
  })
  rows = rows.filter((row) => row.keep)
  if (input.segment === 'owes') rows = rows.filter((row) => row.owes)
  if (input.segment === 'over') rows = rows.filter((row) => row.item.credit.status === 'over')
  const total = needsAll ? rows.length : candidates.length
  const items = (needsAll ? rows.slice(offset, offset + input.pageSize) : rows).map((r) => r.item)
  const [any] = await db
    .select({ id: corporateAccounts.id })
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.organizationId, access.organizationId),
        isNull(corporateAccounts.archivedAt),
      ),
    )
    .limit(1)
  return {
    items,
    page: input.page,
    pageSize: input.pageSize,
    total,
    hotel: view.hotel
      ? { id: view.hotel.id, name: view.hotel.name, businessDate: view.hotel.businessDate }
      : null,
    none: !any,
    canSeeFigures: figures,
    can: { create: can(access, 'corporate.manage') },
  }
}

// Every account owing in view, unpaged, with what it owes and its ageing (the list's Owes segment):
// Ask Vento's money owed and, added up, the Finance overview's Owed to us. The caller checks the
// reader may see figures.
export async function owingAccounts(
  db: Reader,
  access: Access,
  propertyId: string | undefined,
): Promise<{ id: string; name: string; balance: string; ageing: Ageing }[]> {
  const view = await viewOf(db, access, propertyId)
  const hotel = view.hotel ? atHotel(view) : null
  const candidates = await db
    .select({ id: corporateAccounts.id, name: corporateAccounts.name })
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.organizationId, access.organizationId),
        isNull(corporateAccounts.archivedAt),
        hotel ? hotel.where : visibleAccounts(access, view),
      ),
    )
  const ledgers = await loadLedgers(
    db,
    access.organizationId,
    candidates.map((c) => c.id),
    { entityIds: [...view.entityIds] },
  )
  return candidates.flatMap((c) => {
    const mine = figuresOf(view, ledgers.get(c.id))
    if (!mine.some((f) => dec(f.balance).greaterThan(0))) return []
    return [{ id: c.id, name: c.name, ...totals(mine) }]
  })
}

// What the accounts owing in view add up to (the Finance overview's Owed to us): the list's Owes
// segment, summed, without paging. The caller checks the reader may see figures.
export async function owedInView(
  db: Reader,
  access: Access,
  propertyId: string | undefined,
): Promise<{ total: string; overdue: string }> {
  const owing = await owingAccounts(db, access, propertyId)
  return {
    total: toAmount(owing.reduce((sum, o) => sum.plus(o.balance), dec('0'))),
    overdue: toAmount(owing.reduce((sum, o) => sum.plus(o.ageing.pastTerms), dec('0'))),
  }
}

// --- Search (New reservation) ------------------------------------------------------------------------

export async function searchAccounts(
  db: Reader,
  access: Access,
  input: { q: string; propertyId: string },
): Promise<{ items: AccountSearchItem[] }> {
  requireCorporateRead(access)
  const view = await viewOf(db, access, input.propertyId)
  const rows = await db
    .select(listColumns)
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.organizationId, access.organizationId),
        isNull(corporateAccounts.archivedAt),
        searchOf(input.q),
        // A hotel-limited member finds the accounts used at their hotels and new ones (so a first
        // booking still works), never another hotel's client.
        visibleToReader(access, view),
      ),
    )
    .orderBy(asc(sql`lower(${corporateAccounts.name})`))
    .limit(20)
  const ids = rows.map((row) => row.id)
  const [exposed, links] = await Promise.all([
    exposures(db, access.organizationId, ids),
    ids.length
      ? db
          .select({
            accountId: corporateAccountPlans.accountId,
            ratePlanId: corporateAccountPlans.ratePlanId,
          })
          .from(corporateAccountPlans)
          .where(
            and(
              eq(corporateAccountPlans.organizationId, access.organizationId),
              eq(corporateAccountPlans.propertyId, view.hotel?.id ?? input.propertyId),
              inArray(corporateAccountPlans.accountId, ids),
            ),
          )
      : Promise.resolve([]),
  ])
  return {
    items: rows.map((row) => ({
      id: row.id,
      number: formatAccountNumber(row.number),
      name: row.name,
      paysFor: row.paysFor,
      billable: dec(row.creditLimit).greaterThan(0) && row.paysFor !== 'nothing',
      creditStatus: creditStatus(exposed.get(row.id) ?? '0.00', row.creditLimit),
      ratePlanIds: links.filter((l) => l.accountId === row.id).map((l) => l.ratePlanId),
    })),
  }
}

// --- One account -------------------------------------------------------------------------------------

async function visibleAccount(
  db: Reader,
  access: Access,
  view: View,
  accountId: string,
): Promise<Account> {
  const [row] = await db
    .select()
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.id, accountId),
        eq(corporateAccounts.organizationId, access.organizationId),
      ),
    )
  if (!row || !(await visibleAccountIds(db, access, view, [row.id])).has(row.id)) {
    throw accountNotFound()
  }
  return row
}

// Nights of checked-out stays billed to the account in the as-of year, at the hotels in view.
async function roomNightsIn(db: Reader, accountId: string, view: View, asOf: string) {
  if (view.hotelIds.size === 0 || !asOf) return 0
  const year = Number(asOf.slice(0, 4))
  const from = `${year}-01-01`
  const to = `${year + 1}-01-01`
  const [row] = await db
    .select({
      nights: sql<string>`coalesce(sum(least(${stays.departure}, ${to}::date) - greatest(${stays.arrival}, ${from}::date)), 0)::text`,
    })
    .from(stays)
    .where(
      and(
        eq(stays.billToAccountId, accountId),
        eq(stays.status, 'checked_out'),
        inArray(stays.propertyId, [...view.hotelIds]),
        sql`${stays.departure} > ${from}::date and ${stays.arrival} < ${to}::date`,
      ),
    )
  return Number(row?.nights ?? 0)
}

export async function accountDetail(
  db: Reader,
  access: Access,
  input: { accountId: string; propertyId?: string | undefined; entityId?: string | undefined },
): Promise<AccountDetail> {
  requireCorporateRead(access)
  const view = await viewOf(db, access, input.propertyId)
  const account = await visibleAccount(db, access, view, input.accountId)
  const figures = seesFigures(access)
  const [ledgers, parts, rates] = await Promise.all([
    figures
      ? loadLedgers(db, access.organizationId, [account.id], { entityIds: [...view.entityIds] })
      : Promise.resolve(new Map<string, Map<string, CompanyLedger>>()),
    exposureOf(db, access.organizationId, account.id),
    negotiatedRates(db, access, account, view),
  ])
  const exposure = toAmount(dec(parts.owes).plus(parts.inHouse))
  const companies = figures ? figuresOf(view, ledgers.get(account.id)) : []
  const chosen = input.entityId ? companies.filter((c) => c.entityId === input.entityId) : companies
  const asOf =
    view.hotel?.businessDate ??
    (input.entityId
      ? asOfFor(view, input.entityId)
      : (view.hotels
          .map((hotel) => hotel.businessDate)
          .sort()
          .at(-1) ??
        view.group[0]?.businessDate ??
        ''))
  const sum = totals(chosen)
  const manage = can(access, 'corporate.manage')
  const active = account.archivedAt === null
  const companyIds = companies.map((c) => c.entityId)
  const remindersOnFor = new Set(
    companyIds.length
      ? (
          await db
            .select({ id: entities.id })
            .from(entities)
            .where(and(inArray(entities.id, companyIds), eq(entities.remindersOn, true)))
        ).map((row) => row.id)
      : [],
  )
  return {
    id: account.id,
    number: formatAccountNumber(account.number),
    name: account.name,
    tin: account.tin,
    rcNumber: account.rcNumber,
    billingAddress: account.billingAddress,
    contactName: account.contactName,
    // Masked (privacy gaps): Show (corporate.contact) gives it in full, audited.
    maskedContactPhone: account.contactPhone ? maskPhone(account.contactPhone) : null,
    billingEmail: account.billingEmail,
    paysFor: account.paysFor,
    creditLimit: toAmount(account.creditLimit),
    paymentTermsDays: account.paymentTermsDays,
    version: account.version,
    archived: !active,
    remindersOn: account.remindersOn,
    credit: creditView(account, exposure, figures, parts),
    hotel: view.hotel
      ? { id: view.hotel.id, name: view.hotel.name, businessDate: view.hotel.businessDate }
      : null,
    asOf,
    companies: companies.map((c) => ({
      entityId: c.entityId,
      name: view.entityNames.get(c.entityId) ?? '',
      balance: c.balance,
      ageing: c.ageing,
      canStatement: worksAtEveryHotelOf(access, view, c.entityId),
      asOf: asOfFor({ ...view, hotel: null }, c.entityId),
      remindersOn: remindersOnFor.has(c.entityId),
    })),
    figures: figures
      ? {
          balance: sum.balance,
          ageing: sum.ageing,
          roomNightsThisYear: await roomNightsIn(db, account.id, view, asOf),
        }
      : null,
    rates,
    can: {
      edit: manage,
      credit: can(access, 'corporate.credit') && access.allProperties,
      receive: can(access, 'city_ledger.receive') && active,
      book: can(access, 'reservation.manage') && active,
      addRate: manage && active,
      seeFigures: figures,
      remind: canRemind(access) && figures && active,
    },
  }
}

export const getAccount = accountDetail

// Show (privacy gaps): the contact's whole phone, for anyone who can open the account (the same
// readers and hotels as the account page; another group's or an unseen account is "not found").
// Audited with the masked number only and never cached.
export async function accountContact(
  db: Reader & Pick<Database, 'insert' | 'delete'>,
  access: Access,
  input: { accountId: string },
  resHeaders?: Headers,
): Promise<{ phone: string | null }> {
  requireCorporateRead(access)
  // Counted after the permission check: a refused permission doesn't use up a try.
  await takeReveal(db, access)
  const view = await viewOf(db, access, undefined)
  const account = await visibleAccount(db, access, view, input.accountId)
  await recordAudit(db, access, {
    action: 'corporate_account.contact_viewed',
    entityType: 'corporate_account',
    entityId: account.id,
    after: {
      name: account.name,
      phone: account.contactPhone ? maskPhone(account.contactPhone) : null,
    },
  })
  resHeaders?.set('cache-control', 'no-store')
  return { phone: account.contactPhone }
}

// --- Invoices ----------------------------------------------------------------------------------------

// "16–19 Nov", "28 Nov – 2 Dec", "30 Dec 2026 – 2 Jan 2027".
function shortRange(arrival: string, departure: string): string {
  if (arrival.slice(0, 4) !== departure.slice(0, 4)) {
    return `${formatRateDate(arrival)} – ${formatRateDate(departure)}`
  }
  if (arrival.slice(5, 7) !== departure.slice(5, 7)) {
    return `${formatRateDate(arrival, false)} – ${formatRateDate(departure, false)}`
  }
  return `${Number(arrival.slice(8))}–${formatRateDate(departure, false)}`
}

// Newest first: what was issued last is what finance looks for.
const newestFirst = (a: LedgerInvoiceRow, b: LedgerInvoiceRow) =>
  a.issueDate === b.issueDate
    ? (b.number ?? 0) - (a.number ?? 0) || b.createdAt.getTime() - a.createdAt.getTime()
    : a.issueDate < b.issueDate
      ? 1
      : -1

export async function listInvoices(
  db: Reader,
  access: Access,
  input: AccountPage,
): Promise<Page<InvoiceRow>> {
  requireFigures(access)
  const view = await viewOf(db, access, input.propertyId)
  const account = await visibleAccount(db, access, view, input.accountId)
  const page = input.page ?? 1
  const pageSize = input.pageSize ?? 20
  const ledgers = (
    await loadLedgers(db, access.organizationId, [account.id], { entityIds: [...view.entityIds] })
  ).get(account.id)
  const rows: { invoice: LedgerInvoiceRow; ledger: CompanyLedger }[] = []
  for (const ledger of ledgers?.values() ?? []) {
    if (input.entityId && ledger.entityId !== input.entityId) continue
    for (const invoice of ledger.invoices) {
      if (invoiceVisible(view, invoice)) rows.push({ invoice, ledger })
    }
  }
  rows.sort((a, b) => newestFirst(a.invoice, b.invoice))
  const slice = rows.slice((page - 1) * pageSize, page * pageSize)
  const stayIds = slice.flatMap((r) => (r.invoice.stayId ? [r.invoice.stayId] : []))
  const stayRows = stayIds.length
    ? await db
        .select({
          id: stays.id,
          arrival: stays.arrival,
          departure: stays.departure,
          firstName: guests.firstName,
          lastName: guests.lastName,
        })
        .from(stays)
        .innerJoin(guests, eq(guests.id, stays.guestId))
        .where(inArray(stays.id, stayIds))
    : []
  const stayBy = new Map(stayRows.map((s) => [s.id, s]))
  const hotelName = new Map(view.group.map((h) => [h.id, h.name]))
  // Stage 5 brick 3: the credit notes on these invoices, with their shown status and approver.
  const sliceIds = new Set(slice.map((r) => r.invoice.id))
  const notes = slice
    .flatMap((r) => r.ledger.creditNotes)
    .filter((n, i, all) => sliceIds.has(n.invoiceId) && all.findIndex((m) => m.id === n.id) === i)
  const statuses = await statusesOf(db, notes)
  const approvers = await approverNames(
    db,
    notes.map((n) => n.approvalId).filter((id): id is string => Boolean(id)),
  )
  const drafts = can(access, 'city_ledger.credit_note')
  const receive = can(access, 'city_ledger.receive')
  const creditable = new Map<string, string>()
  for (const { invoice, ledger } of slice) {
    creditable.set(invoice.id, await creditableOn(db, invoice, ledger.creditNotes, statuses))
  }
  return {
    items: slice.map(({ invoice, ledger }) => {
      const voided = invoice.status === 'void'
      const open = voided ? '0.00' : (ledger.allocation.open.get(invoice.id) ?? '0.00')
      const stay = invoice.stayId ? stayBy.get(invoice.stayId) : undefined
      const nights = stay ? nightsBetween(stay.arrival, stay.departure) : 0
      return {
        id: invoice.id,
        kind: invoice.kind,
        number:
          invoice.kind === 'opening'
            ? (invoice.legacyNumber ?? invoice.numberText)
            : invoice.numberText,
        issueDate: invoice.issueDate,
        dueDate: invoice.dueDate,
        detail:
          invoice.kind === 'opening'
            ? `Opening balance · ${invoice.legacyNumber ?? invoice.numberText}`
            : stay
              ? `${stay.firstName} ${stay.lastName} · ${nights} ${nights === 1 ? 'night' : 'nights'} · ${shortRange(stay.arrival, stay.departure)}`
              : invoice.numberText,
        hotelName: invoice.propertyId ? (hotelName.get(invoice.propertyId) ?? null) : null,
        entityName: view.entityNames.get(invoice.entityId) ?? '',
        amount: toAmount(invoice.amount),
        open,
        status: invoiceStatus({ amount: invoice.amount, open, voided }),
        pastTermsDays: voided
          ? 0
          : daysPastTerms({ ...invoice, open }, asOfFor(view, invoice.entityId)),
        lpoNumber: invoice.lpoNumber,
        stayId: invoice.stayId,
        canPrint: invoice.kind === 'stay',
        wht: (ledger.allocation.wht.get(invoice.id) ?? []).map((w) => ({
          id: w.id,
          amount: toAmount(w.amount),
          certificateNumber: w.certificateNumber,
          canAddCertificate:
            receive &&
            w.certificateNumber === null &&
            worksAtEveryHotelOf(access, view, invoice.entityId),
        })),
        creditNotes: ledger.creditNotes
          .filter((n) => n.invoiceId === invoice.id)
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
          .map((n) =>
            creditNoteRow(
              access,
              n,
              statuses.get(n.id) ?? 'pending',
              n.approvalId ? (approvers.get(n.approvalId) ?? null) : null,
              {
                unallocated: creditNoteAllocation(ledger, n.id).unallocated,
                canAllocate: receive && worksAtEveryHotelOf(access, view, invoice.entityId),
              },
            ),
          ),
        canCreditNote:
          drafts &&
          invoice.kind === 'stay' &&
          !voided &&
          invoice.propertyId !== null &&
          (access.allProperties || access.propertyIds.includes(invoice.propertyId)) &&
          dec(creditable.get(invoice.id) ?? '0').greaterThan(0),
        creditable:
          voided || invoice.kind === 'opening' ? '0.00' : (creditable.get(invoice.id) ?? '0.00'),
      }
    }),
    page,
    pageSize,
    total: rows.length,
  }
}

// --- Receipts ----------------------------------------------------------------------------------------

export async function listReceipts(
  db: Reader,
  access: Access,
  input: AccountPage,
): Promise<Page<ReceiptRow>> {
  requireFigures(access)
  const view = await viewOf(db, access, input.propertyId)
  const account = await visibleAccount(db, access, view, input.accountId)
  const page = input.page ?? 1
  const pageSize = input.pageSize ?? 20
  // Receipts are per company: only the companies whose every hotel the reader works at.
  const companies = [...view.entityIds].filter(
    (id) => (!input.entityId || id === input.entityId) && worksAtEveryHotelOf(access, view, id),
  )
  const ledgers = companies.length
    ? (await loadLedgers(db, access.organizationId, [account.id], { entityIds: companies })).get(
        account.id,
      )
    : undefined
  // An undone receipt never happened (8 seconds, same person); a reversed one stays, marked.
  const all = [...(ledgers?.values() ?? [])].flatMap((ledger) =>
    ledger.receipts
      .filter((receipt) => receipt.releaseKind !== 'undo')
      .map((receipt) => ({ receipt, ledger })),
  )
  all.sort((a, b) =>
    a.receipt.receivedOn === b.receipt.receivedOn
      ? b.receipt.createdAt.getTime() - a.receipt.createdAt.getTime()
      : a.receipt.receivedOn < b.receipt.receivedOn
        ? 1
        : -1,
  )
  const slice = all.slice((page - 1) * pageSize, page * pageSize)
  const lineIds = slice.map((r) => r.receipt.statementLineId)
  const lines = lineIds.length
    ? await db
        .select({
          id: statementLines.id,
          narration: statementLines.narration,
          bankName: bankAccounts.bankName,
          accountNumber: bankAccounts.accountNumber,
        })
        .from(statementLines)
        .leftJoin(bankAccounts, eq(bankAccounts.id, statementLines.bankAccountId))
        .where(inArray(statementLines.id, lineIds))
    : []
  const lineBy = new Map(lines.map((l) => [l.id, l]))
  const receive = can(access, 'city_ledger.receive')
  const now = Date.now()
  return {
    items: slice.map(({ receipt, ledger }) => {
      const line = lineBy.get(receipt.statementLineId)
      const byId = new Map(ledger.invoices.map((i) => [i.id, i]))
      const applied = receipt.reversedAt
        ? []
        : (ledger.allocation.byReceipt.get(receipt.id) ?? []).map((a) => {
            const invoice = byId.get(a.invoiceId)
            return { number: invoice ? invoiceLabel(invoice) : '', amount: a.amount }
          })
      const age = (now - receipt.createdAt.getTime()) / 1000
      const wht = receipt.reversedAt
        ? []
        : ledger.wht
            .filter((w) => w.receiptId === receipt.id && w.releasedAt === null)
            .map((w) => {
              const invoice = byId.get(w.invoiceId)
              return {
                number: invoice ? invoiceLabel(invoice) : '',
                amount: toAmount(w.amount),
                certificateNumber: w.certificateNumber,
              }
            })
      return {
        id: receipt.id,
        receivedOn: receipt.receivedOn,
        from: shortAccount(line?.bankName ?? null, line?.accountNumber?.slice(-4) ?? null),
        narration: line?.narration ?? '',
        amount: toAmount(receipt.amount),
        entityName: view.entityNames.get(receipt.entityId) ?? '',
        byName: receipt.byName,
        at: receipt.createdAt.toISOString(),
        appliedTo: applied,
        wht,
        unallocated: receiptAllocation(ledger, receipt.id).unallocated,
        canAllocate:
          receive &&
          receipt.reversedAt === null &&
          worksAtEveryHotelOf(access, view, receipt.entityId),
        reversed:
          receipt.reversedAt && receipt.releaseKind === 'reverse'
            ? {
                at: receipt.reversedAt.toISOString(),
                byName: receipt.reversedByName ?? '',
                reason: receipt.reverseReason ?? '',
              }
            : null,
        undoSeconds:
          receipt.reversedAt === null && receipt.byMemberId === access.memberId
            ? Math.max(0, Math.ceil(MATCH_UNDO_SECONDS - age))
            : 0,
        canReverse: receive && receipt.reversedAt === null,
      }
    }),
    page,
    pageSize,
    total: all.length,
  }
}
