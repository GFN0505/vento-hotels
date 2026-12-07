// powerLog.save (spec: docs/specs/stage-2-power-log.md): one business date's readings at a hotel,
// online or from the phone's outbox. Saving again for the date replaces the reading (audited with
// before and after).
// - Keys: every key's answer is kept in power_log_saves under the key's advisory lock, so a late
//   retry gets the same answer, and the same key asking for anything else (another hotel, date or
//   figures, compared by a request hash) is refused IDEMPOTENCY_CONFLICT.
// - Who wins: under the hotel and date's advisory lock, an online save is timed when it is applied;
//   an outbox command keeps the phone's time, never later than its arrival. A write older than the
//   reading in force changes nothing and says so (`superseded`, kept in the Sync queue).
// - The hotel is held FOR SHARE, so night audit can't move its business date meanwhile; dates
//   outside the business date and 6 days back are refused.
// - Diesel fields need a generator, except figures sent back unchanged (a generator archived since).
// - On a day night audit has closed, changing diesel used, added, its price or the dip needs a
//   reason and is an exception on the owner's report and Leakage.
import { createHash } from 'node:crypto'
import {
  dec,
  formatMoney,
  formatQuantity,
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
import { isUniqueViolation } from '../db/errors.ts'
import { dayCloses } from '../db/schema/night-audit.ts'
import { powerLogDays, powerLogSaves } from '../db/schema/power-log.ts'
import { shortName } from '../housekeeping/assign.ts'
import { type BookingHotel, holdBookingHotel, type Tx } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import {
  activeGenerators,
  dateClosed,
  dipOverTanks,
  futureDate,
  keyUsed,
  noGenerator,
  reasonNeeded,
  requireManage,
  tooManyHours,
} from './context.ts'

type Ask = ReturnType<typeof savePowerLogInputSchema.parse>
type Row = typeof powerLogDays.$inferSelect

// What the device asked for, as a hash: a resend with the same key must ask for the same reading.
export function powerLogRequestHash(ask: Ask): string {
  const fields = {
    propertyId: ask.propertyId,
    businessDate: ask.businessDate,
    gridHours: ask.gridHours,
    generatorHours: ask.generatorHours,
    solarKwh: ask.solarKwh,
    dieselUsed: ask.dieselUsed,
    dieselAdded: ask.dieselAdded,
    pricePerLitre: ask.pricePerLitre ?? null,
    supplier: ask.supplier || null,
    dip: ask.dip ?? null,
    note: ask.note || null,
    reason: ask.reason || null,
  }
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex')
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

const lock = (tx: Tx, key: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`)

// The diesel figures as they would be stored, to compare with the reading in force.
function dieselOf(ask: Ask) {
  const delivery = dec(ask.dieselAdded).greaterThan(0)
  return {
    dieselUsed: ask.dieselUsed,
    dieselAdded: ask.dieselAdded,
    pricePerLitre: delivery ? (ask.pricePerLitre ?? null) : null,
    dip: ask.dip ?? null,
  }
}
type Diesel = ReturnType<typeof dieselOf>

const NONE: Diesel = { dieselUsed: '0.0', dieselAdded: '0.0', pricePerLitre: null, dip: null }

const dieselChanges = (before: Diesel, after: Diesel) =>
  (Object.keys(after) as (keyof Diesel)[]).filter((key) => before[key] !== after[key])

// "diesel used 810 → 600 L, dip – → 18,000 L"
function changeWords(before: Diesel, after: Diesel): string {
  const litres = (v: string | null) => (v === null ? '–' : formatQuantity(v))
  const money = (v: string | null) =>
    v === null ? '–' : formatMoney({ amount: v, currency: 'NGN' })
  const labels: Record<keyof Diesel, string> = {
    dieselUsed: 'diesel used',
    dieselAdded: 'diesel added',
    pricePerLitre: 'price per litre',
    dip: 'dip',
  }
  return dieselChanges(before, after)
    .map((key) =>
      key === 'pricePerLitre'
        ? `${labels[key]} ${money(before[key])} → ${money(after[key])}`
        : `${labels[key]} ${litres(before[key])} → ${litres(after[key])} L`,
    )
    .join(', ')
}

async function closedOn(tx: Tx, hotel: BookingHotel, organizationId: string, date: string) {
  const [close] = await tx
    .select({ id: dayCloses.id })
    .from(dayCloses)
    .where(
      and(
        eq(dayCloses.organizationId, organizationId),
        eq(dayCloses.propertyId, hotel.id),
        eq(dayCloses.businessDate, date),
      ),
    )
  return Boolean(close)
}

async function saveInTx(tx: Tx, access: Access, ask: Ask, queued: boolean): Promise<SavedPowerLog> {
  // One key at a time: a resend waits for the first and gets its answer.
  await lock(tx, `power-log-key:${access.organizationId}:${ask.idempotencyKey}`)
  const hotel = await holdBookingHotel(tx, access, ask.propertyId)
  const hash = powerLogRequestHash(ask)
  const [prior] = await tx
    .select()
    .from(powerLogSaves)
    .where(
      and(
        eq(powerLogSaves.organizationId, access.organizationId),
        eq(powerLogSaves.idempotencyKey, ask.idempotencyKey),
      ),
    )
  if (prior) {
    if (
      prior.requestHash !== hash ||
      prior.propertyId !== hotel.id ||
      prior.businessDate !== ask.businessDate
    ) {
      throw keyUsed()
    }
    return {
      outcome: prior.outcome === 'applied' ? 'unchanged' : 'superseded',
      businessDate: prior.businessDate,
      message: prior.message,
    }
  }
  const remember = async (answer: SavedPowerLog) => {
    await tx.insert(powerLogSaves).values({
      organizationId: access.organizationId,
      propertyId: hotel.id,
      businessDate: ask.businessDate,
      idempotencyKey: ask.idempotencyKey,
      requestHash: hash,
      outcome: answer.outcome === 'superseded' ? 'superseded' : 'applied',
      message: answer.message,
    })
    return answer
  }

  if (ask.businessDate > hotel.businessDate) throw futureDate()
  if (!inPowerLogWindow(ask.businessDate, hotel.businessDate)) {
    const { from, to } = powerLogWindow(hotel.businessDate)
    throw dateClosed(ask.businessDate, from, to)
  }
  // Two writes for one hotel and date are applied one after the other.
  await lock(tx, `power-log:${access.organizationId}:${hotel.id}:${ask.businessDate}`)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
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

  // Timed now, in the order writes are applied; a phone's time never later than that.
  const arrived = new Date()
  const sent = queued && ask.occurredAt ? new Date(ask.occurredAt) : arrived
  const savedAt = sent.getTime() < arrived.getTime() ? sent : arrived
  if (current && current.savedAt.getTime() > savedAt.getTime()) {
    return remember({
      outcome: 'superseded',
      businessDate: ask.businessDate,
      message: `Power log ${formatRateDate(ask.businessDate, false)} not changed: ${shortName(current.savedByName)} saved a later reading, so it was kept.`,
    })
  }

  const generators = await activeGenerators(tx, scope)
  const capacity = generators.reduce((sum, g) => sum + g.tankLitres, 0)
  const before: Diesel = current
    ? {
        dieselUsed: current.dieselUsed,
        dieselAdded: current.dieselAdded,
        pricePerLitre: current.pricePerLitre,
        dip: current.dip,
      }
    : NONE
  const after = dieselOf(ask)
  const changed = dieselChanges(before, after)
  const hoursKept = current?.generatorHours === ask.generatorHours
  if (dec(ask.generatorHours).greaterThan(24 * generators.length) && !hoursKept) {
    throw tooManyHours(generators.length)
  }
  // With no generator (archived since), diesel figures may only come back as they were.
  if (generators.length === 0 && changed.length > 0) throw noGenerator()
  if (changed.includes('dip') && after.dip !== null && dec(after.dip).greaterThan(capacity)) {
    throw dipOverTanks(capacity)
  }
  const afterAudit =
    current !== undefined &&
    changed.length > 0 &&
    (await closedOn(tx, hotel, access.organizationId, ask.businessDate))
  if (afterAudit && !ask.reason) throw reasonNeeded()

  const values = {
    gridHours: ask.gridHours,
    generatorHours: ask.generatorHours,
    solarKwh: ask.solarKwh,
    ...after,
    supplier: dec(ask.dieselAdded).greaterThan(0) && ask.supplier ? ask.supplier : null,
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
    reason: afterAudit ? (ask.reason ?? null) : null,
    before: current ? snapshot(current) : null,
    after: {
      ...snapshot(row),
      ...(afterAudit
        ? {
            exception: 'power_log_changed_after_audit',
            liveProperty: hotel.liveSince !== null,
            words: `Power log ${formatRateDate(ask.businessDate, false)} changed after night audit · ${changeWords(before, after)}`,
          }
        : {}),
    },
  })
  return remember({ outcome: 'applied', businessDate: ask.businessDate, message: null })
}

export async function savePowerLog(
  db: Pick<Database, 'transaction' | 'select'>,
  access: Access,
  input: SavePowerLogInput,
): Promise<SavedPowerLog> {
  requireManage(access)
  const ask = savePowerLogInputSchema.parse(input)
  // Only the phone's outbox sends its time: its device time counts (kept to the arrival time).
  const queued = ask.occurredAt !== undefined
  try {
    return await db.transaction((tx) => saveInTx(tx, access, ask, queued))
  } catch (error) {
    // Only if the key's lock was somehow bypassed: the device reused a key.
    if (isUniqueViolation(error)) throw keyUsed()
    throw error
  }
}
