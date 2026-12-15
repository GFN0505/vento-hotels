// matching.match and the automatic matcher's one write (spec: "Manual match and accept",
// "Matching locks"): in one transaction, the payment's reservation lock (holdStay, as brick 10's
// confirm and check-out, so a check-out and an unmatch never interleave), then the payment, then
// the lines in id order FOR UPDATE. Each line must still be unmatched; the payment not voided or
// matched; amounts agree (transfers exactly, POS within the fee band); lines inside the date
// window or a reason given. Nobody matches a payment they took.
import {
  CONFIDENCE_LABELS,
  type Confidence,
  daysFrom,
  dec,
  type MatchHow,
  type MatchInput,
  type MatchRule,
  type MatchView,
  maskReference,
  matchInputSchema,
  sumAmounts,
  toAmount,
  withinFeeBand,
} from '@vento/shared'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { folios, payments } from '../db/schema/folios.ts'
import { paymentMatches, paymentMatchLines, statementLines } from '../db/schema/matching.ts'
import {
  hashOf,
  inMoneyTransaction,
  type MoneyDb,
  type Reader,
  type Tx,
} from '../folios/context.ts'
import { type Access, scopeToProperties } from '../tenancy/access.ts'
import { canAccess, loadHotel, requireMatchWrite, settingsFor } from './context.ts'
import {
  amountsDiffer,
  lineNotFound,
  lineTaken,
  notALine,
  outOfWindow,
  paymentNotFound,
  paymentTaken,
  paymentVoided,
  selfMatch,
  tooManyLines,
  wrongAccount,
} from './errors.ts'
import { holdPaymentContext } from './hold.ts'
import { idIn, lineFrom, loadLines, loadPayments, type PoolLine, type PoolPayment } from './pool.ts'
import { matchViews } from './read-matches.ts'

// The payment's stay, in the member's organization and hotels.
export async function paymentStay(db: Reader, access: Access, paymentId: string) {
  const [row] = await db
    .select({ stayId: folios.stayId, propertyId: payments.propertyId })
    .from(payments)
    .leftJoin(folios, eq(folios.id, payments.folioId))
    .where(
      and(
        eq(payments.id, paymentId),
        eq(payments.organizationId, access.organizationId),
        scopeToProperties(access, payments.propertyId),
      ),
    )
  if (!row) throw paymentNotFound()
  return row
}

// Who holds a line now, for "This line was just matched by Kunle Ade to Mrs Claire Dubois' payment."
// Names are given only when the caller can see that payment's hotel (or the set aside's).
async function holderOf(db: Reader, access: Access, lineId: string) {
  const [row] = await db
    .execute<{ by_name: string | null; guest: string | null; property_id: string | null }>(sql`
      select coalesce(m.by_name, s.by_name) as by_name, coalesce(m.property_id, s.property_id) as property_id,
        case when m.id is null then null else concat_ws(' ', g.title, g.first_name, g.last_name) end as guest
      from statement_lines l
      left join payment_match_lines ml on ml.statement_line_id = l.id and ml.released_at is null
      left join payment_matches m on m.id = ml.match_id
      left join payments p on p.id = m.payment_id
      left join folios f on f.id = p.folio_id
      left join stays st on st.id = f.stay_id
      left join guests g on g.id = st.guest_id
      left join statement_line_set_asides s on s.statement_line_id = l.id and s.released_at is null
      where l.id = ${lineId}::uuid`)
    .then((r) => r.rows)
  if (!row?.property_id || !canAccess(access, row.property_id)) return undefined
  return row
}

export type MatchArgs = {
  paymentId: string
  lineIds: readonly string[]
  how: MatchHow
  rule?: MatchRule | null
  confidence?: Confidence | null
  importJobId?: string | null
  reason?: string | undefined
  // The automatic matcher: never waits for a line a person is matching, and gives up quietly.
  auto?: boolean
}

type Checked = { payment: PoolPayment; lines: PoolLine[] }

async function lockAndCheck(tx: Tx, access: Access, args: MatchArgs): Promise<Checked | null> {
  await tx
    .select({ id: payments.id })
    .from(payments)
    .where(eq(payments.id, args.paymentId))
    .for('update')
  const [payment] = await loadPayments(
    tx,
    access.organizationId,
    sql`p.id = ${args.paymentId}::uuid`,
  )
  if (!payment) {
    if (args.auto) return null
    const [voided] = await tx
      .select({ at: payments.createdAt })
      .from(payments)
      .where(eq(payments.reversesId, args.paymentId))
    if (voided) {
      throw paymentVoided(
        voided.at.toLocaleTimeString('en-GB', {
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'Africa/Lagos',
        }),
      )
    }
    throw paymentNotFound()
  }
  const [active] = await tx
    .select({ byName: paymentMatches.byName })
    .from(paymentMatches)
    .where(
      and(eq(paymentMatches.paymentId, payment.id), sql`${paymentMatches.unmatchedAt} is null`),
    )
  if (active) {
    if (args.auto) return null
    throw paymentTaken(active.byName)
  }
  const ids = [...new Set(args.lineIds)].sort()
  const locked = await tx
    .select({ id: statementLines.id })
    .from(statementLines)
    .where(
      and(
        inArray(statementLines.id, ids),
        eq(statementLines.organizationId, access.organizationId),
      ),
    )
    .orderBy(asc(statementLines.id))
    .for('update', args.auto ? { skipLocked: true } : {})
  if (locked.length !== ids.length) {
    if (args.auto) return null
    throw lineNotFound()
  }
  const lines = await loadLines(tx, access.organizationId, idIn('l.id', ids))
  for (const line of lines) {
    // Money out (Stage 5 brick 7) is matched in Money out, never to a desk payment.
    if (line.direction !== 'in') {
      if (args.auto) return null
      throw lineNotFound()
    }
    if (line.status !== 'unmatched') {
      if (args.auto) return null
      if (line.status === 'undone') throw notALine()
      const holder = await holderOf(tx, access, line.id)
      throw lineTaken(holder?.by_name ?? null, holder?.guest ?? null)
    }
  }
  return { payment, lines }
}

function checkAgreement(
  checked: Checked,
  settings: { posFeeMaxPercent: string; dateWindowDays: number },
  reason: string | undefined,
) {
  const { payment, lines } = checked
  const transfer = payment.method === 'bank_transfer'
  for (const line of lines) {
    const ok = transfer
      ? line.kind === 'bank' &&
        line.bankAccountId === payment.bankAccountId &&
        line.currency === payment.currency
      : line.kind === 'terminal' && line.propertyId === payment.propertyId
    if (!ok) throw wrongAccount()
  }
  const gross = sumAmounts(lines.map((line) => line.amount))
  let agrees = dec(gross).equals(payment.amount)
  if (!agrees && !transfer && lines.every((line) => line.settledAmount !== null)) {
    const settled = sumAmounts(lines.map((line) => line.settledAmount ?? '0'))
    agrees = withinFeeBand(payment.amount, settled, settings.posFeeMaxPercent)
  }
  if (!agrees) {
    throw amountsDiffer(toAmount(dec(gross).minus(payment.amount).abs()), payment.currency)
  }
  const furthest = Math.max(
    ...lines.map((line) => Math.abs(daysFrom(line.date, payment.businessDate))),
  )
  if (furthest > settings.dateWindowDays && !reason?.trim()) throw outOfWindow(furthest)
  return furthest > settings.dateWindowDays
}

// The write itself, in the caller's transaction; returns the match id (null when the automatic
// matcher found the pairing gone).
export async function matchInTx(tx: Tx, access: Access, args: MatchArgs): Promise<string | null> {
  if (args.lineIds.length < 1 || args.lineIds.length > 3) throw tooManyLines()
  const where = await paymentStay(tx, access, args.paymentId)
  const money = await holdPaymentContext(tx, access, { ...where, paymentId: args.paymentId })
  const checked = await lockAndCheck(tx, access, args)
  if (!checked) return null
  const { payment, lines } = checked
  if (!args.auto && payment.byMemberId === access.memberId) throw selfMatch(payment.method)
  const settings = (await settingsFor(tx, [payment.propertyId])).get(payment.propertyId)
  if (!settings) throw new Error('matching settings missing')
  let outside: boolean
  try {
    outside = checkAgreement(checked, settings, args.reason)
  } catch (error) {
    if (args.auto) return null
    throw error
  }
  const [match] = await tx
    .insert(paymentMatches)
    .values({
      organizationId: access.organizationId,
      propertyId: payment.propertyId,
      paymentId: payment.id,
      kind: payment.method === 'bank_transfer' ? 'transfer' : 'pos',
      how: args.how,
      rule: args.how === 'auto' ? (args.rule ?? 'reference') : null,
      importJobId: args.importJobId ?? null,
      byMemberId: access.memberId,
      byName: access.userName,
      businessDate: money.businessDate,
      outOfWindowReason: outside ? (args.reason?.trim() ?? null) : null,
    })
    .returning({ id: paymentMatches.id })
  if (!match) throw new Error('match not written')
  await tx.insert(paymentMatchLines).values(
    lines.map((line) => ({
      organizationId: access.organizationId,
      matchId: match.id,
      statementLineId: line.id,
    })),
  )
  await tx
    .update(statementLines)
    .set({ status: 'matched' })
    .where(
      inArray(
        statementLines.id,
        lines.map((line) => line.id),
      ),
    )
  await recordAudit(tx, access, {
    action: 'payment.matched',
    entityType: 'payment_match',
    entityId: match.id,
    propertyId: payment.propertyId,
    businessDate: money.businessDate,
    reason: outside ? (args.reason?.trim() ?? null) : null,
    after: {
      paymentId: payment.id,
      reservationNumber: payment.reservationNumber,
      guestName: payment.guestName,
      method: payment.method,
      amount: payment.amount,
      currency: payment.currency,
      reference:
        payment.method === 'pos_terminal'
          ? payment.reference
          : payment.reference
            ? maskReference(payment.reference)
            : null,
      takenBy: payment.byName,
      lines: lines.map((line) => ({
        id: line.id,
        date: line.date,
        amount: line.amount,
        from: lineFrom(line),
      })),
      how: args.how,
      rule: args.how === 'auto' ? (args.rule ?? 'reference') : null,
      confidence: args.confidence ? CONFIDENCE_LABELS[args.confidence] : null,
      importJobId: args.importJobId ?? null,
      outOfWindowReason: outside ? (args.reason?.trim() ?? null) : null,
    },
  })
  return match.id
}

export async function matchPayment(
  db: MoneyDb,
  access: Access,
  raw: MatchInput,
): Promise<MatchView> {
  requireMatchWrite(access)
  const input = matchInputSchema.parse(raw)
  await loadHotel(db, access, input.propertyId)
  // The payment's own hotel must be open for writes (it may differ on a shared account).
  const where = await paymentStay(db, access, input.paymentId)
  await loadHotel(db, access, where.propertyId, { write: true })
  const result = await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'match', hash: hashOf(input) },
    async (tx) => {
      const id = await matchInTx(tx, access, {
        paymentId: input.paymentId,
        lineIds: input.lineIds,
        how: input.how,
        reason: input.reason,
      })
      if (!id) throw new Error('match not written')
      const where = await paymentStay(tx, access, input.paymentId)
      return { propertyId: where.propertyId, result: { matchId: id } }
    },
  )
  const [view] = await matchViews(db, access, sql`m.id = ${result.matchId}::uuid`)
  if (!view) throw paymentNotFound()
  return view
}
