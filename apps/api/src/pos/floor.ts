// Reading the table map and checks (spec: docs/specs/stage-3-take-orders.md): an outlet's live tables
// with its open checks, most recent first, each with its lines (voided ones stay in the record, not
// on the check). Every query is filtered by the session's group and a hotel the person may see.
import {
  COMP_LABELS,
  type CompReason,
  checkTotal,
  maskReference,
  OUTLET_KINDS,
  type OutletKind,
  type PosCheck,
  type PosCheckLine,
  type PosFloor,
  posCheckInputSchema,
  posFloorInputSchema,
  reasonWords,
  terminalLabel,
} from '@vento/shared'
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import { posTerminals } from '../db/schema/finance.ts'
import { payments } from '../db/schema/folios.ts'
import { posCheckLineModifiers, posCheckLines, posChecks, posOutlets } from '../db/schema/pos.ts'
import { loadBookingHotel, type Reader } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { checkNotFound, notFound, requireOrder, type Scope } from './context.ts'
import { tablesOf } from './read.ts'

type CheckRow = typeof posChecks.$inferSelect

const outletKind = (kind: string): OutletKind =>
  (OUTLET_KINDS as readonly string[]).includes(kind) ? (kind as OutletKind) : 'restaurant'

// The checks with their live lines and each line's options, in the order they were taken.
export async function checkViews(db: Reader, rows: readonly CheckRow[]): Promise<PosCheck[]> {
  if (rows.length === 0) return []
  const lines = await db
    .select()
    .from(posCheckLines)
    .where(
      and(
        inArray(
          posCheckLines.checkId,
          rows.map((row) => row.id),
        ),
        ne(posCheckLines.status, 'voided'),
      ),
    )
    // Ids are UUID v7 made on the tablet: their order is the order the lines were taken.
    .orderBy(asc(posCheckLines.addedAt), asc(posCheckLines.id))
  const modifiers =
    lines.length === 0
      ? []
      : await db
          .select()
          .from(posCheckLineModifiers)
          .where(
            inArray(
              posCheckLineModifiers.lineId,
              lines.map((line) => line.id),
            ),
          )
          .orderBy(asc(posCheckLineModifiers.position))
  const paid = await db
    .select({
      id: payments.id,
      checkId: payments.posCheckId,
      method: payments.method,
      amount: payments.amountNgn,
      reference: payments.reference,
      terminalName: posTerminals.name,
      terminalProvider: posTerminals.provider,
      byName: payments.byName,
      occurredAt: payments.occurredAt,
      // A transfer is evidence to check until it is matched to a bank line or confirmed.
      notConfirmed: sql<boolean>`${payments.method} = 'bank_transfer'
        and not exists (select 1 from payment_matches m where m.payment_id = ${payments}.id and m.unmatched_at is null)
        and not exists (select 1 from payment_confirmations c where c.payment_id = ${payments}.id)`,
    })
    .from(payments)
    .leftJoin(posTerminals, eq(posTerminals.id, payments.posTerminalId))
    .where(
      inArray(
        payments.posCheckId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(payments.occurredAt), asc(payments.id))
  return rows.map((row) => {
    const own = lines
      .filter((line) => line.checkId === row.id)
      .map(
        (line): PosCheckLine => ({
          id: line.id,
          seat: line.seat,
          itemId: line.itemId,
          name: line.name,
          stationId: line.stationId,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          lineTotal: line.lineTotal,
          note: line.note,
          status: line.status === 'sent' ? 'sent' : 'new',
          sentAt: line.sentAt?.toISOString() ?? null,
          addedByName: line.addedByName,
          modifiers: modifiers
            .filter((modifier) => modifier.lineId === line.id)
            .map(({ optionId, name, price }) => ({ optionId, name, price })),
          comp:
            line.compedAt && line.compValue
              ? {
                  value: line.compValue,
                  reason: reasonWords(
                    COMP_LABELS[line.compReason as CompReason] ?? line.compReason ?? '',
                    line.compNote,
                  ),
                  byName: line.compedByName ?? '',
                }
              : null,
        }),
      )
    return {
      id: row.id,
      number: row.number,
      outletId: row.outletId,
      tableId: row.tableId,
      room:
        row.roomId && row.roomStayId && row.roomNumber && row.roomGuestName
          ? {
              roomId: row.roomId,
              stayId: row.roomStayId,
              number: row.roomNumber,
              guestName: row.roomGuestName,
            }
          : null,
      covers: row.covers,
      serverMemberId: row.serverMemberId,
      serverName: row.serverName,
      openedAt: row.openedAt.toISOString(),
      businessDate: row.businessDate,
      total: checkTotal(own),
      lines: own,
      status:
        row.status === 'billed' ||
        row.status === 'paid' ||
        row.status === 'merged' ||
        row.status === 'posted_to_room'
          ? row.status
          : 'open',
      billedAt: row.billedAt?.toISOString() ?? null,
      billCopies: row.billCopies,
      taxes: row.taxes,
      payments: paid
        .filter((payment) => payment.checkId === row.id)
        .map((payment) => ({
          id: payment.id,
          method: payment.method as 'cash' | 'pos_terminal' | 'bank_transfer',
          amount: payment.amount,
          reference: payment.reference ? maskReference(payment.reference) : null,
          terminal:
            payment.terminalName && payment.terminalProvider
              ? terminalLabel({ provider: payment.terminalProvider, name: payment.terminalName })
              : null,
          notConfirmed: payment.notConfirmed,
          byName: payment.byName,
          at: payment.occurredAt.toISOString(),
        })),
    }
  })
}

export async function checkView(db: Reader, scope: Scope, checkId: string): Promise<PosCheck> {
  const [row] = await db
    .select()
    .from(posChecks)
    .where(
      and(
        eq(posChecks.id, checkId),
        eq(posChecks.organizationId, scope.organizationId),
        eq(posChecks.propertyId, scope.propertyId),
      ),
    )
  if (!row) throw checkNotFound()
  const [view] = await checkViews(db, [row])
  if (!view) throw checkNotFound()
  return view
}

export async function getFloor(
  db: Reader,
  access: Access,
  input: { propertyId: string; outletId: string },
): Promise<PosFloor> {
  requireOrder(access)
  const ask = posFloorInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const [outlet] = await db
    .select()
    .from(posOutlets)
    .where(
      and(
        eq(posOutlets.organizationId, scope.organizationId),
        eq(posOutlets.propertyId, scope.propertyId),
        eq(posOutlets.id, ask.outletId),
        isNull(posOutlets.archivedAt),
      ),
    )
  if (!outlet) throw notFound('outlet')
  const [tables, rows] = await Promise.all([
    tablesOf(db, scope, [outlet.id]),
    db
      .select()
      .from(posChecks)
      .where(
        and(
          eq(posChecks.organizationId, scope.organizationId),
          eq(posChecks.propertyId, scope.propertyId),
          eq(posChecks.outletId, outlet.id),
          inArray(posChecks.status, ['open', 'billed']),
        ),
      )
      .orderBy(desc(posChecks.openedAt), desc(posChecks.id)),
  ])
  return {
    outlet: {
      id: outlet.id,
      name: outlet.name,
      kind: outletKind(outlet.kind),
      pricesIncludeTaxes: outlet.pricesIncludeTaxes,
    },
    tables: tables.get(outlet.id) ?? [],
    checks: await checkViews(db, rows),
    businessDate: hotel.businessDate,
  }
}

export async function getCheck(
  db: Reader,
  access: Access,
  input: { propertyId: string; checkId: string },
): Promise<PosCheck> {
  requireOrder(access)
  const ask = posCheckInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  return checkView(db, { organizationId: access.organizationId, propertyId: hotel.id }, ask.checkId)
}
