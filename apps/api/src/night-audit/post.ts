// Step 3 (spec: "Step 3: post room and tax"): every in-house stay's nights not yet charged, dated on
// or before the business date D, posted through `postRoomNight` on business date D to the folio the
// stay's routing names, exactly as check-out does (Folio B, the company folio, made if a stay billed
// to an account has none yet). One transaction per stay, in brick 10's lock order: the hotel FOR
// SHARE, the reservation, the folios (and the corporate account only when making its folio). No
// cursor: each pass asks which stays still have a night to post, so a retry, a resumed run or a
// second worker posts only what's missing; decision 0033's partial unique index is the guarantee.
import { dec, roomNightsLetter, toAmount } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { ensureCompanyFolio } from '../city-ledger/settle.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { nightAuditRuns } from '../db/schema/night-audit.ts'
import { ensureFolio, holdStay, lockFolios, type Tx } from '../folios/context.ts'
import { postRoomNight, priceNights, totalOf, unpostedNights } from '../folios/room-nights.ts'
import type { Access } from '../tenancy/access.ts'
import { type AuditDb, nextDay, type RunRow } from './context.ts'
import { pendingStayIds } from './pending.ts'

type Posted = { nights: number; gross: string }

async function countStay(db: Pick<Tx, 'update'>, runId: string, posted: Posted) {
  await db
    .update(nightAuditRuns)
    .set({
      staysDone: sql`${nightAuditRuns.staysDone} + 1`,
      staysTotal: sql`greatest(${nightAuditRuns.staysTotal}, ${nightAuditRuns.staysDone} + 1)`,
      nightsPosted: sql`${nightAuditRuns.nightsPosted} + ${posted.nights}`,
      grossPosted: sql`${nightAuditRuns.grossPosted} + ${posted.gross}::numeric`,
      updatedAt: new Date(),
    })
    .where(eq(nightAuditRuns.id, runId))
}

async function postStayInTx(
  tx: Tx,
  access: Access,
  run: Pick<RunRow, 'id' | 'businessDate'>,
  stayId: string,
  past: boolean,
): Promise<Posted> {
  const D = run.businessDate
  const money = await holdStay(tx, access, stayId)
  const { hotel, stay } = money
  // Rolled meanwhile, or the stay left: nothing to do here (the demo seed closes yesterday: `past`).
  if ((!past && hotel.businessDate !== D) || stay.status !== 'checked_in') {
    return { nights: 0, gross: '0.00' }
  }
  const locked = await lockFolios(tx, stay.id)
  const number = money.loaded.reservation.number
  const nights = await unpostedNights(tx, stay.id, nextDay(D))
  if (nights.length === 0) return { nights: 0, gross: '0.00' }
  const letter = roomNightsLetter(stay.routing)
  let target = locked.find((f) => f.letter === letter) ?? null
  if (!target && letter === 'B') target = await ensureCompanyFolio(tx, access, money)
  if (!target) target = await ensureFolio(tx, access, { stay, number }, 'A')
  const priced = await priceNights(
    tx,
    access,
    hotel,
    stay.terms as Parameters<typeof priceNights>[3],
    nights,
  )
  for (const night of priced) {
    await postRoomNight(
      tx,
      access,
      { propertyId: hotel.id, businessDate: D, folioId: target.id, stayId: stay.id },
      night,
    )
  }
  const gross = totalOf(priced)
  const net = toAmount(
    priced.reduce((sum, p) => sum.plus(p.taxes.net).plus(p.taxes.rounding), dec('0')),
  )
  await recordAudit(tx, access, {
    action: 'folio.room_nights_posted',
    entityType: 'reservation',
    entityId: money.loaded.reservation.id,
    propertyId: hotel.id,
    businessDate: D,
    after: {
      runId: run.id,
      stayId: stay.id,
      reservationNumber: number,
      folio: { id: target.id, letter: target.letter, accountId: target.corporateAccountId },
      nights: priced.map((p) => p.night.date),
      gross,
      net,
      taxTotal: toAmount(dec(gross).minus(net)),
      routing: stay.routing,
      source: 'night_audit',
      via: 'night_audit_job',
    },
  })
  // The run's progress moves in the same transaction as the postings, so a crash never leaves a
  // night posted but not counted.
  await countStay(tx, run.id, { nights: priced.length, gross })
  return { nights: priced.length, gross }
}

// A night charged meanwhile (a check-out that got in first) fails this stay's transaction on the
// index: already charged; the next pass re-reads.
const alreadyCharged = (error: unknown) =>
  isUniqueViolation(error) && violatedConstraint(error) === 'room_night_charges_once_per_night'

export async function postPass(
  db: AuditDb,
  access: Access,
  run: RunRow,
  options: { past?: boolean } = {},
): Promise<void> {
  const hotel = { id: run.propertyId }
  for (let pass = 0; pass < 3; pass++) {
    const ids = await pendingStayIds(db, access, hotel, run.businessDate)
    if (ids.length === 0) return
    if (pass === 0) {
      await db
        .update(nightAuditRuns)
        .set({
          staysTotal: sql`${nightAuditRuns.staysDone} + ${ids.length}`,
          updatedAt: new Date(),
        })
        .where(eq(nightAuditRuns.id, run.id))
    }
    for (const stayId of ids) {
      let counted = false
      try {
        counted = await db.transaction(async (tx) => {
          const posted = await postStayInTx(tx, access, run, stayId, options.past ?? false)
          return posted.nights > 0
        })
      } catch (error) {
        if (!alreadyCharged(error)) throw error
      }
      // Nothing posted for this stay (charged meanwhile, or it left): the progress still moves.
      if (!counted) await countStay(db, run.id, { nights: 0, gross: '0.00' })
    }
  }
}
