// Money out writes (spec: "Matching money out", "Bank charge"): Accept or Match to… ties a debit to
// one bill payment, petty cash top-up or tax remittance (Stage 5 brick 8) from the same account with the same amount (outside the
// matching window with a reason); Bank charge posts the debit as an expense (Dr the account picked,
// by hotel; Cr the bank's ledger account), dated the line's date. Undo releases a match or reverses
// a charge (a reversing journal dated the line's date), both with a reason, never in a signed month.
// Lock order: the line FOR UPDATE, then the record FOR UPDATE, then the company's ledger.
import {
  daysFrom,
  dec,
  formatMoney,
  type MatchDebitInput,
  matchDebitSchema,
  newId,
  type PostChargeInput,
  postChargeSchema,
  toAmount,
  type UndoDebitInput,
  undoDebitSchema,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { bankLineLinks } from '../db/schema/bank.ts'
import { statementLines } from '../db/schema/matching.ts'
import { hashOf, inMoneyTransaction, type MoneyDb } from '../folios/context.ts'
import { companyById } from '../ledger/context.ts'
import { settingsFor } from '../matching/context.ts'
import { postDocument, reverseDocument } from '../payables/post.ts'
import type { Access } from '../tenancy/access.ts'
import { ledgerAccountOf, requireBank, type Tx } from './context.ts'
import {
  accountNotFound,
  amountsDiffer,
  lineNotFound,
  lineTaken,
  notLinked,
  notMapped,
  outOfWindow,
  recordNotFound,
  recordTaken,
  wrongAccount,
} from './errors.ts'
import { type DebitLine, debitAt, openRecords } from './money-out.ts'
import { requireLinesOpen } from './months.ts'

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

async function lockLine(tx: Tx, line: DebitLine) {
  const [row] = await tx
    .select({ status: statementLines.status })
    .from(statementLines)
    .where(eq(statementLines.id, line.id))
    .for('update')
  if (!row || row.status === 'undone') throw lineNotFound()
  const [taken] = await tx
    .select({ byName: bankLineLinks.byName })
    .from(bankLineLinks)
    .where(
      and(eq(bankLineLinks.statementLineId, line.id), sql`${bankLineLinks.releasedAt} is null`),
    )
  if (taken || row.status !== 'unmatched') throw lineTaken(taken?.byName ?? 'someone')
}

// The bill payment, top-up or tax remittance row, locked, still open.
async function lockRecord(
  tx: Tx,
  organizationId: string,
  kind: 'bill_payment' | 'top_up' | 'tax_remittance' | 'payroll_payment',
  id: string,
) {
  const table =
    kind === 'bill_payment'
      ? sql`bill_payments`
      : kind === 'top_up'
        ? sql`petty_cash_entries`
        : kind === 'tax_remittance'
          ? sql`tax_remittances`
          : sql`payroll_runs`
  const locked = await tx.execute<{ id: string }>(
    sql`select id from ${table} where id = ${id}::uuid and organization_id = ${organizationId}::uuid for update`,
  )
  if (!locked.rows[0]) throw recordNotFound()
  const [taken] = await tx
    .select({ byName: bankLineLinks.byName })
    .from(bankLineLinks)
    .where(
      and(
        kind === 'bill_payment'
          ? eq(bankLineLinks.billPaymentId, id)
          : kind === 'top_up'
            ? eq(bankLineLinks.pettyCashEntryId, id)
            : kind === 'tax_remittance'
              ? eq(bankLineLinks.taxRemittanceId, id)
              : eq(bankLineLinks.payrollRunId, id),
        sql`${bankLineLinks.releasedAt} is null`,
      ),
    )
  if (taken) throw recordTaken(taken.byName)
}

export async function matchDebit(db: MoneyDb, access: Access, raw: MatchDebitInput) {
  requireBank(access)
  const input = matchDebitSchema.parse(raw)
  return inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'bank_match', hash: hashOf(input) },
    async (tx) => {
      const { hotel, line } = await debitAt(tx, access, input.propertyId, input.lineId)
      await lockLine(tx, line)
      await requireLinesOpen(tx, [line.id])
      await lockRecord(tx, access.organizationId, input.kind, input.recordId)
      const [record] = await openRecords(
        tx,
        access.organizationId,
        [line.bankAccountId],
        sql`r.id = ${input.recordId}::uuid and r.kind = ${input.kind}`,
      )
      if (!record) {
        // Another account's record, or one reversed since.
        const [elsewhere] = await openRecords(
          tx,
          access.organizationId,
          await companyAccounts(tx, access.organizationId),
          sql`r.id = ${input.recordId}::uuid`,
        )
        throw elsewhere ? wrongAccount() : recordNotFound()
      }
      if (!dec(record.amount).equals(line.amount)) {
        throw amountsDiffer(toAmount(dec(record.amount).minus(line.amount).abs()))
      }
      const window = (await settingsFor(tx, [record.propertyId])).get(record.propertyId)
      const days = Math.abs(daysFrom(record.date, line.date))
      const reason = input.reason?.trim() || null
      if (days > (window?.dateWindowDays ?? 2) && !reason) throw outOfWindow(days)
      const [link] = await tx
        .insert(bankLineLinks)
        .values({
          organizationId: access.organizationId,
          entityId: line.entityId,
          bankAccountId: line.bankAccountId,
          statementLineId: line.id,
          kind: input.kind,
          billPaymentId: input.kind === 'bill_payment' ? record.id : null,
          pettyCashEntryId: input.kind === 'top_up' ? record.id : null,
          taxRemittanceId: input.kind === 'tax_remittance' ? record.id : null,
          payrollRunId: input.kind === 'payroll_payment' ? record.id : null,
          how: input.how,
          outOfWindowReason: days > (window?.dateWindowDays ?? 2) ? reason : null,
          byMemberId: access.memberId,
          byName: access.userName,
        })
        .returning({ id: bankLineLinks.id })
      await tx
        .update(statementLines)
        .set({ status: 'matched' })
        .where(eq(statementLines.id, line.id))
      await recordAudit(tx, access, {
        action: 'bank_line.matched',
        entityType: 'statement_line',
        entityId: line.id,
        propertyId: record.propertyId,
        businessDate: hotel.businessDate,
        reason: days > (window?.dateWindowDays ?? 2) ? reason : null,
        after: {
          linkId: link?.id ?? null,
          direction: 'out',
          account: line.account,
          date: line.date,
          amount: line.amount,
          record: { kind: input.kind, id: record.id, words: record.words, date: record.date },
          how: input.how,
          daysApart: days,
        },
      })
      return { propertyId: hotel.id, result: { ok: true } }
    },
  )
}

async function companyAccounts(tx: Tx, organizationId: string): Promise<string[]> {
  const rows = await tx.execute<{ id: string }>(
    sql`select id from bank_accounts where organization_id = ${organizationId}::uuid`,
  )
  return rows.rows.map((r) => r.id)
}

export async function postCharge(db: MoneyDb, access: Access, raw: PostChargeInput) {
  requireBank(access)
  const input = postChargeSchema.parse(raw)
  return inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'bank_charge', hash: hashOf(input) },
    async (tx) => {
      const { hotel, line } = await debitAt(tx, access, input.propertyId, input.lineId)
      await lockLine(tx, line)
      await requireLinesOpen(tx, [line.id])
      const company = await companyById(tx, access.organizationId, line.entityId)
      if (!company) throw accountNotFound()
      const bank = await ledgerAccountOf(tx, company.id, line.bankAccountId)
      if (!bank) throw notMapped(line.account)
      const expense = await tx.execute<{ id: string; label: string }>(sql`
        select id, number || ' ' || name as label from ledger_accounts
        where id = ${input.accountId}::uuid and entity_id = ${company.id}::uuid
          and type = 'expense' and archived_at is null and role is null`)
      const account = expense.rows[0]
      if (!account) throw recordNotFound()
      const chargedTo = company.hotels.find((h) => h.id === input.hotelId)
      if (!chargedTo) throw recordNotFound()
      const memo = `${line.account} · ${line.narration}`.slice(0, 200)
      const amount = toAmount(line.amount)
      const journal = await postDocument(tx, access, company, {
        date: line.date,
        source: 'bank_charge',
        memo,
        lines: [
          {
            accountId: account.id,
            propertyId: chargedTo.id,
            department: null,
            debit: amount,
            credit: '0.00',
            memo,
          },
          {
            accountId: bank.id,
            propertyId: chargedTo.id,
            department: null,
            debit: '0.00',
            credit: amount,
            memo,
          },
        ],
        idempotencyKey: newId(),
      })
      const [link] = await tx
        .insert(bankLineLinks)
        .values({
          organizationId: access.organizationId,
          entityId: company.id,
          bankAccountId: line.bankAccountId,
          statementLineId: line.id,
          kind: 'bank_charge',
          accountId: account.id,
          propertyId: chargedTo.id,
          journalId: journal.id,
          byMemberId: access.memberId,
          byName: access.userName,
        })
        .returning({ id: bankLineLinks.id })
      await tx
        .update(statementLines)
        .set({ status: 'matched' })
        .where(eq(statementLines.id, line.id))
      await recordAudit(tx, access, {
        action: 'bank_charge.posted',
        entityType: 'statement_line',
        entityId: line.id,
        propertyId: chargedTo.id,
        businessDate: hotel.businessDate,
        after: {
          linkId: link?.id ?? null,
          account: line.account,
          date: line.date,
          amount,
          expenseAccount: account.label,
          hotelName: chargedTo.name,
          journal: journal.number,
          narration: line.narration,
        },
      })
      return { propertyId: hotel.id, result: { journalNumber: journal.number } }
    },
  )
}

export async function undoDebit(db: MoneyDb, access: Access, raw: UndoDebitInput) {
  requireBank(access)
  const input = undoDebitSchema.parse(raw)
  const reason = input.reason.trim()
  return inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'bank_undo', hash: hashOf(input) },
    async (tx) => {
      const [peek] = await tx
        .select()
        .from(bankLineLinks)
        .where(
          and(
            eq(bankLineLinks.id, input.linkId),
            eq(bankLineLinks.organizationId, access.organizationId),
          ),
        )
      if (!peek) throw notLinked()
      const company = await companyById(tx, access.organizationId, peek.entityId)
      const hotel = company?.hotels[0]
      if (!company || !hotel) throw accountNotFound()
      // The member must still be able to act on the line (every hotel of its company).
      const { line } = await debitAt(tx, access, hotel.id, peek.statementLineId)
      await tx
        .select({ id: statementLines.id })
        .from(statementLines)
        .where(eq(statementLines.id, line.id))
        .for('update')
      const [link] = await tx
        .select()
        .from(bankLineLinks)
        .where(eq(bankLineLinks.id, peek.id))
        .for('update')
      if (!link || link.releasedAt) throw notLinked()
      await requireLinesOpen(tx, [line.id])
      let reversal: { id: string; number: string } | null = null
      if (link.kind === 'bank_charge' && link.journalId) {
        reversal = await reverseDocument(tx, access, company, {
          journalId: link.journalId,
          date: line.date,
          reason,
          idempotencyKey: newId(),
        })
      }
      await tx
        .update(bankLineLinks)
        .set({
          releasedAt: new Date(),
          releasedByMemberId: access.memberId,
          releasedByName: access.userName,
          releaseReason: reason,
          releaseJournalId: reversal?.id ?? null,
        })
        .where(eq(bankLineLinks.id, link.id))
      await tx
        .update(statementLines)
        .set({ status: 'unmatched' })
        .where(eq(statementLines.id, line.id))
      await recordAudit(tx, access, {
        action: link.kind === 'bank_charge' ? 'bank_charge.reversed' : 'bank_line.unmatched',
        entityType: 'statement_line',
        entityId: line.id,
        propertyId: link.propertyId ?? hotel.id,
        businessDate: hotel.businessDate,
        reason,
        after: {
          linkId: link.id,
          direction: 'out',
          account: line.account,
          date: line.date,
          amount: line.amount,
          kind: link.kind,
          by: link.byName,
          reversal: reversal?.number ?? null,
          words: `${naira(line.amount)} · ${line.narration}`,
        },
      })
      return { propertyId: hotel.id, result: { ok: true } }
    },
  )
}
