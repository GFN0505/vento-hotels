// Ledger opening balances (spec: "Opening balances"): the old system's trial balance for the company
// that owns the hotel, as at an as-of date: rows of account number, debit, credit. Refused unless it
// balances, every account exists and is active, the company has no other opening journal, the
// as-of month is open, and the control accounts agree with what Vento already holds (the city ledger
// control with the company's city ledger opening balances; the deposits control with deposits
// brought forward at its hotels by the as-of date; accounts payable with the open bills not yet in
// the ledger, which the suppliers import brought in without a journal; each stock account with at
// least the opening stock already in the stores; ledger/opening.ts). A file-level problem is named on row 1, and
// skipping problems isn't offered for this kind (apply.ts), so nothing posts half a balance.
//
// Applying posts ONE journal of source `opening` (no approval: the preview and undo are the
// control): the first row posts it from every row of the job; the other rows only confirm it
// posted. Undo (undo-records.ts) reverses it.

import { ORPCError } from '@orpc/server'
import {
  dec,
  formatMoney,
  journalTotals,
  ledgerDateLabel,
  monthOf,
  newId,
  toAmount,
} from '@vento/shared'
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm'
import { recordAudit } from '../../../audit/record.ts'
import { cityLedgerInvoices } from '../../../db/schema/city-ledger.ts'
import { ledgerAccounts, ledgerJournalLines, ledgerJournals } from '../../../db/schema/ledger.ts'
import { importRows } from '../../../db/schema/matching.ts'
import type { Reader } from '../../../folios/context.ts'
import { seedChartInTx } from '../../../ledger/chart.ts'
import { type Company, companyById, holdLedger, worksAtEvery } from '../../../ledger/context.ts'
import { companyAccessRequired, companyNotFound } from '../../../ledger/errors.ts'
import { postJournal, writeLines } from '../../../ledger/journals.ts'
import {
  openingJournalOf,
  payablesAccountOf,
  payablesOutsideLedger,
} from '../../../ledger/opening.ts'
import { lockedThrough } from '../../../ledger/periods.ts'
import { stockPositions } from '../../../stores/ledger.ts'
import type { Access } from '../../../tenancy/access.ts'
import { headerOf, moneyCell, type Problem } from '../cells.ts'
import { type Checked, checked, type Kind, plural, type Tx } from './types.ts'

export type LedgerOpeningRow = {
  entityId: string
  companyName: string
  asOf: string
  first: boolean
  accountId: string
  number: string
  name: string
  debit: string
  credit: string
}

const h = (key: string) => headerOf('ledger_opening_balances', key)
const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

async function companyOfHotel(db: Pick<Reader, 'select'>, access: Access, entityId: string) {
  const company = await companyById(db, access.organizationId, entityId)
  if (!company) throw companyNotFound()
  if (!worksAtEvery(access, company)) throw companyAccessRequired(company.name)
  return company
}

export { openingJournalOf }

// What Vento holds for the controls: the city ledger openings, and deposits brought forward.
async function controlsOf(db: Pick<Reader, 'select' | 'execute'>, company: Company, asOf: string) {
  const [city] = await db
    .select({ total: sql<string>`coalesce(sum(${cityLedgerInvoices.amount}), 0)::text` })
    .from(cityLedgerInvoices)
    .where(
      and(
        eq(cityLedgerInvoices.entityId, company.id),
        eq(cityLedgerInvoices.kind, 'opening'),
        ne(cityLedgerInvoices.status, 'void'),
      ),
    )
  const hotelIds = company.hotels.map((h) => h.id)
  const deposits = hotelIds.length
    ? await db.execute<{ total: string }>(sql`
        select coalesce(sum(case when direction = 'in' then amount_ngn else -amount_ngn end), 0)::text as total
        from payments
        where property_id in (${sql.join(
          hotelIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )}) and method = 'brought_forward' and deposit = true and business_date <= ${asOf}::date
      `)
    : { rows: [{ total: '0' }] }
  return {
    cityLedger: toAmount(city?.total ?? '0'),
    deposits: toAmount(deposits.rows[0]?.total ?? '0'),
  }
}

// The file-level checks, as one message for row 1 (or null when the file is fine).
async function fileProblem(
  db: Pick<Reader, 'select' | 'execute'>,
  organizationId: string,
  company: Company,
  asOf: string,
  rows: LedgerOpeningRow[],
  roles: Map<string, string | null>,
): Promise<string | null> {
  const opening = await openingJournalOf(db, company.id)
  if (opening) {
    return `Already loaded: ${company.name} has opening balances (${opening.number}). Undo them first.`
  }
  const through = await lockedThrough(db, company.id)
  if (through && monthOf(asOf) <= through) {
    return `${ledgerDateLabel(asOf)} is in a locked month. Ask the owner to reopen it.`
  }
  if (asOf > company.latestDate) {
    return `The as-of date can't be after ${ledgerDateLabel(company.latestDate)}, the company's latest business date.`
  }
  const totals = journalTotals(rows)
  if (!totals.balanced) {
    return `Debits ${naira(totals.debit)} and credits ${naira(totals.credit)} differ by ${naira(totals.difference)}. The file must balance.`
  }
  const net = (role: string) =>
    toAmount(
      rows
        .filter((r) => roles.get(r.accountId) === role)
        .reduce((sum, r) => sum.plus(r.debit).minus(r.credit), dec('0')),
    )
  const held = await controlsOf(db, company, asOf)
  const city = net('city_ledger_control')
  if (!dec(city).equals(held.cityLedger)) {
    return `City ledger control is ${naira(city)} but the company's city ledger opening balances are ${naira(held.cityLedger)}: ${naira(toAmount(dec(city).minus(held.cityLedger).abs()))} apart.`
  }
  // Deposits are a liability: a credit balance.
  const deposits = toAmount(dec(net('deposits_control')).negated())
  if (!dec(deposits).equals(held.deposits)) {
    return `Guest deposits control is ${naira(deposits)} but deposits held on ${ledgerDateLabel(asOf)} are ${naira(held.deposits)}: ${naira(toAmount(dec(deposits).minus(held.deposits).abs()))} apart.`
  }
  return (
    (await payablesProblem(db, company, rows)) ??
    (await stockProblem(db, organizationId, company, rows))
  )
}

const netOn = (rows: LedgerOpeningRow[], accountId: string) =>
  rows
    .filter((r) => r.accountId === accountId)
    .reduce((sum, r) => sum.plus(r.debit).minus(r.credit), dec('0'))

// Accounts payable (a credit) must be exactly the open bills the ledger doesn't hold yet: the opening
// bills then never post a second time, and a trial balance loaded first can't carry AP with no
// bills behind it.
async function payablesProblem(
  db: Pick<Reader, 'select' | 'execute'>,
  company: Company,
  rows: LedgerOpeningRow[],
): Promise<string | null> {
  const accountId = await payablesAccountOf(db, company.id)
  if (!accountId) return null
  const payable = toAmount(netOn(rows, accountId).negated())
  const { outside } = await payablesOutsideLedger(db, company.id, accountId)
  if (dec(payable).equals(outside)) return null
  return `Accounts payable is ${naira(payable)} but the company's open bills in Vento come to ${naira(outside)}: ${naira(toAmount(dec(payable).minus(outside).abs()))} apart. Bring each hotel's open bills in with the suppliers import first; the trial balance's accounts payable must equal them.`
}

// Each stock account must carry at least the opening stock its stores already hold (more is fine:
// stores at the company's other hotels can fill it in later, never past it).
async function stockProblem(
  db: Pick<Reader, 'select' | 'execute'>,
  organizationId: string,
  company: Company,
  rows: LedgerOpeningRow[],
): Promise<string | null> {
  for (const position of await stockPositions(db, organizationId, company)) {
    const needed = dec(position.stores).minus(position.ledger)
    if (!needed.greaterThan(0)) continue
    const carried = netOn(rows, position.accountId)
    if (carried.greaterThanOrEqualTo(needed)) continue
    return `${position.number} ${position.name} is ${naira(toAmount(carried))} but the stores already hold ${naira(toAmount(needed))} of opening stock. The trial balance must carry at least that.`
  }
  return null
}

export const ledgerOpeningKind: Kind<LedgerOpeningRow> = {
  async check({ db, access, hotel, asOf }, rows) {
    const company = await companyOfHotel(db, access, hotel.entityId)
    const accounts = await db
      .select()
      .from(ledgerAccounts)
      .where(eq(ledgerAccounts.entityId, company.id))
    const byNumber = new Map(accounts.map((a) => [a.number, a]))
    const seen = new Map<string, number>()
    const results: Checked[] = rows.map((row) => {
      const c = row.cells
      const errors: Problem[] = []
      if (!asOf) errors.push({ field: null, message: 'Pick the as-of date' })
      const number = (c.account ?? '').trim()
      const account = byNumber.get(number)
      if (!account) {
        errors.push({
          field: h('account'),
          message: `No account ${number || '(blank)'} in ${company.name}'s chart`,
        })
      } else if (account.archivedAt) {
        errors.push({
          field: h('account'),
          message: `${account.number} ${account.name} is archived`,
        })
      }
      const twin = seen.get(number)
      if (twin) errors.push({ field: h('account'), message: `Same account as row ${twin}` })
      else if (number) seen.set(number, row.rowNumber)
      const debit = moneyCell(c.debit ?? '')
      const credit = moneyCell(c.credit ?? '')
      if (!debit.ok) errors.push({ field: h('debit'), message: debit.message })
      if (!credit.ok) errors.push({ field: h('credit'), message: credit.message })
      const d = debit.ok ? debit.value : null
      const cr = credit.ok ? credit.value : null
      if (debit.ok && credit.ok && Boolean(d) === Boolean(cr)) {
        errors.push({ field: h('debit'), message: 'Enter a debit or a credit, not both' })
      }
      if (errors.length || !account || !asOf) return checked(row, errors, null)
      const normalized: LedgerOpeningRow = {
        entityId: company.id,
        companyName: company.name,
        asOf,
        first: false,
        accountId: account.id,
        number: account.number,
        name: account.name,
        debit: d ?? '0.00',
        credit: cr ?? '0.00',
      }
      return checked(row, [], normalized)
    })
    const valid = results.filter((r) => r.status === 'valid')
    const first = results[0]
    if (!first || !asOf || valid.length !== results.length) return results
    const list = valid.map((r) => r.normalized as LedgerOpeningRow)
    const roles = new Map(accounts.map((a) => [a.id, a.role]))
    const problem =
      list.length < 2
        ? 'An opening balance needs at least two accounts.'
        : await fileProblem(db, access.organizationId, company, asOf, list, roles)
    if (problem) {
      results[0] = {
        ...first,
        status: 'invalid',
        normalized: null,
        errors: [{ field: null, message: problem }],
      }
      return results
    }
    ;(first.normalized as LedgerOpeningRow).first = true
    return results
  },

  async apply({ tx, access, jobId }, row) {
    if (!row.first) {
      // The first row posted the journal for the whole file; the rest confirm it did.
      const [posted] = await tx
        .select({ id: ledgerJournals.id })
        .from(ledgerJournals)
        .where(and(eq(ledgerJournals.importJobId, jobId), eq(ledgerJournals.status, 'posted')))
      if (!posted) {
        throw new ORPCError('CONFLICT', {
          message: "The opening journal wasn't posted. Import the file again.",
        })
      }
      return { created: [] }
    }
    const company = await companyOfHotel(tx, access, row.entityId)
    return {
      created: [
        { kind: 'ledger_opening', id: await postOpening(tx, access, company, jobId, row.asOf) },
      ],
    }
  },

  previewHeaders: ['Account', 'Debit', 'Credit'],
  previewCells: (row) => [
    `${row.number} ${row.name}`,
    dec(row.debit).isZero() ? '' : naira(row.debit),
    dec(row.credit).isZero() ? '' : naira(row.credit),
  ],
  summary(list) {
    const totals = journalTotals(list)
    return [
      { label: 'Accounts', value: plural(list.length, 'account', 'accounts') },
      { label: 'Debits', value: naira(totals.debit) },
      { label: 'Credits', value: naira(totals.credit) },
    ]
  },
}

// The one opening journal, from every row of the job, posted under the company's lock.
async function postOpening(tx: Tx, access: Access, company: Company, jobId: string, asOf: string) {
  await seedChartInTx(tx, access.organizationId, company)
  await holdLedger(tx, company.id)
  const again = await openingJournalOf(tx, company.id)
  if (again) {
    throw new ORPCError('CONFLICT', {
      message: `Already loaded: ${company.name} has opening balances (${again.number}). Undo them first.`,
    })
  }
  const rows = (
    await tx
      .select({ normalized: importRows.normalized })
      .from(importRows)
      .where(and(eq(importRows.jobId, jobId), inArray(importRows.status, ['valid', 'applied'])))
      .orderBy(asc(importRows.rowNumber))
  ).map((r) => r.normalized as LedgerOpeningRow)
  // Checked again under the company's lock: the city ledger openings, deposits or months may have
  // changed since the preview.
  const accounts = await tx
    .select({
      id: ledgerAccounts.id,
      role: ledgerAccounts.role,
      archivedAt: ledgerAccounts.archivedAt,
    })
    .from(ledgerAccounts)
    .where(eq(ledgerAccounts.entityId, company.id))
  const archived = rows.find((r) => accounts.find((a) => a.id === r.accountId)?.archivedAt)
  const problem = archived
    ? `${archived.number} ${archived.name} was archived since the preview.`
    : await fileProblem(
        tx,
        access.organizationId,
        company,
        asOf,
        rows,
        new Map(accounts.map((a) => [a.id, a.role])),
      )
  if (problem) {
    throw new ORPCError('CONFLICT', {
      message: `${problem} Things changed since the preview: upload the file again.`,
    })
  }
  const totals = journalTotals(rows)
  const [made] = await tx
    .insert(ledgerJournals)
    .values({
      organizationId: access.organizationId,
      entityId: company.id,
      date: asOf,
      source: 'opening',
      memo: `Opening balances at ${ledgerDateLabel(asOf)}`,
      totalDebit: totals.debit,
      totalCredit: totals.credit,
      importJobId: jobId,
      draftedByMemberId: access.memberId,
      draftedByName: access.userName,
      idempotencyKey: newId(),
    })
    .returning()
  if (!made) throw companyNotFound()
  await writeLines(
    tx,
    access.organizationId,
    made,
    rows.map((r) => ({
      accountId: r.accountId,
      propertyId: null,
      department: null,
      debit: r.debit,
      credit: r.credit,
      memo: null,
    })),
  )
  const posted = await postJournal(tx, access, made.id, company, {
    memberId: access.memberId,
    name: access.userName,
    approvalId: null,
  })
  await recordAudit(tx, access, {
    action: 'ledger_opening.imported',
    entityType: 'ledger_journal',
    entityId: posted.id,
    after: {
      entityId: company.id,
      companyName: company.name,
      number: posted.number,
      asOf,
      accounts: rows.length,
      debit: totals.debit,
      credit: totals.credit,
      importJobId: jobId,
    },
  })
  return posted.id
}

// Undo (within the import's 24 hours): kept when its month is locked since; else reversed.
export async function assessLedgerOpening(tx: Tx, id: string) {
  const [journal] = await tx.select().from(ledgerJournals).where(eq(ledgerJournals.id, id))
  if (journal?.status !== 'posted') return { keep: null }
  const through = await lockedThrough(tx, journal.entityId)
  if (through && monthOf(journal.date) <= through) {
    return { keep: `${journal.number} is dated in a locked month` }
  }
  return { keep: null, money: toAmount(journal.totalDebit) }
}

export async function reverseLedgerOpening(tx: Tx, access: Access, id: string, reason: string) {
  const [journal] = await tx.select().from(ledgerJournals).where(eq(ledgerJournals.id, id))
  if (journal?.status !== 'posted') return
  const company = await companyOfHotel(tx, access, journal.entityId)
  await holdLedger(tx, company.id)
  const [already] = await tx
    .select({ id: ledgerJournals.id })
    .from(ledgerJournals)
    .where(and(eq(ledgerJournals.reversesId, journal.id), ne(ledgerJournals.status, 'discarded')))
  if (already) return
  const lines = await tx
    .select()
    .from(ledgerJournalLines)
    .where(eq(ledgerJournalLines.journalId, journal.id))
    .orderBy(asc(ledgerJournalLines.lineNo))
  const [made] = await tx
    .insert(ledgerJournals)
    .values({
      organizationId: access.organizationId,
      entityId: company.id,
      date: journal.date,
      source: 'reversal',
      memo: `Reversal of ${journal.number}: ${journal.memo}`.slice(0, 200),
      totalDebit: journal.totalCredit,
      totalCredit: journal.totalDebit,
      reversesId: journal.id,
      reason,
      importJobId: journal.importJobId,
      draftedByMemberId: access.memberId,
      draftedByName: access.userName,
      idempotencyKey: newId(),
    })
    .returning()
  if (!made) throw companyNotFound()
  await writeLines(
    tx,
    access.organizationId,
    made,
    lines.map((l) => ({
      accountId: l.accountId,
      propertyId: l.propertyId,
      department: l.department,
      debit: toAmount(l.credit),
      credit: toAmount(l.debit),
      memo: l.memo,
    })),
  )
  const posted = await postJournal(tx, access, made.id, company, {
    memberId: access.memberId,
    name: access.userName,
    approvalId: null,
  })
  await recordAudit(tx, access, {
    action: 'ledger_opening.undone',
    entityType: 'ledger_journal',
    entityId: journal.id,
    reason,
    after: {
      entityId: company.id,
      companyName: company.name,
      number: journal.number,
      reversedBy: posted.number,
      importJobId: journal.importJobId,
    },
  })
}
