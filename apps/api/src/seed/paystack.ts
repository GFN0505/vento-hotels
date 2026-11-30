// The demo's Paystack (spec: stage-1-paystack-desk-payments.md, "Demo seed"), through the Paystack
// services as on a local server (Demo Paystack, no network), on the seed's business date D:
// - Kora Hospitality Ltd: Demo Paystack connected by Kunle Ade, paying into Zenith ••••4471, fee
//   paid by the guest, the default fee rates. Kora Hotels Abuja Ltd and Kora PH Ltd: not connected.
// - Mr Rasheed Shittu (402, arriving D+1): a ₦150,000.00 deposit by Paystack transfer, asked by
//   Chiamaka on her open shift 1 (the guest paid ₦152,000.00), Confirmed by Paystack.
// - Mrs Dubois' Folio B: a ₦100,000.00 transfer request by Chiamaka that expired; nothing posted.
// - Mrs Bisi Lawal (Standard Queen, Non-refundable, D → D+2, booked by Chiamaka on D−1, in a free
//   Standard Queen): her full-stay deposit by Paystack transfer, Confirmed by Paystack after the
//   settlement was fetched, so it isn't in D's figures (brick 13b: she arrives covered).
// - Paystack's settlement of D's payments (₦150,000.00, net of fees) fetched; its bank line is in
//   the D+1 statement file the CLI writes (paystackSettlementCsv).
import {
  addDays,
  type CreateReservationInput,
  createReservationSchema,
  instantAt,
  newId,
} from '@vento/shared'
import { and, desc, eq } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { ratePlans } from '../db/schema/rates.ts'
import { guests, stays } from '../db/schema/reservations.ts'
import { rooms, roomTypes } from '../db/schema/rooms.ts'
import { properties } from '../db/schema/tenancy.ts'
import { connectPaystack } from '../paystack/connection.ts'
import type { PaystackDeps } from '../paystack/context.ts'
import { demoOutcome } from '../paystack/demo.ts'
import { createPaymentRequest } from '../paystack/requests.ts'
import { syncSettlements } from '../paystack/settlements.ts'
import { DemoProvider } from '../providers/demo-payments.ts'
import { assignRoom } from '../reservations/assign/assign.ts'
import { busyRooms } from '../reservations/assign/room-check.ts'
import { bookInTx } from '../reservations/book.ts'
import type { Access } from '../tenancy/access.ts'
import { zenithAccount } from './matching.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

export type PaystackSeedContext = {
  organizationId: string
  vi: string
  kunle: Access
  chiamaka: Access
}

async function stayOf(tx: Tx, organizationId: string, lastName: string, firstName: string) {
  const [row] = await tx
    .select({ id: stays.id })
    .from(stays)
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .where(
      and(
        eq(stays.organizationId, organizationId),
        eq(guests.lastName, lastName),
        eq(guests.firstName, firstName),
      ),
    )
  if (!row) throw new Error(`The demo needs ${firstName} ${lastName}'s stay`)
  return row.id
}

// Mrs Bisi Lawal: booked yesterday by Chiamaka on Non-refundable (full-stay deposit at booking),
// put in the last Standard Queen free for both nights except 808 (302 stays free for the walk-in;
// 808 is never booked, so the rooms e2e can remove it: brick 7 refuses a room with a booking).
async function bookLawal(tx: Tx, context: PaystackSeedContext) {
  const [hotel] = await tx
    .select({ businessDate: properties.businessDate })
    .from(properties)
    .where(eq(properties.id, context.vi))
  const D = hotel?.businessDate ?? ''
  const [type] = await tx
    .select({ id: roomTypes.id })
    .from(roomTypes)
    .where(and(eq(roomTypes.propertyId, context.vi), eq(roomTypes.code, 'STQ')))
  const [plan] = await tx
    .select({ id: ratePlans.id })
    .from(ratePlans)
    .where(and(eq(ratePlans.propertyId, context.vi), eq(ratePlans.code, 'NRF')))
  if (!type || !plan) throw new Error('The demo needs Standard Queen on Non-refundable')
  const input: CreateReservationInput = {
    idempotencyKey: newId(),
    propertyId: context.vi,
    guest: {
      kind: 'new',
      fields: {
        title: 'Mrs',
        firstName: 'Bisi',
        lastName: 'Lawal',
        phone: '+2348031110305',
        nationality: 'NG',
      },
    },
    source: 'phone',
    stays: [
      {
        roomTypeId: type.id,
        ratePlanId: plan.id,
        arrival: D,
        departure: addDays(D, 2),
        adults: 1,
        children: 0,
        quoteHash: 'seed',
        // The demo's restrictions sit on fixed dates while its bookings move with today (only
        // recorded when one applies).
        restrictionReason: 'Guest asked for these dates',
      },
    ],
  }
  const made = await tx.transaction((savepoint) =>
    bookInTx(savepoint, context.chiamaka, createReservationSchema.parse(input), {
      bookedAt: instantAt(addDays(D, -1), '17:25', 'Africa/Lagos'),
      trustQuote: true,
    }),
  )
  const [stay] = await tx
    .select({ id: stays.id, version: stays.version, total: stays.quotedTotal })
    .from(stays)
    .where(eq(stays.reservationId, made.id))
  if (!stay) throw new Error('The demo booking has no stay')
  const free = await tx
    .select({ id: rooms.id, number: rooms.number })
    .from(rooms)
    .where(and(eq(rooms.propertyId, context.vi), eq(rooms.roomTypeId, type.id)))
    .orderBy(desc(rooms.number))
  const busy = await busyRooms(tx, context.vi, D, addDays(D, 2), stay.id)
  const room = free.find((r) => !busy.has(r.id) && r.number !== '808')
  if (room) {
    await assignRoom(tx, context.chiamaka, {
      idempotencyKey: newId(),
      stayId: stay.id,
      version: stay.version,
      roomId: room.id,
      source: 'dialog',
    })
  }
  return stay
}

export async function seedPaystack(tx: Tx, context: PaystackSeedContext): Promise<string[]> {
  const db = tx as unknown as Database
  const deps: PaystackDeps = {
    db,
    // The seed sends no email: the owners' "Paystack connected" notice is for real changes.
    email: { send: async () => {} },
    webOrigin: '',
    payments: {
      providers: (target) => new DemoProvider(db, target.connectionId),
      publicBaseUrl: 'http://localhost:5180',
      demoAllowed: true,
      customerEmailDomain: 'guests.vento.invalid',
    },
  }
  const kunle: Access = { ...context.kunle, allProperties: true }
  await connectPaystack(deps, kunle, {
    propertyId: context.vi,
    demo: true,
    paysIntoBankAccountId: await zenithAccount(tx, context.organizationId),
    feePayer: 'guest',
  })
  const chiamaka = context.chiamaka
  const shittu = await stayOf(tx, context.organizationId, 'Shittu', 'Rasheed')
  const deposit = await createPaymentRequest(deps, chiamaka, {
    idempotencyKey: newId(),
    id: newId(),
    stayId: shittu,
    kind: 'transfer',
    applied: '150000.00',
  })
  await demoOutcome(deps, chiamaka, { id: deposit.id, outcome: 'pay' })
  const dubois = await stayOf(tx, context.organizationId, 'Dubois', 'Claire')
  const expired = await createPaymentRequest(deps, chiamaka, {
    idempotencyKey: newId(),
    id: newId(),
    stayId: dubois,
    letter: 'B',
    kind: 'transfer',
    applied: '100000.00',
  })
  await demoOutcome(deps, chiamaka, { id: expired.id, outcome: 'expire' })
  await syncSettlements(deps, { organizationId: context.organizationId })
  // Brick 13b: Mrs Lawal's full stay, so the stay is covered when she arrives.
  const lawal = await bookLawal(tx, context)
  const lawalDeposit = await createPaymentRequest(deps, chiamaka, {
    idempotencyKey: newId(),
    id: newId(),
    stayId: lawal.id,
    kind: 'transfer',
    applied: lawal.total,
  })
  await demoOutcome(deps, chiamaka, { id: lawalDeposit.id, outcome: 'pay' })
  return [
    "Paystack (Demo Paystack, local only): Mr Rasheed Shittu's ₦150,000.00 deposit Confirmed by Paystack; an expired ₦100,000.00 transfer on Mrs Dubois' Folio B; as Chiamaka, Take payment › Card or Bank transfer shows the fee and the demo box",
  ]
}
