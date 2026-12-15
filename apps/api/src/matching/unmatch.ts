// matching.unmatch and matching.undo (spec: "Unmatch", "Undo"): the match is released (its rows
// kept, the release set once), its lines go back to the queue and the payment to Desk payments. A
// transfer nobody confirmed by hand is Not confirmed again, so the check-out gate returns (it reads
// the match state). A guest already checked out stays checked out; the payment ages again. Lock
// order as matching: the reservation, the payment, then the lines.

import { MATCH_UNDO_SECONDS } from '@vento/shared'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { requireLinesOpen } from '../bank/months.ts'
import { payments } from '../db/schema/folios.ts'
import { paymentMatches, paymentMatchLines, statementLines } from '../db/schema/matching.ts'
import { hashOf, inMoneyTransaction, type MoneyDb, type Tx } from '../folios/context.ts'
import type { Access } from '../tenancy/access.ts'
import { canAccess, requireMatchWrite } from './context.ts'
import { alreadyUnmatched, matchNotFound, notYourMatch, undoExpired } from './errors.ts'
import { holdPaymentContext } from './hold.ts'
import { paymentStay } from './match.ts'
import { idIn, lineFrom, loadLines } from './pool.ts'

// A second of grace for the network, as brick 10's posting undo.
const UNDO_GRACE_SECONDS = 2

type Release = {
  reason: string
  undo?: boolean
  // An import being undone releases its automatic matches: a fact, not an exception.
  byImport?: boolean
}

export async function releaseMatch(tx: Tx, access: Access, matchId: string, release: Release) {
  const [found] = await tx
    .select()
    .from(paymentMatches)
    .where(
      and(eq(paymentMatches.id, matchId), eq(paymentMatches.organizationId, access.organizationId)),
    )
  if (!found || !canAccess(access, found.propertyId)) throw matchNotFound()
  const where = await paymentStay(tx, access, found.paymentId)
  const money = await holdPaymentContext(tx, access, { ...where, paymentId: found.paymentId })
  await tx
    .select({ id: payments.id })
    .from(payments)
    .where(eq(payments.id, found.paymentId))
    .for('update')
  const [match] = await tx
    .select()
    .from(paymentMatches)
    .where(eq(paymentMatches.id, matchId))
    .for('update')
  if (!match || match.unmatchedAt) throw alreadyUnmatched()
  if (release.undo) {
    const age = (Date.now() - match.createdAt.getTime()) / 1000
    if (match.byMemberId !== access.memberId || match.how === 'auto') throw notYourMatch()
    if (age > MATCH_UNDO_SECONDS + UNDO_GRACE_SECONDS) throw undoExpired()
  }
  const links = await tx
    .select()
    .from(paymentMatchLines)
    .where(and(eq(paymentMatchLines.matchId, match.id), isNull(paymentMatchLines.releasedAt)))
    .orderBy(asc(paymentMatchLines.statementLineId))
  const lineIds = links.map((link) => link.statementLineId)
  if (lineIds.length) {
    await tx
      .select({ id: statementLines.id })
      .from(statementLines)
      .where(inArray(statementLines.id, lineIds))
      .orderBy(asc(statementLines.id))
      .for('update')
    // Stage 5 brick 7: a line in a signed month of its bank account stays matched.
    await requireLinesOpen(tx, lineIds)
  }
  const now = new Date()
  await tx
    .update(paymentMatches)
    .set({
      unmatchedAt: now,
      unmatchedByMemberId: access.memberId,
      unmatchedByName: access.userName,
      unmatchReason: release.reason,
      unmatchBusinessDate: money.businessDate,
    })
    .where(eq(paymentMatches.id, match.id))
  if (lineIds.length) {
    await tx
      .update(paymentMatchLines)
      .set({ releasedAt: now })
      .where(eq(paymentMatchLines.matchId, match.id))
    await tx
      .update(statementLines)
      .set({ status: 'unmatched' })
      .where(inArray(statementLines.id, lineIds))
  }
  const lines = await loadLines(tx, access.organizationId, idIn('l.id', lineIds))
  const exception = !release.undo && !release.byImport
  await recordAudit(tx, access, {
    action: 'payment.match_undone',
    entityType: 'payment_match',
    entityId: match.id,
    propertyId: match.propertyId,
    businessDate: money.businessDate,
    reason: release.undo ? null : release.reason,
    after: {
      paymentId: match.paymentId,
      reservationNumber: money.reservationNumber,
      guestName: money.guestName,
      how: match.how,
      matchedBy: match.byName,
      matchedOn: match.businessDate,
      lines: lines.map((line) => ({ date: line.date, amount: line.amount, from: lineFrom(line) })),
      ...(release.undo ? { undo: true } : {}),
      ...(release.byImport ? { byImport: true } : {}),
      ...(exception ? { exception: 'match_undone', liveProperty: money.live } : {}),
    },
  })
  return { propertyId: match.propertyId }
}

export async function unmatch(
  db: MoneyDb,
  access: Access,
  input: { idempotencyKey: string; matchId: string; reason: string },
) {
  requireMatchWrite(access)
  await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'unmatch', hash: hashOf(input) },
    async (tx) => {
      const { propertyId } = await releaseMatch(tx, access, input.matchId, {
        reason: input.reason.trim(),
      })
      return { propertyId, result: { ok: true } }
    },
  )
  return { ok: true }
}

export async function undoMatch(
  db: MoneyDb,
  access: Access,
  input: { idempotencyKey: string; matchId: string },
) {
  requireMatchWrite(access)
  await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'match_undo', hash: hashOf(input) },
    async (tx) => {
      const { propertyId } = await releaseMatch(tx, access, input.matchId, {
        reason: 'Undone',
        undo: true,
      })
      return { propertyId, result: { ok: true } }
    },
  )
  return { ok: true }
}
