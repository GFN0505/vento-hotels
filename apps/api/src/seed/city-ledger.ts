// The demo's city ledger at Kora Victoria Island (spec: stage-1-city-ledger.md, "Demo seed"), through
// the booking, check-in, folio, check-out and receive services on their own business dates:
// - Mr Chinedu Okonkwo, Executive King on Acme Energy for Acme Energy Ltd, D−9 → D−6, checked out by
//   Chiamaka on D−6 with his three nights settled to Acme: invoice KHL-000118, ₦540,000.00;
// - Mr Kayode Ajibola, Deluxe King on Acme Energy B&B for Acme Energy Ltd, D−3 → D, in house in a
//   free Deluxe King room, room nights billed to Acme, a ₦4,500.00 minibar on Folio A (Chiamaka,
//   D−1); due out today with his three nights (₦390,000.00) to post to Folio B at check-out;
// - after Kunle's statement import (brick 11): the D−2 "TRF FROM ACME ENERGY LTD CL-0001"
//   ₦2,000,000.00 received to Acme's city ledger by Kunle on D (applied oldest first, to the D−44
//   opening balance); the D−1 "ACME ENERGY LTD PYT KHL-000118" line is left for the owner.
// Everything is made up.
import {
  addDays,
  type CreateReservationInput,
  createReservationSchema,
  instantAt,
  newId,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { receive } from '../city-ledger/receive.ts'
import type { Database } from '../db/client.ts'
import { statementLines } from '../db/schema/matching.ts'
import { ratePlans } from '../db/schema/rates.ts'
import { stays } from '../db/schema/reservations.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import { properties } from '../db/schema/tenancy.ts'
import { postCharge } from '../folios/post.ts'
import { bookInTx } from '../reservations/book.ts'
import { checkOut, prepareCheckOut } from '../reservations/check-out/check-out.ts'
import type { Access } from '../tenancy/access.ts'
import { checkInNamed, nigerian, type PendingFile, seedIdDocument } from './front-desk.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
const db = (tx: Tx) => tx as unknown as Database
const TZ = 'Africa/Lagos'

export type CityLedgerSeedContext = {
  organizationId: string
  businessDate: string
  vi: string
  acmeId: string
  files: PendingFile[]
  access: { chiamaka: Access; sade: Access }
}

// Rooms other seeds' stories and tests name; never picked here.
const NAMED_ROOMS = [
  '301',
  '302',
  '303',
  '305',
  '401',
  '402',
  '403',
  '404',
  '406',
  '408',
  '501',
  '502',
  '503',
  '504',
  '506',
  '514',
  '1102',
  '1104',
]

// A room of the type with no stay, room segment or out-of-order period touching [from, to).
async function freeRoom(tx: Tx, propertyId: string, code: string, from: string, to: string) {
  const { rows } = await tx.execute<{ id: string; number: string; type_id: string }>(sql`
    select r.id, r.number, r.room_type_id as type_id from rooms r
    join room_types t on t.id = r.room_type_id
    where r.property_id = ${propertyId}::uuid and t.code = ${code} and r.archived_at is null
      and r.number not in (${sql.join(
        NAMED_ROOMS.map((n) => sql`${n}`),
        sql`, `,
      )})
      and not exists (select 1 from stays s where s.room_id = r.id
        and s.status in ('confirmed', 'checked_in', 'checked_out')
        and coalesce(s.room_from, s.arrival) < ${to}::date and s.departure > ${from}::date)
      and not exists (select 1 from stay_room_segments g where g.room_id = r.id
        and g.from_date < ${to}::date and g.to_date > ${from}::date)
      and not exists (select 1 from room_out_of_order o where o.room_id = r.id and o.status = 'active'
        and o.from_date < ${to}::date and o.back_in_service > ${from}::date)
    order by r.number desc limit 1`)
  const room = rows[0]
  if (!room) throw new Error(`The demo needs a free ${code} room from ${from} to ${to}`)
  return room
}

async function planAndType(tx: Tx, propertyId: string, plan: string, type: string) {
  const [p] = await tx
    .select({ id: ratePlans.id })
    .from(ratePlans)
    .where(and(eq(ratePlans.propertyId, propertyId), eq(ratePlans.code, plan)))
  const [t] = await tx
    .select({ id: roomTypes.id })
    .from(roomTypes)
    .where(and(eq(roomTypes.propertyId, propertyId), eq(roomTypes.code, type)))
  if (!p || !t) throw new Error(`The demo needs ${plan} for ${type} at Kora Victoria Island`)
  return { ratePlanId: p.id, roomTypeId: t.id }
}

async function setBusinessDate(tx: Tx, propertyId: string, businessDate: string) {
  await tx.update(properties).set({ businessDate }).where(eq(properties.id, propertyId))
}

type Booking = {
  who: Access
  guest: { title: string; firstName: string; lastName: string; phone: string; email: string }
  plan: string
  type: string
  arrival: string
  departure: string
  bookedOn: string
}

// Booked for Acme Energy Ltd while the hotel is on the arrival's business date.
async function bookForAcme(tx: Tx, context: CityLedgerSeedContext, booking: Booking) {
  const { vi } = context
  const priced = await planAndType(tx, vi, booking.plan, booking.type)
  await setBusinessDate(tx, vi, booking.arrival)
  const made = await tx.transaction((savepoint) =>
    bookInTx(
      savepoint,
      booking.who,
      createReservationSchema.parse({
        idempotencyKey: newId(),
        propertyId: vi,
        guest: { kind: 'new', fields: { ...booking.guest, nationality: 'NG' } },
        source: 'email',
        corporateAccountId: context.acmeId,
        stays: [
          {
            ...priced,
            arrival: booking.arrival,
            departure: booking.departure,
            adults: 1,
            children: 0,
            quoteHash: 'seed',
            // Only used if the arrival falls on a restricted date (e.g. closed to arrival).
            restrictionReason: 'Company booking agreed with Acme Energy Ltd',
          },
        ],
      } satisfies CreateReservationInput),
      {
        bookedAt: instantAt(booking.bookedOn, '10:20', TZ),
        bookedOnBusinessDate: booking.bookedOn,
        trustQuote: true,
      },
    ),
  )
  const [stay] = await tx.select().from(stays).where(eq(stays.reservationId, made.id))
  if (!stay) throw new Error(`The demo needs ${booking.guest.lastName}'s stay`)
  return stay
}

const stayVersion = async (tx: Tx, stayId: string) => {
  const [row] = await tx.select({ version: stays.version }).from(stays).where(eq(stays.id, stayId))
  return row?.version ?? 1
}

// Mr Okonkwo, D−9 → D−6: checked out by Chiamaka with his nights settled to Acme (KHL-000118).
async function okonkwo(tx: Tx, context: CityLedgerSeedContext) {
  const D = context.businessDate
  const { chiamaka, sade } = context.access
  const arrival = addDays(D, -9)
  const departure = addDays(D, -6)
  // The room stays clear until D+2, so no arrival of the coming days waits on its checkout.
  const room = await freeRoom(tx, context.vi, 'EXK', arrival, addDays(D, 2))
  const stay = await bookForAcme(tx, context, {
    who: sade,
    guest: {
      title: 'Mr',
      firstName: 'Chinedu',
      lastName: 'Okonkwo',
      phone: '+2348034417720',
      email: 'chinedu.okonkwo@acme-energy.example',
    },
    plan: 'ACME',
    type: 'EXK',
    arrival,
    departure,
    bookedOn: addDays(D, -10),
  })
  await checkInNamed(
    tx,
    { propertyId: context.vi, restoreTo: departure },
    {
      who: chiamaka,
      stay,
      roomId: room.id,
      date: arrival,
      time: '14:35',
      registration: nigerian(
        { title: 'Mr', firstName: 'Chinedu', lastName: 'Okonkwo' },
        '12345670582',
        { line: '9 Ogui Road', city: 'Enugu', region: 'Enugu' },
      ),
      documentId: await seedIdDocument(tx, chiamaka, context.vi, context.files),
    },
  )
  const prep = await prepareCheckOut(db(tx), chiamaka, { stayId: stay.id })
  const company = prep.folios.find((folio) => folio.letter === 'B')
  if (!company?.id || !company.cityLedger?.available) {
    throw new Error(
      `Mr Okonkwo can't settle to Acme: ${company?.cityLedger?.blocked ?? 'no Folio B'}`,
    )
  }
  const out = await checkOut(db(tx), chiamaka, {
    idempotencyKey: newId(),
    stayId: stay.id,
    version: await stayVersion(tx, stay.id),
    durationSeconds: 80,
    cityLedger: { folioId: company.id },
  })
  if (out.invoice?.number !== 'KHL-000118' || out.invoice.amount !== '540000.00') {
    throw new Error(
      `Mr Okonkwo's invoice is ${out.invoice?.number} for ${out.invoice?.amount}, expected KHL-000118 for 540000.00`,
    )
  }
}

// Mr Ajibola, D−3 → D: in house, room nights billed to Acme, a minibar on Folio A on D−1.
async function ajibola(tx: Tx, context: CityLedgerSeedContext): Promise<string> {
  const D = context.businessDate
  const { chiamaka, sade } = context.access
  const arrival = addDays(D, -3)
  const room = await freeRoom(tx, context.vi, 'DLK', arrival, addDays(D, 2))
  const stay = await bookForAcme(tx, context, {
    who: sade,
    guest: {
      title: 'Mr',
      firstName: 'Kayode',
      lastName: 'Ajibola',
      phone: '+2348057719342',
      email: 'kayode.ajibola@acme-energy.example',
    },
    plan: 'ACME-BB',
    type: 'DLK',
    arrival,
    departure: D,
    bookedOn: addDays(D, -5),
  })
  await checkInNamed(
    tx,
    { propertyId: context.vi, restoreTo: addDays(D, -1) },
    {
      who: chiamaka,
      stay,
      roomId: room.id,
      date: arrival,
      time: '15:05',
      registration: nigerian(
        { title: 'Mr', firstName: 'Kayode', lastName: 'Ajibola' },
        '12345671146',
        { line: '22 Awolowo Road', city: 'Ikoyi', region: 'Lagos' },
      ),
      documentId: await seedIdDocument(tx, chiamaka, context.vi, context.files),
    },
  )
  await postCharge(db(tx), chiamaka, {
    idempotencyKey: newId(),
    id: newId(),
    stayId: stay.id,
    letter: 'A',
    chargeCode: 'minibar',
    qty: 1,
    unitGross: '4500',
  })
  return room.number
}

export async function seedCityLedgerStays(
  tx: Tx,
  context: CityLedgerSeedContext,
): Promise<string[]> {
  try {
    await okonkwo(tx, context)
    const roomNumber = await ajibola(tx, context)
    return [
      `City ledger: Mr Kayode Ajibola (${roomNumber}) is due out with ₦4,500.00 + ₦390,000.00 to Acme: check him out as Chiamaka, settle to Acme Energy Ltd (LPO ACM-PO-77120), print KHL-000119`,
    ]
  } finally {
    await setBusinessDate(tx, context.vi, context.businessDate)
  }
}

// After Kunle's import: Acme's D−2 transfer received to its city ledger, by Kunle on D.
export async function receiveAcmeTransfer(
  tx: Tx,
  context: { organizationId: string; vi: string; acmeId: string; kunle: Access },
): Promise<string[]> {
  const [line] = await tx
    .select({ id: statementLines.id })
    .from(statementLines)
    .where(
      and(
        eq(statementLines.organizationId, context.organizationId),
        eq(statementLines.narration, 'TRF FROM ACME ENERGY LTD CL-0001'),
      ),
    )
  if (!line) throw new Error("The demo needs Acme's transfer on the Zenith statement")
  await receive(db(tx), context.kunle, {
    idempotencyKey: newId(),
    lineId: line.id,
    accountId: context.acmeId,
    propertyId: context.vi,
  })
  return [
    'As Kunle: Cash › Matching has Acme’s ₦540,000.00 "Suggested: City ledger · Acme Energy Ltd"; Corporate accounts › Acme Energy Ltd owes ₦4,420,000.00, ₦1,720,000.00 past terms; Halden Oil Services (Kora Port Harcourt) is over its limit',
  ]
}
