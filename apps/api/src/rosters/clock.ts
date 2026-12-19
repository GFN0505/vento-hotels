// The clock-in screen (design #44 Clock in with PIN, Clock in offline; plan ⚑ 11). Nobody signs in:
// the browser's registered device cookie names the hotel, and the employee's clock-in PIN names the
// person. Any registered device of the hotel but a kitchen display will do. The screen lists the
// hotel's active employees who have a clock-in PIN, with today's shift and, for checking a PIN with
// no connection, the salt and a hash of their offline key (as POS approvals do; never the PIN or the
// key). Online, the clock time carries the PIN and Vento checks it with the sign-in PIN's lockout
// (5 wrong tries lock it for 15 minutes, 3 lockouts need HR). With no connection the device checks
// the PIN and sends later a proof bound to that clock time, accepted only while the PIN isn't locked
// and marked offline (decision 0042). Vento uses the device's time unless it is ahead of Vento's
// (then Vento's); one over 24 hours old is refused, and a resend of the same key returns the first
// answer.
import {
  type CheckClockPinInput,
  CLOCK_LATE_SYNC_MINUTES,
  CLOCK_MAX_AGE_HOURS,
  type ClockPunchInput,
  type ClockPunchResult,
  type ClockScreen,
  calendarDateIn,
  checkClockPinSchema,
  clockBinding,
  clockPunchSchema,
  shiftSpan,
} from '@vento/shared'
import { verifyPassword } from 'better-auth/crypto'
import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm'
import { type Actor, recordAudit, recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { employeeHotels, employees } from '../db/schema/employees.ts'
import { clockEvents, clockPins } from '../db/schema/rosters.ts'
import { devices, properties } from '../db/schema/tenancy.ts'
import { offlineVerifier, proofMatches } from '../devices/offline-key.ts'
import {
  PIN_LOCK_MINUTES,
  PIN_LOCKS_BEFORE_RESET,
  PIN_TRIES,
  pinBlocked,
} from '../devices/pin-counter.ts'
import { deviceBySecret, deviceSecretFrom } from '../devices/service.ts'
import { loadFeatures } from '../tenancy/access.ts'
import { type Reader, settingsOf, type Tx } from './context.ts'
import {
  clockPinNotSet,
  clockTimeTooOld,
  employeeNotFound,
  keyUsed,
  notAClockDevice,
  pinLocked,
  pinNeedsReset,
  proofRefused,
  wrongPin,
} from './errors.ts'
import { publishedShifts } from './work-days.ts'

type ClockDevice = {
  id: string
  name: string
  organizationId: string
  propertyId: string
  hotel: string
  timeZone: string
  businessDate: string
}

const ON_SCREEN_HOURS = 20
// The room checks' allowance for a device clock running a little fast.
const AHEAD_MS = 5 * 60_000

// The device behind this request's cookie, or why it can't be used to clock in.
async function findClockDevice(
  db: Pick<Database, 'select'>,
  headers: Headers,
  allFeatures: boolean,
): Promise<ClockDevice | Exclude<ClockScreen, { status: 'ready' }>> {
  const device = await deviceBySecret(db, deviceSecretFrom(headers))
  if (!device) return { status: 'unregistered' }
  if (device.revokedAt || device.propertyArchivedAt) return { status: 'revoked' }
  if (device.kind === 'kitchen_display') return { status: 'kitchen_display', device: device.name }
  const features = await loadFeatures(db, device.organizationId, allFeatures)
  if (!features.includes('rosters_attendance')) return { status: 'off' }
  const [hotel] = await db
    .select({ timeZone: properties.timeZone, businessDate: properties.businessDate })
    .from(properties)
    .where(eq(properties.id, device.propertyId))
  return {
    id: device.id,
    name: device.name,
    organizationId: device.organizationId,
    propertyId: device.propertyId,
    hotel: device.propertyName,
    timeZone: hotel?.timeZone ?? 'Africa/Lagos',
    businessDate: hotel?.businessDate ?? calendarDateIn(hotel?.timeZone ?? 'Africa/Lagos'),
  }
}

const WHY: Record<Exclude<ClockScreen, { status: 'ready' }>['status'], string> = {
  unregistered: "This browser isn't a registered device. Register it in Settings › Devices.",
  revoked: 'This device was removed. Register it again in Settings › Devices.',
  kitchen_display: "A kitchen display can't be used to clock in.",
  off: "Rosters & attendance isn't switched on for your group.",
}

async function requireClockDevice(
  db: Pick<Database, 'select'>,
  headers: Headers,
  allFeatures: boolean,
) {
  const device = await findClockDevice(db, headers, allFeatures)
  if ('status' in device) throw notAClockDevice(WHY[device.status])
  return device
}

// An active employee of the device's hotel, with their clock-in PIN row if they have one.
async function personAt(
  db: Pick<Database, 'select'> | Tx,
  device: ClockDevice,
  employeeId: string,
) {
  const [row] = await db
    .select({
      id: employees.id,
      fullName: employees.fullName,
      pinId: clockPins.id,
      pinHash: clockPins.pinHash,
      offlineKey: clockPins.offlineKey,
      failedAttempts: clockPins.failedAttempts,
      lockedUntil: clockPins.lockedUntil,
      lockCount: clockPins.lockCount,
    })
    .from(employees)
    .innerJoin(
      employeeHotels,
      and(
        eq(employeeHotels.employeeId, employees.id),
        eq(employeeHotels.propertyId, device.propertyId),
      ),
    )
    .leftJoin(clockPins, eq(clockPins.employeeId, employees.id))
    .where(
      and(
        eq(employees.id, employeeId),
        eq(employees.organizationId, device.organizationId),
        eq(employees.status, 'active'),
        isNull(employees.archivedAt),
      ),
    )
  if (!row) throw employeeNotFound()
  return row
}

export async function clockScreen(
  db: Reader,
  headers: Headers,
  allFeatures: boolean,
): Promise<ClockScreen> {
  const device = await findClockDevice(db, headers, allFeatures)
  if ('status' in device) return device
  const scope = { organizationId: device.organizationId, propertyId: device.propertyId }
  const people = await db
    .select({
      id: employees.id,
      fullName: employees.fullName,
      department: employees.department,
      offlineKey: clockPins.offlineKey,
      lockedUntil: clockPins.lockedUntil,
      lockCount: clockPins.lockCount,
    })
    .from(employees)
    .innerJoin(
      employeeHotels,
      and(
        eq(employeeHotels.employeeId, employees.id),
        eq(employeeHotels.propertyId, device.propertyId),
      ),
    )
    .innerJoin(clockPins, eq(clockPins.employeeId, employees.id))
    .where(
      and(
        eq(employees.organizationId, device.organizationId),
        eq(employees.status, 'active'),
        isNull(employees.archivedAt),
      ),
    )
    .orderBy(employees.fullName)
  const today = calendarDateIn(device.timeZone)
  const settings = await settingsOf(db, scope)
  const shifts = await publishedShifts(db, scope, settings.shifts, device.timeZone, today, today)
  const ids = people.map((p) => p.id)
  const lastRows = ids.length
    ? await db
        .selectDistinctOn([clockEvents.employeeId], {
          employeeId: clockEvents.employeeId,
          kind: clockEvents.kind,
          at: clockEvents.at,
        })
        .from(clockEvents)
        .where(
          and(
            eq(clockEvents.organizationId, device.organizationId),
            inArray(clockEvents.employeeId, ids),
            gte(clockEvents.at, new Date(Date.now() - ON_SCREEN_HOURS * 3_600_000)),
          ),
        )
        .orderBy(clockEvents.employeeId, desc(clockEvents.at))
    : []
  const last = new Map(lastRows.map((r) => [r.employeeId, r]))
  return {
    status: 'ready',
    hotel: device.hotel,
    device: device.name,
    timeZone: device.timeZone,
    people: people.map((p) => {
      const shift = shifts.get(`${p.id}|${today}`)
      const seen = last.get(p.id)
      return {
        id: p.id,
        fullName: p.fullName,
        department: p.department,
        shiftToday: shift
          ? { kind: shift.shift, span: shiftSpan(settings.shifts[shift.shift]) }
          : null,
        last: seen ? { kind: seen.kind, at: seen.at.toISOString() } : null,
        ...offlineVerifier(p.offlineKey),
        locked: Boolean(pinBlocked(p)),
      }
    }),
  }
}

// The PIN typed on the screen, counted like a sign-in PIN. The transaction always commits, so a
// wrong try sticks; the outcome is turned into an error afterwards.
export async function checkClockPin(
  db: Pick<Database, 'select' | 'transaction'>,
  headers: Headers,
  allFeatures: boolean,
  raw: CheckClockPinInput,
): Promise<{ ok: true }> {
  const input = checkClockPinSchema.parse(raw)
  const device = await requireClockDevice(db, headers, allFeatures)
  await tryClockPin(db, device, input.employeeId, input.pin)
  return { ok: true }
}

// One try of a clock-in PIN, in its own transaction that always commits, so a wrong try sticks even
// though the caller then fails; the outcome is thrown afterwards.
async function tryClockPin(
  db: Pick<Database, 'transaction'>,
  device: ClockDevice,
  employeeId: string,
  typed: string,
): Promise<void> {
  const input = { employeeId, pin: typed }
  const outcome = await db.transaction(async (tx) => {
    const found = await personAt(tx, device, input.employeeId)
    if (!found.pinId) return clockPinNotSet(found.fullName)
    // The PIN row held until the try is counted, so two tries at once both count.
    const [pin] = await tx
      .select()
      .from(clockPins)
      .where(eq(clockPins.id, found.pinId))
      .for('update')
    if (!pin) return clockPinNotSet(found.fullName)
    const person = { ...pin, pinId: pin.id, id: found.id, fullName: found.fullName }
    const now = new Date()
    const blocked = pinBlocked(
      { lockCount: person.lockCount ?? 0, lockedUntil: person.lockedUntil },
      now,
    )
    if (blocked?.code === 'PIN_NEEDS_RESET') return pinNeedsReset()
    if (blocked?.code === 'PIN_LOCKED') return pinLocked(blocked.lockedUntil)
    if (await verifyPassword({ hash: person.pinHash, password: input.pin })) {
      await tx
        .update(clockPins)
        .set({ failedAttempts: 0, lockedUntil: null, lockCount: 0, updatedAt: now })
        .where(eq(clockPins.id, person.pinId))
      await tx.update(devices).set({ lastSeenAt: now }).where(eq(devices.id, device.id))
      return null
    }
    const tries = (person.failedAttempts ?? 0) + 1
    if (tries < PIN_TRIES) {
      await tx
        .update(clockPins)
        .set({ failedAttempts: tries, updatedAt: now })
        .where(eq(clockPins.id, person.pinId))
      return wrongPin(PIN_TRIES - tries)
    }
    const lockedUntil = new Date(now.getTime() + PIN_LOCK_MINUTES * 60_000)
    const lockCount = (person.lockCount ?? 0) + 1
    await tx
      .update(clockPins)
      .set({ failedAttempts: 0, lockedUntil, lockCount, updatedAt: now })
      .where(eq(clockPins.id, person.pinId))
    await recordSystemAudit(
      tx,
      device.organizationId,
      {
        action: 'clock_pin.locked',
        entityType: 'employee',
        entityId: person.id,
        propertyId: device.propertyId,
        deviceId: device.id,
        after: {
          name: person.fullName,
          device: device.name,
          lockedUntil: lockedUntil.toISOString(),
          lockCount,
          needsReset: lockCount >= PIN_LOCKS_BEFORE_RESET,
        },
      },
      'Clock-in screen',
    )
    return lockCount >= PIN_LOCKS_BEFORE_RESET
      ? pinNeedsReset()
      : pinLocked(lockedUntil.toISOString())
  })
  if (outcome) throw outcome
}

// The clock-in or out as first recorded under this key, if it was.
async function replay(db: Pick<Database, 'select'>, device: ClockDevice, input: ClockPunchInput) {
  const [row] = await db
    .select({
      employeeId: clockEvents.employeeId,
      kind: clockEvents.kind,
      at: clockEvents.at,
      deviceAt: clockEvents.deviceAt,
      timeReplaced: clockEvents.timeReplaced,
      propertyId: clockEvents.propertyId,
      fullName: employees.fullName,
    })
    .from(clockEvents)
    .innerJoin(employees, eq(employees.id, clockEvents.employeeId))
    .where(
      and(
        eq(clockEvents.organizationId, device.organizationId),
        eq(clockEvents.idempotencyKey, input.idempotencyKey),
      ),
    )
  if (!row) return null
  if (
    row.propertyId !== device.propertyId ||
    row.employeeId !== input.employeeId ||
    row.kind !== input.kind ||
    row.deviceAt.getTime() !== new Date(input.occurredAt).getTime()
  ) {
    throw keyUsed()
  }
  return {
    employeeName: row.fullName,
    kind: row.kind,
    at: row.at.toISOString(),
    timeReplaced: row.timeReplaced,
  }
}

export async function clockPunch(
  db: Pick<Database, 'select' | 'transaction'>,
  headers: Headers,
  allFeatures: boolean,
  raw: ClockPunchInput,
): Promise<ClockPunchResult> {
  const input = clockPunchSchema.parse(raw)
  const device = await requireClockDevice(db, headers, allFeatures)
  // A resend of a clock time already recorded returns it, with no second PIN try.
  const first = await replay(db, device, input)
  if (first) return first
  // Online: the PIN itself, counted under the lockout before anything is recorded.
  if (!input.offline) await tryClockPin(db, device, input.employeeId, input.pin ?? '')
  return db.transaction(async (tx) => {
    // Two sends of one key wait for each other, so the second finds the first one's record.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`clock:${device.organizationId}:${input.idempotencyKey}`}, 0))`,
    )
    const replayed = await replay(tx, device, input)
    if (replayed) return replayed
    const person = await personAt(tx, device, input.employeeId)
    if (!person.offlineKey) throw clockPinNotSet(person.fullName)
    if (input.offline) {
      // Checked on the device with no connection: never while the PIN is locked or waits for HR,
      // and only with a proof for this very clock time (a PIN changed since no longer proves it).
      const blocked = pinBlocked({
        lockCount: person.lockCount ?? 0,
        lockedUntil: person.lockedUntil,
      })
      if (blocked?.code === 'PIN_NEEDS_RESET') throw pinNeedsReset()
      if (blocked?.code === 'PIN_LOCKED') throw pinLocked(blocked.lockedUntil)
      if (!proofMatches(person.offlineKey, clockBinding(input), input.proof ?? '')) {
        throw proofRefused()
      }
    }
    const now = new Date()
    const deviceAt = new Date(input.occurredAt)
    if (now.getTime() - deviceAt.getTime() > CLOCK_MAX_AGE_HOURS * 3_600_000) {
      throw clockTimeTooOld()
    }
    // A device clock ahead of Vento's (beyond a few minutes' drift) doesn't move a clock time on.
    const at = deviceAt.getTime() - now.getTime() > AHEAD_MS ? now : deviceAt
    const timeReplaced = at.getTime() !== deviceAt.getTime()
    await tx.insert(clockEvents).values({
      organizationId: device.organizationId,
      propertyId: device.propertyId,
      employeeId: person.id,
      kind: input.kind,
      at,
      deviceAt,
      timeReplaced,
      offline: input.offline,
      deviceId: device.id,
      idempotencyKey: input.idempotencyKey,
    })
    await tx.update(devices).set({ lastSeenAt: now }).where(eq(devices.id, device.id))
    // The employee acted, on the device: no member signed in.
    const actor: Actor = {
      organizationId: device.organizationId,
      userId: '',
      memberId: '',
      userName: person.fullName,
      deviceId: device.id,
    }
    await recordAudit(tx, actor, {
      action: input.kind === 'in' ? 'attendance.clocked_in' : 'attendance.clocked_out',
      entityType: 'employee',
      entityId: person.id,
      propertyId: device.propertyId,
      businessDate: device.businessDate,
      after: {
        employeeName: person.fullName,
        device: device.name,
        at: at.toISOString(),
        deviceAt: deviceAt.toISOString(),
        timeReplaced,
        offline: input.offline,
        lateSync: now.getTime() - deviceAt.getTime() > CLOCK_LATE_SYNC_MINUTES * 60_000,
      },
    })
    return { employeeName: person.fullName, kind: input.kind, at: at.toISOString(), timeReplaced }
  })
}
