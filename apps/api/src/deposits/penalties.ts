// Penalties on the folio (spec: "Cancel and no-show (brick 6, changed)"): a late cancellation, late
// change or no-show penalty is posted as a charge on the stay's Folio A in the transaction that
// records it (Folio B for a stay billed to a corporate account, brick 12), so any deposit on that folio pays it. Gross = the amount the guest was told; taxes are
// backed out as `accommodation` (the charge code's category, a legal check before the pilot). A
// waiver of a charged penalty writes its reversal. `postWaitingPenalties` is the one-time step that
// posts penalties recorded before this brick (run after migrations; idempotent).
import { roomNightsLetter, SYSTEM_CHARGES, taxLines } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { type AuditEvent, recordSystemAudit } from '../audit/record.ts'
import { companyPayerName } from '../corporate/account-row.ts'
import type { Database } from '../db/client.ts'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { folioPostings, folios } from '../db/schema/folios.ts'
import { penalties, reservationChanges, reservations, stays } from '../db/schema/reservations.ts'
import { properties } from '../db/schema/tenancy.ts'
import { loadHotel } from '../finance/context.ts'
import { rulesInForceFor } from '../finance/taxes.ts'
import { ensureFolio, lockFolios, masterFolioOf, type Tx } from '../folios/context.ts'
import { writeCharge, writeReversal } from '../folios/write.ts'
import type { Access } from '../tenancy/access.ts'

type Who = Pick<Access, 'organizationId' | 'memberId' | 'userName' | 'deviceId'>
type PenaltyRow = typeof penalties.$inferSelect

// The folio a penalty posts to: a group room's goes to the master folio; a stay billed to a corporate account sends it to its Folio B (made
// on first use as the company folio, linked to the account, when Folio B pays something), as the
// check-out sheet shows it; otherwise Folio A. The caller holds the reservation row (lock 2b); the
// folios are locked here (2d).
async function penaltyFolio(
  tx: Tx,
  who: Who,
  penalty: Pick<PenaltyRow, 'propertyId' | 'reservationId' | 'stayId'>,
  reservationNumber: string,
) {
  const locked = await lockFolios(tx, penalty.stayId)
  const money = {
    stay: {
      id: penalty.stayId,
      propertyId: penalty.propertyId,
      reservationId: penalty.reservationId,
    },
    number: reservationNumber,
  }
  const [stay] = await tx
    .select({
      billTo: stays.billToAccountId,
      routing: stays.routing,
      masterFolio: reservations.masterFolio,
    })
    .from(stays)
    .innerJoin(reservations, eq(reservations.id, stays.reservationId))
    .where(eq(stays.id, penalty.stayId))
  // A group room's penalty goes to the group's master folio with its room nights (brick 14).
  if (stay?.masterFolio && stay.routing !== 'none') {
    const master = await masterFolioOf(tx, penalty.reservationId)
    if (master) return master
  }
  const b = locked.find((row) => row.letter === 'B')
  if (stay?.billTo && b) return b
  if (stay?.billTo && roomNightsLetter(stay.routing) === 'B') {
    const [account] = await tx
      .select({ name: corporateAccounts.name })
      .from(corporateAccounts)
      .where(
        and(
          eq(corporateAccounts.id, stay.billTo),
          eq(corporateAccounts.organizationId, who.organizationId),
        ),
      )
    if (account) {
      const folio = await ensureFolio(tx, who, money, 'B', companyPayerName(account.name))
      await tx
        .update(folios)
        .set({ corporateAccountId: stay.billTo })
        .where(eq(folios.id, folio.id))
      return { ...folio, corporateAccountId: stay.billTo }
    }
  }
  return ensureFolio(tx, who, money, 'A')
}

// Posts a recorded penalty to its stay's folio (above) and marks it charged.
export async function postPenalty(
  tx: Tx,
  who: Who,
  hotel: Parameters<typeof rulesInForceFor>[2],
  penalty: Pick<
    PenaltyRow,
    'id' | 'propertyId' | 'reservationId' | 'stayId' | 'amount' | 'businessDate'
  >,
  reservationNumber: string,
): Promise<{ postingId: string; events: AuditEvent[] }> {
  const folio = await penaltyFolio(tx, who, penalty, reservationNumber)
  const rules = await rulesInForceFor(tx, who, hotel, hotel.businessDate)
  const breakdown = taxLines({
    amount: penalty.amount,
    currency: 'NGN',
    pricing: 'inclusive',
    category: SYSTEM_CHARGES.cancellation_penalty.category,
    rules,
  })
  const posting = await writeCharge(
    tx,
    who,
    { propertyId: penalty.propertyId, businessDate: hotel.businessDate },
    {
      folioId: folio.id,
      code: 'cancellation_penalty',
      breakdown,
      qty: 1,
      unitGross: breakdown.gross,
      source: 'penalty',
      serviceDate: penalty.businessDate,
      penaltyId: penalty.id,
    },
  )
  await tx
    .update(penalties)
    .set({ status: 'charged', postingId: posting.id, updatedAt: new Date() })
    .where(eq(penalties.id, penalty.id))
  return {
    postingId: posting.id,
    events: [
      {
        action: 'penalty.charged',
        entityType: 'folio',
        entityId: folio.id,
        propertyId: penalty.propertyId,
        businessDate: hotel.businessDate,
        after: {
          penaltyId: penalty.id,
          postingId: posting.id,
          reservationNumber,
          letter: folio.letter,
          ...(folio.corporateAccountId ? { corporateAccountId: folio.corporateAccountId } : {}),
          gross: breakdown.gross,
          net: breakdown.net,
          taxLines: breakdown.lines.map((l) => ({ name: l.name, amount: l.amount })),
        },
      },
    ],
  }
}

// A waiver of a charged penalty: the charge's reversal (kind void, the waiver's reason). Returns the
// reversal's id for the waiver event.
export async function reversePenalty(
  tx: Tx,
  who: Who,
  hotel: { businessDate: string },
  penalty: PenaltyRow,
  reason: string,
  approvalId: string | null,
): Promise<string | null> {
  if (!penalty.postingId) return null
  await lockFolios(tx, penalty.stayId)
  const [posting] = await tx
    .select()
    .from(folioPostings)
    .where(eq(folioPostings.id, penalty.postingId))
  if (!posting) return null
  const reversal = await writeReversal(
    tx,
    who,
    { propertyId: penalty.propertyId, businessDate: hotel.businessDate },
    posting,
    { kind: 'void', reason, approvalId },
  )
  return reversal.id
}

// Penalties left `to_charge` from before folios existed (pre-go-live data only): posted on each
// hotel's current business date, by the member who recorded them. Safe to run again.
export async function postWaitingPenalties(db: Database): Promise<number> {
  const waiting = await db
    .select({
      penalty: penalties,
      number: reservations.number,
      byMemberId: reservationChanges.byMemberId,
      byName: reservationChanges.byName,
      organizationId: penalties.organizationId,
    })
    .from(penalties)
    .innerJoin(reservations, eq(reservations.id, penalties.reservationId))
    .innerJoin(reservationChanges, eq(reservationChanges.id, penalties.changeId))
    .innerJoin(properties, eq(properties.id, penalties.propertyId))
    .where(and(eq(penalties.status, 'to_charge'), sql`${properties.archivedAt} is null`))
  let posted = 0
  for (const row of waiting) {
    // A hotel whose taxes were never set up keeps its penalties to charge until they are.
    await db
      .transaction(async (tx) => {
        await tx
          .select({ id: reservations.id })
          .from(reservations)
          .where(eq(reservations.id, row.penalty.reservationId))
          .for('update')
        const [still] = await tx
          .select({ status: penalties.status })
          .from(penalties)
          .where(eq(penalties.id, row.penalty.id))
          .for('update')
        if (still?.status !== 'to_charge') return
        const who = {
          organizationId: row.organizationId,
          // Null only for the booking site's cancels, which never record a penalty.
          memberId: row.byMemberId ?? '',
          userName: row.byName,
          deviceId: null,
        }
        // A system run: the group's every hotel, no member permissions needed.
        const scope = { organizationId: row.organizationId, allProperties: true, propertyIds: [] }
        const hotel = await loadHotel(tx, scope, row.penalty.propertyId)
        const made = await postPenalty(tx, who, hotel, row.penalty, row.number)
        for (const event of made.events) {
          await recordSystemAudit(
            tx,
            row.organizationId,
            { ...event, after: { ...(event.after as object), backfilled: true } },
            'Vento (penalties posted when folios arrived)',
          )
        }
        posted++
      })
      .catch((error: unknown) => {
        if ((error as { data?: { code?: string } })?.data?.code !== 'TAXES_NOT_SET_UP') throw error
      })
  }
  return posted
}
