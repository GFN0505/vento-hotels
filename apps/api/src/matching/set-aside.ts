// Set aside and bring back (spec: "Set aside and bring back"): a bank or terminal line that isn't a
// desk payment, as other income, not a hotel payment, or a terminal settlement (the provider's
// payout of one terminal's day). A reason for the first two; for a settlement, only when the
// report's settled total differs from the line. Automatic settlements are set aside by the matcher.
// A person's set aside is a `line_set_aside` exception; bringing one back a `match_undone`.
import {
  dec,
  type SetAsideInput,
  type SetAsideView,
  type SettlementOption,
  setAsideInputSchema,
  terminalLabel,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { requireLinesOpen } from '../bank/months.ts'
import { postSettlement, reverseSettlement } from '../bank/settlement.ts'
import { statementLineSetAsides, statementLines } from '../db/schema/matching.ts'
import {
  hashOf,
  inMoneyTransaction,
  type MoneyDb,
  type Reader,
  type Tx,
} from '../folios/context.ts'
import { paystackDays } from '../paystack/settlements.ts'
import { holdBookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import {
  type AccountUses,
  accountUses,
  canAccess,
  loadHotel,
  requireMatchRead,
  requireMatchWrite,
  settingsFor,
} from './context.ts'
import {
  lineNotFound,
  lineTaken,
  notALine,
  pickSettlement,
  reasonRequired,
  settlementTaken,
} from './errors.ts'
import { idIn, lineAccount, lineFrom, loadLines, type PoolLine } from './pool.ts'
import { setAsideViews } from './read-set-asides.ts'
import type { TerminalDay } from './rules.ts'

export const visibleAt = (line: PoolLine, hotelId: string, uses: AccountUses) =>
  line.kind === 'terminal'
    ? line.propertyId === hotelId
    : Boolean(line.bankAccountId && uses.accountsOf.get(hotelId)?.has(line.bankAccountId))

// One terminal's settled total per day, for terminals settling into these accounts, not yet set
// aside against a line.
export async function terminalDays(
  db: Reader,
  organizationId: string,
  accountIds: readonly string[],
): Promise<TerminalDay[]> {
  if (accountIds.length === 0) return []
  const rows = await db
    .execute<{
      pos_terminal_id: string
      bank_account_id: string
      property_id: string
      provider: string
      name: string
      line_date: string
      total: string
    }>(sql`
      select l.pos_terminal_id, t.bank_account_id, t.property_id, t.provider, t.name,
        l.line_date::text, sum(coalesce(l.settled_amount, l.amount))::numeric(14,2)::text as total
      from statement_lines l
      join pos_terminals t on t.id = l.pos_terminal_id
      where l.organization_id = ${organizationId}::uuid and l.kind = 'terminal'
        and l.status <> 'undone' and ${idIn('t.bank_account_id', accountIds)}
        and not exists (select 1 from statement_line_set_asides s
          where s.pos_terminal_id = l.pos_terminal_id and s.settlement_date = l.line_date
            and s.category = 'terminal_settlement' and s.released_at is null)
      group by l.pos_terminal_id, t.bank_account_id, t.property_id, t.provider, t.name, l.line_date`)
    .then((r) => r.rows)
  const settings = await settingsFor(
    db,
    rows.map((row) => row.property_id),
  )
  return rows.map((row) => ({
    posTerminalId: row.pos_terminal_id,
    bankAccountId: row.bank_account_id,
    propertyId: row.property_id,
    label: terminalLabel({ provider: row.provider, name: row.name }),
    date: row.line_date,
    total: row.total,
    windowDays: settings.get(row.property_id)?.dateWindowDays ?? 2,
  }))
}

type SetAsideArgs = {
  hotelId: string
  businessDate: string
  live: boolean
  line: PoolLine
  category: SetAsideInput['category']
  settlement: TerminalDay | null
  reason: string | null
  auto: boolean
  importJobId: string | null
  // A Paystack settlement (brick 11b): `settlement` carries its total and date; this its row.
  providerSettlementId?: string | null
}

// The write, in the caller's transaction, with the line locked and still unmatched.
export async function setAsideInTx(tx: Tx, access: Access, args: SetAsideArgs): Promise<string> {
  const { line } = args
  const paystack = args.category === 'paystack_settlement'
  const settlement = paystack ? null : args.settlement
  const [row] = await tx
    .insert(statementLineSetAsides)
    .values({
      organizationId: access.organizationId,
      statementLineId: line.id,
      propertyId: args.hotelId,
      category: args.category,
      posTerminalId: settlement?.posTerminalId ?? null,
      settlementDate: settlement?.date ?? null,
      settledTotal: (paystack ? args.settlement?.total : settlement?.total) ?? null,
      providerSettlementId: paystack ? (args.providerSettlementId ?? null) : null,
      reason: args.reason,
      auto: args.auto,
      importJobId: args.importJobId,
      byMemberId: access.memberId,
      byName: access.userName,
      businessDate: args.businessDate,
    })
    .returning({ id: statementLineSetAsides.id })
  if (!row) throw new Error('set aside not written')
  await tx.update(statementLines).set({ status: 'set_aside' }).where(eq(statementLines.id, line.id))
  // Stage 5 brick 7: a settlement moves the money from clearing to the bank in the ledger.
  const journalId =
    args.category === 'terminal_settlement' || args.category === 'paystack_settlement'
      ? await postSettlement(tx, access, line, {
          category: args.category,
          posTerminalId: settlement?.posTerminalId ?? null,
          date: settlement?.date ?? null,
          propertyId: args.settlement?.propertyId ?? args.hotelId,
        })
      : null
  if (journalId) {
    await tx
      .update(statementLineSetAsides)
      .set({ journalId })
      .where(eq(statementLineSetAsides.id, row.id))
  }
  await recordAudit(tx, access, {
    action: 'statement_line.set_aside',
    entityType: 'statement_line',
    entityId: line.id,
    propertyId: args.hotelId,
    businessDate: args.businessDate,
    reason: args.reason,
    after: {
      setAsideId: row.id,
      line: { date: line.date, from: lineFrom(line), account: lineAccount(line) },
      amount: line.amount,
      currency: line.currency,
      category: args.category,
      terminal: settlement?.label ?? null,
      settlementDate: args.settlement?.date ?? null,
      settledTotal: args.settlement?.total ?? null,
      providerSettlementId: paystack ? (args.providerSettlementId ?? null) : null,
      auto: args.auto,
      importJobId: args.importJobId,
      ...(args.auto ? {} : { exception: 'line_set_aside', liveProperty: args.live }),
    },
  })
  return row.id
}

async function lockLine(tx: Tx, access: Access, lineId: string): Promise<PoolLine> {
  const [locked] = await tx
    .select({ id: statementLines.id })
    .from(statementLines)
    .where(
      and(eq(statementLines.id, lineId), eq(statementLines.organizationId, access.organizationId)),
    )
    .for('update')
  if (!locked) throw lineNotFound()
  const [line] = await loadLines(tx, access.organizationId, sql`l.id = ${lineId}::uuid`)
  if (!line) throw lineNotFound()
  return line
}

export async function setAsideLine(
  db: MoneyDb,
  access: Access,
  raw: SetAsideInput,
): Promise<SetAsideView> {
  requireMatchWrite(access)
  const input = setAsideInputSchema.parse(raw)
  const uses = await accountUses(db, access.organizationId)
  const result = await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'set_aside', hash: hashOf(input) },
    async (tx) => {
      const hotel = await holdBookingHotel(tx, access, input.propertyId)
      const line = await lockLine(tx, access, input.lineId)
      if (!visibleAt(line, hotel.id, uses) || line.direction !== 'in') throw lineNotFound()
      if (line.status === 'matched' || line.status === 'set_aside') throw lineTaken(null, null)
      if (line.status !== 'unmatched') throw notALine()
      let settlement: TerminalDay | null = null
      let reason = input.reason?.trim() || null
      if (input.category === 'paystack_settlement') {
        if (line.kind !== 'bank' || !input.posTerminalId) throw pickSettlement()
        const days = await paystackDays(tx, access.organizationId, [line.bankAccountId ?? ''])
        settlement = days.find((d) => d.posTerminalId === input.posTerminalId) ?? null
        if (!settlement) throw settlementTaken()
        if (!dec(settlement.total).equals(line.amount) && !reason) throw reasonRequired()
      } else if (input.category === 'terminal_settlement') {
        if (line.kind !== 'bank' || !input.posTerminalId || !input.settlementDate)
          throw pickSettlement()
        const days = await terminalDays(tx, access.organizationId, [line.bankAccountId ?? ''])
        settlement =
          days.find(
            (d) => d.posTerminalId === input.posTerminalId && d.date === input.settlementDate,
          ) ?? null
        if (!settlement) throw settlementTaken()
        if (!dec(settlement.total).equals(line.amount) && !reason) throw reasonRequired()
        if (dec(settlement.total).equals(line.amount)) reason = reason ?? null
      } else if (!reason) {
        throw reasonRequired()
      }
      const id = await setAsideInTx(tx, access, {
        hotelId: hotel.id,
        businessDate: hotel.businessDate,
        live: hotel.live,
        line,
        category: input.category,
        settlement,
        providerSettlementId:
          input.category === 'paystack_settlement' ? (settlement?.posTerminalId ?? null) : null,
        reason,
        auto: false,
        importJobId: null,
      })
      return { propertyId: hotel.id, result: { id } }
    },
  )
  const [view] = await setAsideViews(db, access, uses, sql`s.id = ${result.id}::uuid`)
  if (!view) throw lineNotFound()
  return view
}

// Releases a set aside (the caller holds its line); the line goes back to Bank lines.
export async function releaseSetAside(
  tx: Tx,
  access: Access,
  setAsideId: string,
  release: { reason: string; byImport?: boolean; businessDate: string; live: boolean },
) {
  const [found] = await tx
    .select()
    .from(statementLineSetAsides)
    .where(
      and(
        eq(statementLineSetAsides.id, setAsideId),
        eq(statementLineSetAsides.organizationId, access.organizationId),
      ),
    )
  if (!found) throw lineNotFound()
  const line = await lockLine(tx, access, found.statementLineId)
  const [fresh] = await tx
    .select()
    .from(statementLineSetAsides)
    .where(eq(statementLineSetAsides.id, setAsideId))
    .for('update')
  if (!fresh || fresh.releasedAt) throw notALine()
  // Stage 5 brick 7: a signed month's lines stay; a settlement's journal is reversed.
  await requireLinesOpen(tx, [line.id])
  const releaseJournalId = await reverseSettlement(tx, access, fresh, line.date, release.reason)
  await tx
    .update(statementLineSetAsides)
    .set({
      releasedAt: new Date(),
      releasedByMemberId: access.memberId,
      releasedByName: access.userName,
      releaseReason: release.reason,
      releaseJournalId,
    })
    .where(eq(statementLineSetAsides.id, setAsideId))
  if (line.status === 'set_aside') {
    await tx
      .update(statementLines)
      .set({ status: 'unmatched' })
      .where(eq(statementLines.id, line.id))
  }
  await recordAudit(tx, access, {
    action: 'statement_line.brought_back',
    entityType: 'statement_line',
    entityId: line.id,
    propertyId: found.propertyId,
    businessDate: release.businessDate,
    reason: release.reason,
    after: {
      setAsideId,
      line: { date: line.date, from: lineFrom(line), account: lineAccount(line) },
      amount: line.amount,
      category: found.category,
      setAsideBy: found.byName,
      auto: found.auto,
      ...(release.byImport
        ? { byImport: true }
        : { exception: 'match_undone', liveProperty: release.live }),
    },
  })
  return found
}

export async function bringBack(
  db: MoneyDb,
  access: Access,
  input: { idempotencyKey: string; setAsideId: string; reason: string },
) {
  requireMatchWrite(access)
  await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'bring_back', hash: hashOf(input) },
    async (tx) => {
      const [found] = await tx
        .select({ propertyId: statementLineSetAsides.propertyId })
        .from(statementLineSetAsides)
        .where(
          and(
            eq(statementLineSetAsides.id, input.setAsideId),
            eq(statementLineSetAsides.organizationId, access.organizationId),
          ),
        )
      if (!found || !canAccess(access, found.propertyId)) throw lineNotFound()
      const hotel = await holdBookingHotel(tx, access, found.propertyId)
      await releaseSetAside(tx, access, input.setAsideId, {
        reason: input.reason.trim(),
        businessDate: hotel.businessDate,
        live: hotel.live,
      })
      return { propertyId: hotel.id, result: { ok: true } }
    },
  )
  return { ok: true }
}

// The Set aside sheet's settlement choices for a bank line: terminals settling into its account,
// days from the window before the line up to its date.
export async function settlementOptions(
  db: Reader,
  access: Access,
  input: { propertyId: string; lineId: string },
): Promise<{ items: SettlementOption[] }> {
  requireMatchRead(access)
  const hotel = await loadHotel(db, access, input.propertyId)
  const [line] = await loadLines(db, access.organizationId, sql`l.id = ${input.lineId}::uuid`)
  if (line?.kind !== 'bank' || !line.bankAccountId || line.direction !== 'in') return { items: [] }
  if (!visibleAt(line, hotel.id, await accountUses(db, access.organizationId))) return { items: [] }
  const days = await terminalDays(db, access.organizationId, [line.bankAccountId])
  const paystack = new Set(
    (await paystackDays(db, access.organizationId, [line.bankAccountId])).map((d) => {
      days.push(d)
      return d.posTerminalId
    }),
  )
  return {
    items: days
      .filter((d) => d.date <= line.date && canAccess(access, d.propertyId))
      .sort((a, b) => b.date.localeCompare(a.date) || a.label.localeCompare(b.label))
      .slice(0, 20)
      .map((d) => ({
        kind: paystack.has(d.posTerminalId) ? ('paystack' as const) : ('terminal' as const),
        posTerminalId: d.posTerminalId,
        terminal: d.label,
        date: d.date,
        total: d.total,
      })),
  }
}
