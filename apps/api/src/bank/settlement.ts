// Card settlements in the ledger (spec: "Card fees"): desk card payments post to the terminal's
// clearing account at night audit, Paystack payments to the hotel's Paystack clearing account; when
// the provider's payout reaches the bank and its line is set aside as that settlement, this journal
// (source `card_settlement`, dated the line's date) moves it: Dr the bank's ledger account (what
// arrived), Dr card fees (a terminal day's gross less what arrived, when more), Cr clearing (the
// sum). So the bank ledger moves by the settled amount. Paystack's fee isn't known here (its gross
// isn't stored), so a Paystack payout clears only what arrived. Bringing the line back reverses it.
//
// Only with finance on, a line after the opening balances (if any), and the bank account mapped. A date
// Vento can't post (after the latest business date, a locked month) leaves the settlement without a
// journal; the reconciliation lists it as "Settlement not posted".
import { ORPCError } from '@orpc/server'
import { dec, newId, toAmount } from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import { ledgerAccounts, ledgerMappings } from '../db/schema/ledger.ts'
import type { statementLineSetAsides } from '../db/schema/matching.ts'
import { type Company, companyById, holdLedger } from '../ledger/context.ts'
import type { PoolLine } from '../matching/pool.ts'
import { postDocument, reverseDocument } from '../payables/post.ts'
import type { Access } from '../tenancy/access.ts'
import { ledgerAccountOf, type Tx } from './context.ts'
import { openingDateOf } from './months.ts'

const CARD_FEES_MAPPED = 'ledger_mapping.card_fees_added'

async function mapped(
  tx: Tx,
  entityId: string,
  kind: 'pos_terminal' | 'payment_method' | 'card_fees',
  key: string,
) {
  const [row] = await tx
    .select({ id: ledgerAccounts.id })
    .from(ledgerMappings)
    .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerMappings.accountId))
    .where(
      and(
        eq(ledgerMappings.entityId, entityId),
        eq(ledgerMappings.kind, kind),
        eq(ledgerMappings.key, key),
        isNull(ledgerAccounts.archivedAt),
      ),
    )
  return row?.id ?? null
}

async function suspenseOf(tx: Tx, entityId: string): Promise<string | null> {
  const [row] = await tx
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(and(eq(ledgerAccounts.entityId, entityId), eq(ledgerAccounts.role, 'suspense')))
  return row?.id ?? null
}

// Card fees, mapped once to the chart's 6130 Bank charges for charts seeded before Stage 5 brick 7
// (one system event records it, like WHT receivable in ledger/chart.ts); else Suspense.
export async function cardFeesAccount(tx: Tx, organizationId: string, company: Company) {
  const found = await mapped(tx, company.id, 'card_fees', '')
  if (found) return found
  const [account] = await tx
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(
      and(
        eq(ledgerAccounts.entityId, company.id),
        eq(ledgerAccounts.number, '6130'),
        eq(ledgerAccounts.type, 'expense'),
        isNull(ledgerAccounts.archivedAt),
      ),
    )
  if (!account) return suspenseOf(tx, company.id)
  await tx.insert(ledgerMappings).values({
    organizationId,
    entityId: company.id,
    kind: 'card_fees',
    key: '',
    propertyId: null,
    accountId: account.id,
  })
  await recordSystemAudit(
    tx,
    organizationId,
    {
      action: CARD_FEES_MAPPED,
      entityType: 'entity',
      entityId: company.id,
      after: { companyName: company.name, mapped: true },
    },
    'Vento',
  )
  return account.id
}

export type Settled = {
  category: 'terminal_settlement' | 'paystack_settlement'
  // The terminal (a terminal settlement) and its day; the hotel of a Paystack payout.
  posTerminalId: string | null
  date: string | null
  propertyId: string
}

// A terminal's gross card payments that day (the report's lines).
async function terminalGross(tx: Tx, posTerminalId: string, date: string): Promise<string> {
  const rows = await tx.execute<{ gross: string | null }>(sql`
    select sum(amount)::text as gross from statement_lines
    where kind = 'terminal' and pos_terminal_id = ${posTerminalId}::uuid
      and line_date = ${date}::date and status <> 'undone'`)
  return toAmount(rows.rows[0]?.gross ?? '0')
}

// The ledger's refusals that leave a settlement unposted (it then counts in the difference until
// finance posts it by hand): a locked month, a date after the latest business date, an archived
// account, or the company's journal numbering not set up.
const SKIPPED = new Set([
  'MONTH_LOCKED',
  'JOURNAL_DATE_LATE',
  'ACCOUNT_ARCHIVED',
  'NUMBERING_MISSING',
])

// Posts the settlement's journal in a savepoint: a refusal leaves the set aside without one.
export async function postSettlement(
  tx: Tx,
  access: Access,
  line: PoolLine,
  settled: Settled,
): Promise<string | null> {
  if (!access.features.includes('finance')) return null
  if (line.kind !== 'bank' || !line.bankAccountId || line.currency !== 'NGN') return null
  const bankAccountId = line.bankAccountId
  try {
    return await tx.transaction(async (sp) => {
      const entity = await sp.execute<{ entity_id: string }>(
        sql`select entity_id from bank_accounts where id = ${bankAccountId}::uuid`,
      )
      const entityId = entity.rows[0]?.entity_id
      const company = entityId ? await companyById(sp, access.organizationId, entityId) : null
      if (!company) return null
      const opening = await openingDateOf(sp, company.id)
      // On or before the opening balances, the payout is in them.
      if (opening && line.date <= opening) return null
      await holdLedger(sp, company.id)
      const bank = await ledgerAccountOf(sp, company.id, bankAccountId)
      if (!bank) return null
      const clearing =
        (settled.category === 'terminal_settlement' && settled.posTerminalId
          ? await mapped(sp, company.id, 'pos_terminal', settled.posTerminalId)
          : await mapped(sp, company.id, 'payment_method', `${settled.propertyId}:paystack`)) ??
        (await suspenseOf(sp, company.id))
      if (!clearing) return null
      const arrived = toAmount(line.amount)
      const gross =
        settled.category === 'terminal_settlement' && settled.posTerminalId && settled.date
          ? await terminalGross(sp, settled.posTerminalId, settled.date)
          : arrived
      const fee = dec(gross).minus(arrived)
      const feeAccount = fee.greaterThan(0)
        ? await cardFeesAccount(sp, access.organizationId, company)
        : null
      const memo =
        `${settled.category === 'terminal_settlement' ? 'Card terminal' : 'Paystack'} settlement · ${line.narration}`.slice(
          0,
          200,
        )
      const lines = [
        {
          accountId: bank.id,
          propertyId: settled.propertyId,
          department: null,
          debit: arrived,
          credit: '0.00',
          memo,
        },
        ...(feeAccount
          ? [
              {
                accountId: feeAccount,
                propertyId: settled.propertyId,
                department: null,
                debit: toAmount(fee),
                credit: '0.00',
                memo: 'Card fees',
              },
            ]
          : []),
        {
          accountId: clearing,
          propertyId: settled.propertyId,
          department: null,
          debit: '0.00',
          credit: feeAccount ? gross : arrived,
          memo,
        },
      ]
      const journal = await postDocument(sp, access, company, {
        date: line.date,
        source: 'card_settlement',
        memo,
        lines,
        idempotencyKey: newId(),
      })
      return journal.id
    })
  } catch (error) {
    // Only the ledger's own refusals leave the set aside without a journal; anything else is a fault.
    if (error instanceof ORPCError && SKIPPED.has(String(error.data?.code))) return null
    throw error
  }
}

// The reversal when the line is brought back (dated the line's date; refused in a locked month).
export async function reverseSettlement(
  tx: Tx,
  access: Access,
  setAside: typeof statementLineSetAsides.$inferSelect,
  lineDate: string,
  reason: string,
): Promise<string | null> {
  if (!setAside.journalId || setAside.releaseJournalId) return null
  const entity = await tx.execute<{ entity_id: string }>(
    sql`select entity_id from ledger_journals where id = ${setAside.journalId}::uuid`,
  )
  const entityId = entity.rows[0]?.entity_id
  const company = entityId ? await companyById(tx, access.organizationId, entityId) : null
  if (!company) return null
  const reversed = await reverseDocument(tx, access, company, {
    journalId: setAside.journalId,
    date: lineDate,
    reason,
    idempotencyKey: newId(),
  })
  return reversed.id
}
