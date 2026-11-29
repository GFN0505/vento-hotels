// Test fixtures for the city ledger: Kora as the folio fixtures leave it (Kora Victoria Island with
// taxes, rooms and plans, Zenith ••••4471 taking guest transfers, PINs and FD-VI-01, live since 16
// Nov), plus Kora Ikeja GRA (the same company, Kora Hospitality Ltd) with a Deluxe King type, rooms,
// a plan and taxes; Kora Port Harcourt belongs to Kora PH Ltd. Invoice numbering KHL from 118 and KPH
// from 1 (as the demo seed). Accounts are written straight to the table (the account service is
// another brick's); each test makes its own so exposures never mix.
import {
  addDays,
  type ChartRoom,
  type CheckedOut,
  type CheckOutPrep,
  newId,
  type RatePlanView,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { invoiceCounters } from '../db/schema/city-ledger.ts'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { stays } from '../db/schema/reservations.ts'
import { setHotel } from '../finance/testing.ts'
import { type KoraFolios, koraFolios } from '../folios/testing.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { checkIn } from '../reservations/check-in/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { createType, floorRooms } from '../rooms/testing.ts'
import { roomsOf } from '../tape-chart/testing.ts'
import type { Person } from '../tenancy/testing.ts'
import type { createTestApp } from '../test/harness.ts'

type TestApp = ReturnType<typeof createTestApp>

export async function koraCityLedger(t: TestApp) {
  const k = await koraFolios(t)
  const setUp = await t.rpc<{ message?: string }>(k.finance.cookie, 'taxes/setUp', {
    propertyId: k.ikeja.id,
  })
  if (setUp.status !== 200) throw new Error(`ikeja taxes failed: ${setUp.data.message}`)
  const ikType = await createType(t, k.owner.cookie, k.ikeja.id, {
    name: 'Deluxe King',
    code: 'IDK',
  })
  const made = await t.rpc<{ message?: string }>(k.owner.cookie, 'rooms/createMany', {
    propertyId: k.ikeja.id,
    batchId: newId(),
    rooms: floorRooms(ikType.id, 7, 1, 8),
  })
  if (made.status !== 200) throw new Error(`ikeja rooms failed: ${made.data.message}`)
  const first = await t.rpc<{ plans: RatePlanView[]; message?: string }>(
    k.owner.cookie,
    'ratePlans/createFirst',
    {
      propertyId: k.ikeja.id,
      prices: [{ roomTypeId: ikType.id, weekday: '100000' }],
      withBreakfast: false,
    },
  )
  if (first.status !== 200) throw new Error(`ikeja rates failed: ${first.data.message}`)
  const ikBar = first.data.plans[0]
  if (!ikBar) throw new Error('no ikeja plan')
  await setHotel(t, k.ikeja.id, { businessDate: DAY, liveSince: '2026-11-16' })
  const ikRooms = await roomsOf(t, k.owner.cookie, k.ikeja.id, ikType.id)
  for (const [entityId, prefix, first] of [
    [k.hospitality.id, 'KHL', 118],
    [k.phLtd.id, 'KPH', 1],
  ] as const) {
    await t.db
      .insert(invoiceCounters)
      .values({
        entityId,
        organizationId: k.orgId,
        prefix,
        firstNumber: first,
        nextNumber: first,
      })
      .onConflictDoUpdate({
        target: invoiceCounters.entityId,
        set: { prefix, firstNumber: first, nextNumber: first },
      })
  }
  const otherOrgId = (
    await t.db.execute<{ organization_id: string }>(
      sql`select organization_id from properties where id = ${k.otherHotel.id}::uuid`,
    )
  ).rows[0]?.organization_id as string
  const theirs = await addAccount(t, otherOrgId, { name: 'Acme Energy Ltd' })
  return { ...k, ikType, ikBar, ikRooms, otherOrgId, theirs }
}

export type KoraCityLedger = Awaited<ReturnType<typeof koraCityLedger>>

let accountNumber = 0
export async function addAccount(
  t: TestApp,
  organizationId: string,
  fields: Partial<typeof corporateAccounts.$inferInsert> = {},
) {
  accountNumber++
  const [row] = await t.db
    .insert(corporateAccounts)
    .values({
      organizationId,
      number: accountNumber,
      name: `Acme Energy ${accountNumber} Ltd`,
      tin: `1029${String(accountNumber).padStart(4, '0')}-0001`,
      rcNumber: '845512',
      billingAddress: '14 Adeola Odeku Street, Victoria Island, Lagos',
      contactName: 'Olumide Bassey',
      paysFor: 'room_nights',
      creditLimit: '15000000.00',
      paymentTermsDays: 30,
      ...fields,
    })
    .returning()
  if (!row) throw new Error('account not written')
  return row
}

export type Account = Awaited<ReturnType<typeof addAccount>>

// Billed to an account with room nights routed to Folio B (the booking path is another brick's).
export async function billTo(t: TestApp, stayId: string, accountId: string) {
  await t.db
    .update(stays)
    .set({ routing: 'room_nights', billToAccountId: accountId })
    .where(eq(stays.id, stayId))
}

export type Where = 'vi' | 'ikeja'

// A guest checked in on `arrival` for `nights`, billed to the account.
export async function corporateGuest(
  t: TestApp,
  k: KoraCityLedger,
  account: Account,
  opts: { at?: Where; arrival: string; nights?: number; room: number },
) {
  const at = opts.at ?? 'vi'
  const hotelId = at === 'vi' ? k.vi.id : k.ikeja.id
  await setHotel(t, hotelId, { businessDate: opts.arrival })
  const booked = await bookStay(t, at === 'vi' ? k.frontDesk.cookie : k.owner.cookie, hotelId, {
    roomTypeId: at === 'vi' ? k.types.dlk.id : k.ikType.id,
    ratePlanId: at === 'vi' ? k.bar.id : k.ikBar.id,
    arrival: opts.arrival,
    departure: addDays(opts.arrival, opts.nights ?? 2),
  })
  const room = (at === 'vi' ? k.dlk : k.ikRooms)[opts.room] as ChartRoom
  const checked = await checkIn(
    t,
    at === 'vi' ? k.gm.cookie : k.owner.cookie,
    booked.stay,
    room.id,
    {
      businessDate: opts.arrival,
    },
  )
  if (checked.status !== 200) throw new Error(`check-in failed: ${checked.data.message}`)
  await billTo(t, booked.stay.id, account.id)
  return { ...booked, room, hotelId }
}

export const prepare = (t: TestApp, who: Person, stayId: string) =>
  rpc<CheckOutPrep>(t, who.cookie, 'checkOut/prepare', { stayId })

// Check-out as the sheet does it: prepare, then check out with the version shown.
export async function checkOutWith(
  t: TestApp,
  who: Person,
  stayId: string,
  cityLedger?: Record<string, unknown>,
  key = newId(),
) {
  const prep = await prepare(t, who, stayId)
  if (prep.status !== 200) throw new Error(`prepare failed: ${prep.data.message}`)
  const out = await rpc<CheckedOut>(t, who.cookie, 'checkOut/checkOut', {
    idempotencyKey: key,
    stayId,
    version: prep.data.stay.version,
    ...(cityLedger ? { cityLedger } : {}),
  })
  return { prep: prep.data, out }
}

// The company folio row of a prepared check-out (its id names Folio B, or the stay before B exists).
export const companyRow = (prep: CheckOutPrep) => prep.folios.find((f) => f.letter === 'B')

export async function counterOf(t: TestApp, entityId: string) {
  const [row] = await t.db
    .select()
    .from(invoiceCounters)
    .where(and(eq(invoiceCounters.entityId, entityId)))
  return row
}

// A PIN session on FD-VI-01 for someone with a PIN.
export async function pinSession(t: TestApp, k: KoraFolios, who: Person, pin: string) {
  const signIn = await t.call('/api/auth/device/pin-sign-in', {
    cookie: k.deviceCookie,
    body: { memberId: who.memberId, pin },
  })
  const session = signIn.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ')
  return { ...who, cookie: `${session}; ${k.deviceCookie}` }
}
