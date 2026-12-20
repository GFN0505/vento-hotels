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
import { hotelsInView } from './hotels.ts'
import { mergeParts } from './merge.ts'
import { peopleWork } from './people.ts'
import { myTablesWork, posWork } from './pos.ts'
import { setupWork } from './setup.ts'
import { storesWork } from './stores.ts'

// A few hotels at a time, so All hotels doesn't take every pooled connection at once.
const BATCH = 4

type PerHotel = Exclude<HomePart, 'setup'>
type Reader = (db: Db, access: Access, hotel: WorkHotel, now: Date) => Promise<unknown>

const READERS: Record<PerHotel, Reader> = {
  desk: (db, access, hotel) => deskWork(db, access, hotel),
  pos: posWork,
  myTables: myTablesWork,
  cashier: (db, access, hotel) => cashierWork(db, access, hotel),
  stores: (db, access, hotel) => storesWork(db, access, hotel),
  finance: (db, access, hotel) => financeWork(db, access, hotel),
  people: (db, access, hotel) => peopleWork(db, access, hotel),
  bookings: (db, access, hotel) => bookingsWork(db, access, hotel),
}

// Parts that only make sense for one hotel: a waiter's checks and a cashier's shift are where they
// work, and rooms left per type are one hotel's.
const ONE_HOTEL: readonly HomePart[] = ['myTables', 'cashier']

async function partFor(
  db: Db,
  access: Access,
  part: PerHotel,
  hotels: readonly WorkHotel[],
  now: Date,
): Promise<unknown> {
  if (hotels.length > 1 && ONE_HOTEL.includes(part)) return null
  const each: unknown[] = []
  for (let i = 0; i < hotels.length; i += BATCH) {
    const batch = hotels.slice(i, i + BATCH)
    each.push(...(await Promise.all(batch.map((hotel) => READERS[part](db, access, hotel, now)))))
  }
  const merged = mergeParts(each)
  if (part === 'bookings' && merged && hotels.length > 1) {
    return { ...(merged as Record<string, unknown>), roomsLeft: [] }
  }
  return merged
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
  const out: HomeWork = {
    asOf: now.toISOString(),
    hotels: hotels.map(({ id, name, businessDate, timeZone }) => ({
      id,
      name,
      businessDate,
      timeZone,
    })),
    approvals: (
      await countWaiting(db, access, input.propertyId ? { propertyId: input.propertyId } : {})
    ).waiting,
    desk: null,
    pos: null,
    myTables: null,
    cashier: null,
    stores: null,
    finance: null,
    people: null,
    bookings: null,
    setup: wanted.has('setup') ? await setupWork(db, access, hotels, now) : null,
  }
  const parts = (Object.keys(READERS) as PerHotel[]).filter((part) => wanted.has(part))
  const results = await Promise.all(parts.map((part) => partFor(db, access, part, hotels, now)))
  const filled = out as Record<PerHotel, unknown>
  parts.forEach((part, index) => {
    filled[part] = results[index] ?? null
  })
  if (out.people?.payroll) out.people.payroll = uniqueByEntity(out.people.payroll)
  return out
}

type Payroll = NonNullable<NonNullable<HomeWork['people']>['payroll']>
function uniqueByEntity(list: Payroll): Payroll {
  const seen = new Map<string, Payroll[number]>()
  for (const run of list) if (!seen.has(run.entityName)) seen.set(run.entityName, run)
  return [...seen.values()]
}
