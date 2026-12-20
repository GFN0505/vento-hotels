// home.work (spec: docs/specs/stage-5-role-homes-polish.md): every role's Home in one read, asked for
// the parts that Home shows. One hotel, or All hotels added up. Each part checks its own module switch
// and permissions and is null when the person can't open the list behind it. Reads only: nothing is
// stored and no audit event is written.
import {
  type HomePart,
  type HomeWork,
  type HomeWorkInput,
  homeWorkInputSchema,
} from '@vento/shared'
import { countWaiting } from '../../approvals/service.ts'
import type { Access } from '../../tenancy/access.ts'
import { bookingsWork } from './bookings.ts'
import { cashierWork } from './cashier.ts'
import { deskWork } from './desk.ts'
import { financeWork } from './finance.ts'
import type { Db, WorkHotel } from './gate.ts'
import { hotelWatch } from './hotel.ts'
import { hotelsInView } from './hotels.ts'
import { mergeParts } from './merge.ts'
import { peopleAcross, peopleWork } from './people.ts'
import { myTablesWork, posWork } from './pos.ts'
import { setupWork } from './setup.ts'
import { storesWork } from './stores.ts'

// At most this many (part, hotel) reads at once across the whole request, so All hotels with every
// part doesn't take every pooled connection.
const CONCURRENCY = 4

type PerHotel = Exclude<HomePart, 'setup'>
type Reader = (db: Db, access: Access, hotel: WorkHotel, now: Date) => Promise<unknown>

const READERS: Record<PerHotel, Reader> = {
  desk: deskWork,
  hotel: hotelWatch,
  pos: posWork,
  myTables: myTablesWork,
  cashier: (db, access, hotel) => cashierWork(db, access, hotel),
  stores: (db, access, hotel) => storesWork(db, access, hotel),
  finance: (db, access, hotel) => financeWork(db, access, hotel),
  people: (db, access, hotel) => peopleWork(db, access, hotel),
  bookings: (db, access, hotel) => bookingsWork(db, access, hotel),
}

// Parts that only make sense for one hotel: a waiter's checks and a cashier's shift are where they
// work, and what one hotel holds open is read on its own Home.
const ONE_HOTEL: readonly HomePart[] = ['myTables', 'cashier', 'hotel']

// Runs the tasks with at most `limit` in flight, keeping their order.
async function pooled<T>(tasks: readonly (() => Promise<T>)[], limit: number): Promise<T[]> {
  const out = new Array<T>(tasks.length)
  let next = 0
  const worker = async () => {
    while (next < tasks.length) {
      const index = next++
      const task = tasks[index]
      if (task) out[index] = await task()
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker))
  return out
}

export async function homeWork(
  db: Db,
  access: Access,
  raw: HomeWorkInput,
  now: Date = new Date(),
): Promise<HomeWork> {
  const input = homeWorkInputSchema.parse(raw)
  const hotels = await hotelsInView(db, access, input.propertyId)
  const wanted = new Set(input.parts)
  const many = hotels.length > 1
  const parts = (Object.keys(READERS) as PerHotel[]).filter(
    (part) => wanted.has(part) && !(many && ONE_HOTEL.includes(part)),
  )
  const jobs = parts.flatMap((part) =>
    hotels.map((hotel) => ({ part, run: () => READERS[part](db, access, hotel, now) })),
  )
  const [approvals, setup, results] = await Promise.all([
    countWaiting(db, access, input.propertyId ? { propertyId: input.propertyId } : {}),
    wanted.has('setup') ? setupWork(db, access, hotels, now) : null,
    pooled(
      jobs.map((job) => job.run),
      CONCURRENCY,
    ),
  ])
  const out: HomeWork = {
    asOf: now.toISOString(),
    hotels: hotels.map(({ id, name, businessDate, timeZone }) => ({
      id,
      name,
      businessDate,
      timeZone,
    })),
    approvals: approvals.waiting,
    desk: null,
    hotel: null,
    pos: null,
    myTables: null,
    cashier: null,
    stores: null,
    finance: null,
    people: null,
    bookings: null,
    setup,
  }
  const filled = out as Record<PerHotel, unknown>
  for (const part of parts) {
    filled[part] = mergeParts(results.filter((_, index) => jobs[index]?.part === part)) ?? null
  }
  if (many && out.bookings) out.bookings = { ...out.bookings, roomsLeft: [] }
  if (out.people) {
    if (many) Object.assign(out.people, await peopleAcross(db, access, hotels))
    if (out.people.payroll) out.people.payroll = uniqueByEntity(out.people.payroll)
  }
  return out
}

type Payroll = NonNullable<NonNullable<HomeWork['people']>['payroll']>
function uniqueByEntity(list: Payroll): Payroll {
  const seen = new Map<string, Payroll[number]>()
  for (const run of list) if (!seen.has(run.entityName)) seen.set(run.entityName, run)
  return [...seen.values()]
}
