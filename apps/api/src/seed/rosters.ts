// The demo's rosters and attendance (spec: stage-5-rosters.md, "Demo seed"), all made up, through
// the services the screens use where they can: Rosters & attendance switched on for Kora; Victoria
// Island's Rooms department rostered last week and this week by Grace and published; clock-in PINs
// set by Yetunde for the rostered staff (the two cleaners who never sign in among them); clock-ins
// and outs from HR-VI-01 at the staff entrance yesterday and so far today, Peter in 22 minutes late
// yesterday; and Yetunde's correction of Aisha's forgotten clock-out, on Adaeze's latest owner's
// report. The plan's "week of 23 Nov" is the demo's current week (every demo date follows today).
import {
  addDays,
  correctAttendanceSchema,
  DEFAULT_SHIFT_TIMES,
  instantAt,
  type RosterCell,
  type ShiftKind,
  wallClock,
  weekDates,
  weekStartOf,
} from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { employees } from '../db/schema/employees.ts'
import { clockEvents } from '../db/schema/rosters.ts'
import { switchFeature } from '../features/switches.ts'
import { writeCorrection } from '../rosters/attendance.ts'
import { setClockPin } from '../rosters/clock-pins.ts'
import type { Db } from '../rosters/context.ts'
import { publishRoster, saveRoster } from '../rosters/rosters.ts'
import type { Access } from '../tenancy/access.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

export type RostersSeedContext = {
  vi: string
  grace: Access
  yetunde: Access
  // The staff entrance's shared device.
  deviceId: string
  deviceName: string
  businessDate: string
}

// Who works which shift, and their two days off (0 = Monday).
const PLAN: { name: string; shift: ShiftKind; off: [number, number]; pin: string }[] = [
  { name: 'Grace Akpan', shift: 'morning', off: [5, 6], pin: '4826' },
  { name: 'Blessing Udo', shift: 'morning', off: [6, 0], pin: '3815' },
  { name: 'Peter Eko', shift: 'morning', off: [2, 6], pin: '6052' },
  { name: 'Aisha Lawal', shift: 'morning', off: [3, 4], pin: '7194' },
  { name: 'Mary Okon', shift: 'morning', off: [0, 1], pin: '5308' },
  { name: 'Chiamaka Eze', shift: 'afternoon', off: [5, 6], pin: '2719' },
  { name: 'Kemi Adebayo', shift: 'afternoon', off: [0, 1], pin: '8463' },
  { name: 'Hauwa Sani', shift: 'afternoon', off: [2, 3], pin: '9047' },
  { name: 'Ibrahim Musa', shift: 'night', off: [3, 4], pin: '1638' },
]

// When each person clocks in, in minutes from their shift's start; yesterday's late one is 22 minutes
// after it.
const ARRIVE: Record<string, number> = {
  'Grace Akpan': -6,
  'Blessing Udo': -3,
  'Peter Eko': 1,
  'Aisha Lawal': 2,
  'Mary Okon': -12,
  'Chiamaka Eze': -8,
  'Kemi Adebayo': 4,
  'Hauwa Sani': -1,
  'Ibrahim Musa': -5,
}
const LATE_MINUTES = 22

const plus = (at: Date, minutes: number) => new Date(at.getTime() + minutes * 60_000)

export async function seedRosters(tx: Tx, context: RostersSeedContext): Promise<string[]> {
  const { grace, yetunde, vi } = context
  const db = tx as unknown as Db
  await switchFeature(tx as unknown as Database, yetunde.organizationId, {
    feature: 'rosters_attendance',
    to: 'on',
    reason: 'Demo: Rosters & attendance for the walkthrough',
  })
  const people = await tx
    .select({ id: employees.id, name: employees.fullName })
    .from(employees)
    .where(
      and(
        eq(employees.organizationId, yetunde.organizationId),
        inArray(
          employees.fullName,
          PLAN.map((p) => p.name),
        ),
      ),
    )
  const idOf = (name: string) => {
    const found = people.find((p) => p.name === name)
    if (!found) throw new Error(`The rosters demo needs ${name}`)
    return found.id
  }
  const today = context.businessDate
  const yesterday = addDays(today, -1)
  const thisWeek = weekStartOf(today)
  const weeks = [addDays(thisWeek, -7), thisWeek]
  // Each week drafted and published by Grace, the housekeeping supervisor.
  for (const weekStart of weeks) {
    const cells: RosterCell[] = []
    weekDates(weekStart).forEach((date, day) => {
      for (const p of PLAN) {
        if (!p.off.includes(day)) cells.push({ employeeId: idOf(p.name), date, shift: p.shift })
      }
    })
    const saved = await saveRoster(db, grace, {
      propertyId: vi,
      department: 'rooms',
      weekStart,
      version: null,
      cells,
    })
    if (!saved.roster) throw new Error('The rosters demo needs its roster')
    await publishRoster(db, grace, { rosterId: saved.roster.id, version: saved.roster.version })
  }
  // Clock-in PINs, set by Yetunde.
  for (const p of PLAN) await setClockPin(db, yetunde, { employeeId: idOf(p.name), pin: p.pin })

  // Clock-ins and outs from HR-VI-01 yesterday and so far today, as rostered.
  const now = new Date()
  const zone = 'Africa/Lagos'
  const rostered = (date: string, p: (typeof PLAN)[number]) => {
    const day = weekDates(weekStartOf(date)).indexOf(date)
    return !p.off.includes(day)
  }
  let punches = 0
  const punch = async (name: string, kind: 'in' | 'out', at: Date) => {
    if (at > now) return
    const employeeId = idOf(name)
    await tx.insert(clockEvents).values({
      organizationId: yetunde.organizationId,
      propertyId: vi,
      employeeId,
      kind,
      at,
      deviceAt: at,
      deviceId: context.deviceId,
      idempotencyKey: crypto.randomUUID(),
      createdAt: at,
    })
    await recordAudit(
      tx,
      {
        organizationId: yetunde.organizationId,
        userId: '',
        memberId: '',
        userName: name,
        deviceId: context.deviceId,
      },
      {
        action: kind === 'in' ? 'attendance.clocked_in' : 'attendance.clocked_out',
        entityType: 'employee',
        entityId: employeeId,
        propertyId: vi,
        after: {
          employeeName: name,
          device: context.deviceName,
          at: at.toISOString(),
          deviceAt: at.toISOString(),
          timeReplaced: false,
          lateSync: false,
        },
        at,
      },
    )
    punches += 1
  }
  // Yesterday the first morning person on the roster came in late and the second forgot to clock
  // out (Yetunde corrects it below). Who they are depends on the day of the week.
  const [late, forgot] = PLAN.filter((p) => p.shift === 'morning' && rostered(yesterday, p))
  if (!late || !forgot) throw new Error('The rosters demo needs two on the morning shift')
  const arrival = (date: string, p: (typeof PLAN)[number]) => {
    const start = instantAt(date, DEFAULT_SHIFT_TIMES[p.shift].start, zone)
    const minutes = date === yesterday && p === late ? LATE_MINUTES : (ARRIVE[p.name] ?? 0)
    return plus(start, minutes)
  }
  for (const date of [yesterday, today]) {
    for (const p of PLAN) {
      if (!rostered(date, p)) continue
      const time = DEFAULT_SHIFT_TIMES[p.shift]
      const end = instantAt(time.end <= time.start ? addDays(date, 1) : date, time.end, zone)
      await punch(p.name, 'in', arrival(date, p))
      if (!(date === yesterday && p === forgot)) await punch(p.name, 'out', plus(end, 4))
    }
  }

  // Yetunde's correction of the forgotten clock-out, dated during yesterday so it is on the
  // latest owner's report.
  await writeCorrection(
    tx,
    yetunde,
    correctAttendanceSchema.parse({
      propertyId: vi,
      employeeId: idOf(forgot.name),
      date: yesterday,
      clockIn: wallClock(arrival(yesterday, forgot), zone),
      clockOut: DEFAULT_SHIFT_TIMES.morning.end,
      reason: 'Forgot to clock out; Grace saw them leave at the end of the shift',
    }),
    { at: instantAt(yesterday, '17:30', zone), businessDate: yesterday },
  )
  const first = (name: string) => name.split(' ')[0]
  return [
    'Rosters & attendance switched on for Kora Hotels Group (inside HR & payroll)',
    "Roster (sidebar): Victoria Island's Rooms department, last week and this week, published by Grace (grace@kora.example) or open it as Yetunde",
    `Attendance (sidebar): yesterday ${late.name} clocked in ${LATE_MINUTES} minutes late; ${punches} clock-ins and outs from ${context.deviceName}`,
    `Yetunde corrected ${first(forgot.name)}'s forgotten clock-out yesterday: Attendance corrected on Adaeze's owner's report`,
    `Clock in at /clock on a registered device of Victoria Island (register this browser in Settings › Devices) with a clock-in PIN: ${PLAN.map((p) => `${p.name} ${p.pin}`).join(', ')}`,
  ]
}
