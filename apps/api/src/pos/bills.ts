// Bill, split and merge (spec: docs/specs/stage-3-bills-and-payments.md). Each runs from a tablet's
// outbox (offline too) in one transaction under the hotel's share lock and the check rows' locks
// (the lower id first when two are held), and its key is recorded (pos_check_commands), so a resend
// is a no-op. A bill freezes what the total includes; any later change to the check clears it.

import { ORPCError } from '@orpc/server'
import {
  type BillInput,
  billInputSchema,
  dec,
  type MergeInput,
  mergeInputSchema,
  POS_MAX_COVERS,
  type PosCheck,
  type PosChecks,
  type SplitInput,
  splitInputSchema,
  taxLines,
  toAmount,
} from '@vento/shared'
import { and, eq, inArray, ne } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { payments } from '../db/schema/folios.ts'
import {
  posCheckCommands,
  posCheckLines,
  posChecks,
  posItems,
  posOutlets,
} from '../db/schema/pos.ts'
import { loadHotel } from '../finance/context.ts'
import { rulesInForceFor } from '../finance/taxes.ts'
import type { Tx } from '../reservations/context.ts'
import { holdBookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { happenedAt, holdCheck, takeNumber } from './checks.ts'
import {
  checkClosed,
  checkHasPayments,
  checkNotFound,
  exclusiveOutlet,
  idReused,
  mergeProblem,
  nothingToBill,
  requireBill,
  splitProblem,
} from './context.ts'
import { checkView, checkViews } from './floor.ts'

type Db = Pick<Database, 'transaction'>
type CheckRow = typeof posChecks.$inferSelect

const audit = (
  tx: Tx,
  access: Access,
  hotel: { id: string; businessDate: string; live: boolean },
  checkId: string,
  action: string,
  event: { before?: unknown; after?: unknown; reason?: string | null; exception?: string },
) =>
  recordAudit(tx, access, {
    action: `pos_check.${action}`,
    entityType: 'pos_check',
    entityId: checkId,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    before: event.before,
    after: event.exception
      ? { ...(event.after as object), exception: event.exception, liveProperty: hotel.live }
      : event.after,
    reason: event.reason ?? null,
  })

export async function keySeen(tx: Tx, checkId: string, key: string) {
  const [row] = await tx
    .select({ kind: posCheckCommands.kind })
    .from(posCheckCommands)
    .where(and(eq(posCheckCommands.checkId, checkId), eq(posCheckCommands.commandKey, key)))
  return Boolean(row)
}

export const remember = (
  tx: Tx,
  scope: { organizationId: string; propertyId: string },
  checkId: string,
  key: string,
  kind: 'bill' | 'split' | 'merge' | 'post',
) => tx.insert(posCheckCommands).values({ ...scope, checkId, commandKey: key, kind })

const liveStatus = (check: Pick<CheckRow, 'status'>) => {
  if (check.status === 'paid' || check.status === 'merged' || check.status === 'posted_to_room')
    throw checkClosed()
}

async function hasPayments(tx: Tx, checkId: string) {
  const [row] = await tx
    .select({ id: payments.id })
    .from(payments)
    .where(eq(payments.posCheckId, checkId))
    .limit(1)
  return Boolean(row)
}

// What the all-in total includes: each tax category's lines backed out by the rules in force.
async function taxesFor(
  tx: Tx,
  access: Access,
  hotel: { id: string; businessDate: string },
  checkId: string,
) {
  const lines = await tx
    .select({ total: posCheckLines.lineTotal, category: posItems.taxCategory })
    .from(posCheckLines)
    .innerJoin(posItems, eq(posItems.id, posCheckLines.itemId))
    .where(and(eq(posCheckLines.checkId, checkId), ne(posCheckLines.status, 'voided')))
  try {
    const rules = await rulesInForceFor(
      tx,
      access,
      await loadHotel(tx, access, hotel.id),
      hotel.businessDate,
    )
    const groups = new Map<string, ReturnType<typeof dec>>()
    for (const line of lines) {
      groups.set(line.category, (groups.get(line.category) ?? dec('0')).plus(line.total))
    }
    let net = dec('0')
    let rounding = dec('0')
    // By tax, keeping its name: the ledger posts each to the tax's account (Stage 5 brick 2).
    const named = new Map<string, { name: string; amount: ReturnType<typeof dec> }>()
    for (const [category, total] of groups) {
      if (total.isZero()) continue
      const breakdown = taxLines({
        amount: toAmount(total),
        currency: 'NGN',
        pricing: 'inclusive',
        category: category as 'food' | 'beverage' | 'exempt',
        rules,
      })
      net = net.plus(breakdown.net)
      rounding = rounding.plus(breakdown.rounding)
      for (const line of breakdown.lines) {
        const seen = named.get(line.taxId)
        named.set(line.taxId, {
          name: line.name,
          amount: (seen?.amount ?? dec('0')).plus(line.amount),
        })
      }
    }
    return {
      net: toAmount(net),
      lines: [...named].map(([taxId, line]) => ({
        taxId,
        name: line.name,
        amount: toAmount(line.amount),
      })),
      rounding: toAmount(rounding),
    }
  } catch (error) {
    if (!(error instanceof ORPCError) || error.status >= 500) throw error
    // Taxes not set up: the bill still prints, saying only that the total includes them.
    return null
  }
}

// Bill: the first print makes the check billed (its tax breakdown frozen); every later print is a
// reprint, counted, audited and an exception ("REPRINT · copy 2").
export async function bill(db: Db, access: Access, input: BillInput): Promise<PosCheck> {
  requireBill(access)
  const ask = billInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const { hotel, scope, check } = await holdCheck(tx, access, ask.propertyId, ask.checkId)
    if (await keySeen(tx, check.id, ask.idempotencyKey)) return checkView(tx, scope, check.id)
    liveStatus(check)
    const [outlet] = await tx
      .select({ name: posOutlets.name, all: posOutlets.pricesIncludeTaxes })
      .from(posOutlets)
      .where(eq(posOutlets.id, check.outletId))
    if (outlet && !outlet.all) throw exclusiveOutlet(outlet.name)
    const view = await checkView(tx, scope, check.id)
    if (view.lines.length === 0) throw nothingToBill()
    const copies = check.billCopies + 1
    const at = happenedAt(ask.occurredAt)
    if (check.status === 'open') {
      await tx
        .update(posChecks)
        .set({
          status: 'billed',
          billedAt: at,
          billCopies: copies,
          taxes: await taxesFor(tx, access, hotel, check.id),
        })
        .where(eq(posChecks.id, check.id))
    } else {
      await tx.update(posChecks).set({ billCopies: copies }).where(eq(posChecks.id, check.id))
    }
    await remember(tx, scope, check.id, ask.idempotencyKey, 'bill')
    await audit(tx, access, hotel, check.id, copies > 1 ? 'bill_reprinted' : 'billed', {
      after: { number: check.number, copy: copies, total: view.total, lines: view.lines.length },
      ...(copies > 1 ? { exception: 'pos_bill_reprinted' } : {}),
    })
    return checkView(tx, scope, check.id)
  })
}

// Split: each part is a new check on the same table with its lines moved onto it. What is left stays
// on the original; every check is open again, to be billed on its own. Totals add up exactly: lines
// move whole, with their prices, so nothing is recomputed.
export async function split(db: Db, access: Access, input: SplitInput): Promise<PosChecks> {
  requireBill(access)
  const ask = splitInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const { hotel, scope, check } = await holdCheck(tx, access, ask.propertyId, ask.checkId)
    if (await keySeen(tx, check.id, ask.idempotencyKey))
      return answer(tx, scope, [check.id, ...ask.parts.map((p) => p.id)])
    liveStatus(check)
    if (await hasPayments(tx, check.id)) throw checkHasPayments()
    const wanted = ask.parts.flatMap((part) => part.lineIds)
    if (new Set(wanted).size !== wanted.length) throw splitProblem('Each item goes to one check.')
    const own = await tx
      .select()
      .from(posCheckLines)
      .where(and(eq(posCheckLines.checkId, check.id), ne(posCheckLines.status, 'voided')))
    if (!wanted.every((id) => own.some((line) => line.id === id))) {
      throw splitProblem("One of those items isn't on this check. Refresh the check.")
    }
    if (wanted.length >= own.length) throw splitProblem('Leave at least one item on this check.')
    for (const part of ask.parts) {
      const [taken] = await tx
        .select({ id: posChecks.id })
        .from(posChecks)
        .where(eq(posChecks.id, part.id))
      if (taken) throw idReused()
    }
    const at = happenedAt(ask.occurredAt)
    const made: { id: string; number: number; lines: number }[] = []
    for (const part of ask.parts) {
      const number = await takeNumber(tx, scope, 'check')
      await tx.insert(posChecks).values({
        id: part.id,
        ...scope,
        outletId: check.outletId,
        tableId: check.tableId,
        // A room-service order's parts stay with its room (brick 6b).
        roomId: check.roomId,
        roomStayId: check.roomStayId,
        roomNumber: check.roomNumber,
        roomGuestName: check.roomGuestName,
        number,
        covers: 1,
        serverMemberId: check.serverMemberId,
        serverName: check.serverName,
        businessDate: check.businessDate,
        openedAt: at,
        openedByDeviceId: access.deviceId,
        splitFromId: check.id,
      })
      await tx
        .update(posCheckLines)
        .set({ checkId: part.id })
        .where(inArray(posCheckLines.id, part.lineIds))
      made.push({ id: part.id, number, lines: part.lineIds.length })
    }
    await tx
      .update(posChecks)
      .set({ status: 'open', billedAt: null, billCopies: 0, taxes: null })
      .where(eq(posChecks.id, check.id))
    await remember(tx, scope, check.id, ask.idempotencyKey, 'split')
    await audit(tx, access, hotel, check.id, 'split', {
      before: { number: check.number, status: check.status },
      after: { number: check.number, newChecks: made },
    })
    return answer(tx, scope, [check.id, ...made.map((row) => row.id)])
  })
}

// Merge: every line of `fromCheckId` moves onto `checkId`, which keeps its table; the first is closed
// as merged. Both unpaid, at the same outlet.
export async function merge(db: Db, access: Access, input: MergeInput): Promise<PosChecks> {
  requireBill(access)
  const ask = mergeInputSchema.parse(input)
  if (ask.checkId === ask.fromCheckId) throw mergeProblem('Pick two different checks.')
  return db.transaction(async (tx) => {
    // The lower id first, so two merges the other way round can't wait for each other.
    const [first, second] = [ask.checkId, ask.fromCheckId].sort()
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    const scope = { organizationId: access.organizationId, propertyId: hotel.id }
    const lockedRows = await tx
      .select()
      .from(posChecks)
      .where(
        and(
          inArray(posChecks.id, [first ?? '', second ?? '']),
          eq(posChecks.organizationId, scope.organizationId),
          eq(posChecks.propertyId, scope.propertyId),
        ),
      )
      .orderBy(posChecks.id)
      .for('update')
    const target = lockedRows.find((row) => row.id === ask.checkId)
    const from = lockedRows.find((row) => row.id === ask.fromCheckId)
    if (!target || !from) throw checkNotFound()
    if (await keySeen(tx, target.id, ask.idempotencyKey))
      return answer(tx, scope, [target.id, from.id])
    liveStatus(target)
    liveStatus(from)
    if (target.outletId !== from.outletId) throw mergeProblem('Both checks must be at one outlet.')
    if (target.roomStayId !== from.roomStayId)
      throw mergeProblem('Both orders must be for one room.')
    if ((await hasPayments(tx, target.id)) || (await hasPayments(tx, from.id))) {
      throw checkHasPayments()
    }
    const moved = await tx
      .update(posCheckLines)
      .set({ checkId: target.id })
      .where(eq(posCheckLines.checkId, from.id))
      .returning({ id: posCheckLines.id })
    await tx
      .update(posChecks)
      .set({
        status: 'open',
        billedAt: null,
        billCopies: 0,
        taxes: null,
        covers: Math.min(POS_MAX_COVERS, target.covers + from.covers),
      })
      .where(eq(posChecks.id, target.id))
    await tx
      .update(posChecks)
      .set({ status: 'merged', mergedIntoId: target.id })
      .where(eq(posChecks.id, from.id))
    await remember(tx, scope, target.id, ask.idempotencyKey, 'merge')
    await audit(tx, access, hotel, target.id, 'merged', {
      before: { number: target.number },
      after: { number: target.number, mergedNumber: from.number, lines: moved.length },
    })
    return answer(tx, scope, [target.id, from.id])
  })
}

async function answer(
  tx: Tx,
  scope: { organizationId: string; propertyId: string },
  ids: string[],
): Promise<PosChecks> {
  const rows = await tx
    .select()
    .from(posChecks)
    .where(
      and(
        inArray(posChecks.id, ids),
        eq(posChecks.organizationId, scope.organizationId),
        eq(posChecks.propertyId, scope.propertyId),
      ),
    )
  return { checks: await checkViews(tx, rows) }
}
