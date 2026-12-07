// powerLog.save (spec: docs/specs/stage-2-power-log.md): one business date's readings at a hotel,
// online or from the phone's outbox. Saving again for the date replaces the reading (audited with
// before and after). Under an advisory lock on the hotel and date: the same key again is a no-op,
// and the latest write by the device's time wins (an older one comes back `superseded`, for the
// sync queue to show). The hotel is held FOR SHARE, so night audit can't move its business date
// meanwhile; a date outside the business date and 6 days back is refused.
import {
  dec,
  formatRateDate,
  inPowerLogWindow,
  powerLogWindow,
  type SavedPowerLog,
  type SavePowerLogInput,
  savePowerLogInputSchema,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { powerLogDays } from '../db/schema/power-log.ts'
import { shortName } from '../housekeeping/assign.ts'
import { holdBookingHotel, type Reader, type Tx } from '../reservations/context.ts'
import { type Access, scopeToProperties } from '../tenancy/access.ts'
import {
  activeGenerators,
  dateClosed,
  futureDate,
  keyUsed,
  noGenerator,
  requireManage,
  tooManyHours,
} from './context.ts'

type Ask = ReturnType<typeof savePowerLogInputSchema.parse>
type Row = typeof powerLogDays.$inferSelect

const KEY_CONSTRAINT = 'power_log_days_key_unique'
// A device clock running ahead can't win over every later reading.
const SKEW_MS = 5 * 60 * 1000

async function replay(db: Reader, access: Access, key: string): Promise<SavedPowerLog | null> {
  const [row] = await db
    .select({ businessDate: powerLogDays.businessDate })
    .from(powerLogDays)
    .where(
      and(
        eq(powerLogDays.organizationId, access.organizationId),
        eq(powerLogDays.idempotencyKey, key),
        scopeToProperties(access, powerLogDays.propertyId),
      ),
    )
  return row ? { outcome: 'unchanged', businessDate: row.businessDate, message: null } : null
}

// What the audit keeps of a reading.
const snapshot = (row: Row) => ({
  businessDate: row.businessDate,
  gridHours: row.gridHours,
  generatorHours: row.generatorHours,
  solarKwh: row.solarKwh,
  dieselUsed: row.dieselUsed,
  dieselAdded: row.dieselAdded,
  pricePerLitre: row.pricePerLitre,
  currency: row.currency,
  supplier: row.supplier,
  dip: row.dip,
  note: row.note,
  savedByName: row.savedByName,
  savedAt: row.savedAt.toISOString(),
})

async function saveInTx(tx: Tx, access: Access, ask: Ask): Promise<SavedPowerLog> {
  // Two writes for one hotel and date (or one key sent twice) wait for each other.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`power-log:${access.organizationId}:${ask.propertyId}:${ask.businessDate}`}, 0))`,
  )
  const replayed = await replay(tx, access, ask.idempotencyKey)
  if (replayed) return replayed
  const hotel = await holdBookingHotel(tx, access, ask.propertyId)
  if (ask.businessDate > hotel.businessDate) throw futureDate()
  if (!inPowerLogWindow(ask.businessDate, hotel.businessDate)) {
    const { from, to } = powerLogWindow(hotel.businessDate)
    throw dateClosed(ask.businessDate, from, to)
  }
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const generators = (await activeGenerators(tx, scope)).length
  if (dec(ask.generatorHours).greaterThan(24 * generators)) throw tooManyHours(generators)
  const delivery = dec(ask.dieselAdded).greaterThan(0)
  if (generators === 0 && (delivery || dec(ask.dieselUsed).greaterThan(0) || ask.dip)) {
    throw noGenerator()
  }

  const [current] = await tx
    .select()
    .from(powerLogDays)
    .where(
      and(
        eq(powerLogDays.organizationId, access.organizationId),
        eq(powerLogDays.propertyId, hotel.id),
        eq(powerLogDays.businessDate, ask.businessDate),
      ),
    )
    .for('update')
  const now = new Date()
  const sent = new Date(ask.occurredAt)
  const savedAt = sent.getTime() > now.getTime() + SKEW_MS ? now : sent
  if (current && current.savedAt.getTime() > savedAt.getTime()) {
    return {
      outcome: 'superseded',
      businessDate: ask.businessDate,
      message: `Power log ${formatRateDate(ask.businessDate, false)}: ${shortName(current.savedByName)}'s later reading was kept.`,
    }
  }

  const values = {
    gridHours: ask.gridHours,
    generatorHours: ask.generatorHours,
    solarKwh: ask.solarKwh,
    dieselUsed: ask.dieselUsed,
    dieselAdded: ask.dieselAdded,
    pricePerLitre: delivery ? (ask.pricePerLitre ?? null) : null,
    supplier: delivery && ask.supplier ? ask.supplier : null,
    dip: ask.dip ?? null,
    note: ask.note ? ask.note : null,
    savedByMemberId: access.memberId,
    savedByName: access.userName,
    savedAt,
    deviceId: access.deviceId,
    idempotencyKey: ask.idempotencyKey,
  }
  const [row] = current
    ? await tx.update(powerLogDays).set(values).where(eq(powerLogDays.id, current.id)).returning()
    : await tx
        .insert(powerLogDays)
        .values({ ...scope, businessDate: ask.businessDate, ...values })
        .returning()
  if (!row) throw new Error('power log not saved')
  await recordAudit(tx, access, {
    action: current ? 'power_log.changed' : 'power_log.logged',
    entityType: 'power_log_day',
    entityId: row.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    before: current ? snapshot(current) : null,
    after: snapshot(row),
  })
  return { outcome: 'applied', businessDate: ask.businessDate, message: null }
}

export async function savePowerLog(
  db: Pick<Database, 'transaction' | 'select'>,
  access: Access,
  input: SavePowerLogInput,
): Promise<SavedPowerLog> {
  requireManage(access)
  const ask = savePowerLogInputSchema.parse(input)
  try {
    return await db.transaction((tx) => saveInTx(tx, access, ask))
  } catch (error) {
    // The key is already a reading's for another date or hotel: the device reused it.
    if (isUniqueViolation(error) && violatedConstraint(error) === KEY_CONSTRAINT) {
      const again = await replay(db, access, ask.idempotencyKey)
      if (again) return again
      throw keyUsed()
    }
    throw error
  }
}
