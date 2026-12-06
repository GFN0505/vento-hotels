// The demo's folios, payments and deposits (spec: stage-1-folios-and-payments.md, "Demo seed"),
// through the folio and payment services on their own business dates, inside brick 9's shifts (the
// cash seed calls each stage while the shift it belongs to is open, then counts what it took, so
// every difference brick 9 seeded stays the same). D is the seed's business date.
// - D−1, Chiamaka's shift 1: Mr Kalu's ₦50,000.00 cash deposit for extras and Food and drinks
//   ₦12,000.00; Mr Kola Shittu's new booking (D+1 → D+3) and its ₦183,750.00 deposit by POS;
//   Laundry ₦8,000.00 and the ₦450,000.00 transfer (Not confirmed) for Mr Asante. (The spec has
//   Tunde take the transfer; he is the one who confirms it at check-out, and nobody confirms a
//   transfer they took, so Chiamaka takes it.)
// - D−1, Tunde's shift 2: Mrs Ngozi Okafor's
//   ₦150,000.00 deposit by transfer (Not confirmed); Mr Chidi Okeke (D−2 → D−1) pays his room in
//   cash ₦5,000.00 over, Tunde refunds the ₦5,000.00 from his drawer and checks him out.
// - D, Chiamaka's shift 1: Mrs Dubois gets Folio B · Lumière SARL (room nights to B), her Laundry
//   moved to B ("Company pays"), a Minibar voided ("Posted to wrong room"), ₦300,000.00 by transfer
//   on B (Not confirmed); Mr Asante's Minibar ₦6,500.00; Mr Shittu cancels after his deadline: the
//   first-night penalty ₦150,000.00 is posted from his deposit, ₦33,750.00 credit needs a decision.
import {
  addDays,
  type CreateReservationInput,
  createReservationSchema,
  dec,
  instantAt,
  newId,
  toAmount,
} from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { posTerminals } from '../db/schema/finance.ts'
import { folios } from '../db/schema/folios.ts'
import { guests, ratePlans, stays } from '../db/schema/index.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import { properties } from '../db/schema/tenancy.ts'
import { addFolioB, movePostings, postCharge, setRouting, voidPosting } from '../folios/post.ts'
import { refund } from '../payments/refund.ts'
import { takePayment } from '../payments/take.ts'
import { bookInTx } from '../reservations/book.ts'
import { cancelReservation, endQuote } from '../reservations/change/end.ts'
import { checkOut, prepareCheckOut } from '../reservations/check-out/check-out.ts'
import type { Access } from '../tenancy/access.ts'
import { checkInNamed, nigerian, type PendingFile, seedIdDocument } from './front-desk.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
const db = (tx: Tx) => tx as unknown as Database

export type FolioSeedContext = {
  organizationId: string
  businessDate: string
  vi: string
  access: { chiamaka: Access; tunde: Access }
  // ID photos to write after the transaction.
  files?: PendingFile[]
}

// What a shift took, for its count: naira cash (net of change and refunds), POS, transfers.
export type Takings = { cash: string; pos: string; transfers: string }
const none = (): Takings => ({ cash: '0.00', pos: '0.00', transfers: '0.00' })

let rrn = 412038877190
const nextRrn = () => String(++rrn)
// Invented session references (the shape banks print), never a real transfer.
const reference = (n: number) => `1000042511${24 + n}99${String(1234 + n).padStart(4, '0')}`

async function stayOf(tx: Tx, propertyId: string, first: string, last: string) {
  const [row] = await tx
    .select({ id: stays.id, status: stays.status })
    .from(stays)
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .where(
      and(
        eq(stays.propertyId, propertyId),
        eq(guests.firstName, first),
        eq(guests.lastName, last),
        inArray(stays.status, ['confirmed', 'checked_in']),
      ),
    )
    .orderBy(stays.arrival)
    .limit(1)
  if (!row) throw new Error(`The demo needs ${first} ${last} at Kora Victoria Island`)
  return row.id
}

async function deskTerminal(tx: Tx, propertyId: string) {
  const [row] = await tx
    .select({ id: posTerminals.id })
    .from(posTerminals)
    .where(and(eq(posTerminals.propertyId, propertyId), eq(posTerminals.name, 'Desk 1')))
  if (!row) throw new Error('The demo needs Moniepoint · Desk 1')
  return row.id
}

const businessDateOf = async (tx: Tx, propertyId: string) => {
  const [row] = await tx
    .select({ date: properties.businessDate })
    .from(properties)
    .where(eq(properties.id, propertyId))
  return row?.date ?? ''
}

const charge = (tx: Tx, who: Access, stayId: string, code: string, price: string, extra = {}) =>
  postCharge(db(tx), who, {
    idempotencyKey: newId(),
    id: newId(),
    stayId,
    letter: 'A',
    chargeCode: code as 'laundry',
    qty: 1,
    unitGross: price,
    ...extra,
  })

async function pay(
  tx: Tx,
  who: Access,
  stayId: string,
  line: Record<string, unknown>,
  letter: 'A' | 'B' = 'A',
) {
  const businessDate = await businessDateOf(tx, (await stayRow(tx, stayId)).propertyId)
  return takePayment(db(tx), who, {
    idempotencyKey: newId(),
    stayId,
    letter,
    lines: [{ id: newId(), currency: 'NGN', ...line } as never],
    occurredAt: new Date().toISOString(),
    businessDate,
  })
}

async function stayRow(tx: Tx, stayId: string) {
  const [row] = await tx.select().from(stays).where(eq(stays.id, stayId))
  if (!row) throw new Error('stay not found')
  return row
}

// D−1, Chiamaka's shift 1 on Desk 1.
export async function foliosMorning(tx: Tx, context: FolioSeedContext): Promise<Takings> {
  const { chiamaka } = context.access
  const { vi } = context
  const D = context.businessDate
  const terminal = await deskTerminal(tx, vi)
  const took = none()
  // Mr Kalu: a cash deposit for extras, and room service.
  const kalu = await stayOf(tx, vi, 'Emeka', 'Kalu')
  await pay(tx, chiamaka, kalu, { method: 'cash', amount: '50000' })
  took.cash = toAmount(dec(took.cash).plus('50000'))
  await charge(tx, chiamaka, kalu, 'food_drinks', '12000', { description: 'Room service dinner' })
  // Mr Kola Shittu books for D+1 → D+3 by phone and pays the deposit by card at the desk.
  const [plan] = await tx
    .select({ id: ratePlans.id })
    .from(ratePlans)
    .where(and(eq(ratePlans.propertyId, vi), eq(ratePlans.code, 'BAR')))
  const [type] = await tx
    .select({ id: roomTypes.id })
    .from(roomTypes)
    .where(and(eq(roomTypes.propertyId, vi), eq(roomTypes.code, 'DLK')))
  const input: CreateReservationInput = {
    idempotencyKey: newId(),
    propertyId: vi,
    guest: {
      kind: 'new',
      fields: {
        title: 'Mr',
        firstName: 'Kola',
        lastName: 'Shittu',
        phone: '+2348057731904',
        nationality: 'NG',
      },
    },
    source: 'phone',
    stays: [
      {
        roomTypeId: type?.id ?? '',
        ratePlanId: plan?.id ?? '',
        arrival: addDays(D, 1),
        departure: addDays(D, 3),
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
    bookInTx(savepoint, chiamaka, createReservationSchema.parse(input), {
      bookedAt: instantAt(addDays(D, -1), '09:15', 'Africa/Lagos'),
      bookedOnBusinessDate: addDays(D, -1),
      trustQuote: true,
    }),
  )
  const [shittu] = await tx
    .select({ id: stays.id })
    .from(stays)
    .where(eq(stays.reservationId, made.id))
  await pay(tx, chiamaka, shittu?.id ?? '', {
    method: 'pos_terminal',
    amount: '183750',
    posTerminalId: terminal,
    reference: nextRrn(),
  })
  took.pos = toAmount(dec(took.pos).plus('183750'))
  // Mr Asante's laundry, and his transfer for the stay (Not confirmed: Tunde confirms it at
  // check-out; nobody confirms a transfer they took).
  const asante = await stayOf(tx, vi, 'Kwame', 'Asante')
  await charge(tx, chiamaka, asante, 'laundry', '8000', { reference: 'LDR-1874' })
  await pay(tx, chiamaka, asante, {
    method: 'bank_transfer',
    amount: '450000',
    reference: reference(1),
    senderName: 'Kwame Asante',
  })
  took.transfers = '450000.00'
  // Stage 2 brick 9: a walk-in in Room 304 out 2 h 50 min later, paid by POS (a quick turn).
  const quick = await quickTurn304(tx, context, terminal)
  took.pos = toAmount(dec(took.pos).plus(quick))
  return took
}

// D−1, owner-morning step 3: Chiamaka sells Room 304 (Standard Queen, BAR) to a walk-in at 11:40,
// takes ₦147,000.00 by POS, and checks him out at 14:30, 2 h 50 min after check-in. Returns the POS.
async function quickTurn304(tx: Tx, context: FolioSeedContext, terminal: string) {
  const { chiamaka } = context.access
  const { vi } = context
  const D1 = addDays(context.businessDate, -1)
  const [room] = await tx
    .execute<{ id: string; type_id: string }>(sql`
    select r.id, r.room_type_id as type_id from rooms r
    where r.property_id = ${vi}::uuid and r.number = '304' and r.archived_at is null
      and not exists (select 1 from stays s where s.room_id = r.id
        and s.status in ('confirmed', 'checked_in', 'checked_out')
        and coalesce(s.room_from, s.arrival) <= ${D1}::date and s.departure > ${D1}::date)`)
    .then((r) => r.rows)
  if (!room) throw new Error('The demo needs Room 304 free last night')
  const [plan] = await tx
    .select({ id: ratePlans.id })
    .from(ratePlans)
    .where(and(eq(ratePlans.propertyId, vi), eq(ratePlans.code, 'BAR')))
  const made = await tx.transaction((savepoint) =>
    bookInTx(
      savepoint,
      chiamaka,
      createReservationSchema.parse({
        idempotencyKey: newId(),
        propertyId: vi,
        guest: {
          kind: 'new',
          fields: {
            title: 'Mr',
            firstName: 'Obinna',
            lastName: 'Nwosu',
            phone: '+2348031177420',
            nationality: 'NG',
          },
        },
        // Sold at the desk (the walk-in service has no back-dating for the seed).
        source: 'direct',
        stays: [
          {
            roomTypeId: room.type_id,
            ratePlanId: plan?.id ?? '',
            arrival: D1,
            departure: context.businessDate,
            adults: 1,
            children: 0,
            quoteHash: 'seed',
            restrictionReason: 'Walk-in',
          },
        ],
      } satisfies CreateReservationInput),
      {
        bookedAt: instantAt(D1, '11:38', 'Africa/Lagos'),
        bookedOnBusinessDate: D1,
        trustQuote: true,
      },
    ),
  )
  const [stay] = await tx.select().from(stays).where(eq(stays.reservationId, made.id))
  if (!stay) throw new Error('The demo needs the Room 304 walk-in')
  await checkInNamed(
    tx,
    { propertyId: vi, restoreTo: D1 },
    {
      who: chiamaka,
      stay,
      roomId: room.id,
      date: D1,
      time: '11:40',
      registration: nigerian(
        { title: 'Mr', firstName: 'Obinna', lastName: 'Nwosu' },
        '12345671384',
        {
          line: '7 Bode Thomas Street',
          city: 'Surulere',
          region: 'Lagos',
        },
      ),
      documentId: await seedIdDocument(tx, chiamaka, vi, context.files ?? []),
    },
  )
  const prep = await prepareCheckOut(db(tx), chiamaka, { stayId: stay.id })
  const due = prep.nightsTotal
  await pay(tx, chiamaka, stay.id, {
    method: 'pos_terminal',
    amount: due,
    posTerminalId: terminal,
    reference: nextRrn(),
  })
  await checkOut(
    db(tx),
    chiamaka,
    {
      idempotencyKey: newId(),
      stayId: stay.id,
      version: (await stayRow(tx, stay.id)).version,
      durationSeconds: 60,
    },
    { at: instantAt(D1, '14:30', 'Africa/Lagos') },
  )
  return due
}

// D−1, Tunde's shift 2 on Desk 1.
export async function foliosAfternoon(tx: Tx, context: FolioSeedContext): Promise<Takings> {
  const { tunde } = context.access
  const { vi } = context
  const D = context.businessDate
  const took = none()
  const okafor = await stayOf(tx, vi, 'Ngozi', 'Okafor')
  await pay(tx, tunde, okafor, {
    method: 'bank_transfer',
    amount: '150000',
    reference: reference(2),
    senderName: 'Ngozi Okafor',
  })
  took.transfers = '150000.00'

  // Mr Chidi Okeke, D−2 → D−1: pays in cash ₦5,000.00 over; Tunde refunds it and checks him out.
  const [plan] = await tx
    .select({ id: ratePlans.id })
    .from(ratePlans)
    .where(and(eq(ratePlans.propertyId, vi), eq(ratePlans.code, 'BAR')))
  const [room] = await tx
    .execute<{ id: string; type_id: string }>(sql`
    select r.id, r.room_type_id as type_id from rooms r join room_types t on t.id = r.room_type_id
    where r.property_id = ${vi}::uuid and t.code = 'STQ' and r.archived_at is null
      and r.number not in ('302', '401', '408', '506', '501', '503', '502', '404', '402', '406', '514',
        '1104', '301', '303', '305', '403', '504', '1102')
      and not exists (select 1 from stays s where s.room_id = r.id and s.status in ('confirmed', 'checked_in')
        and coalesce(s.room_from, s.arrival) <= ${addDays(D, -2)}::date and s.departure > ${addDays(D, -2)}::date)
      and not exists (select 1 from room_out_of_order o where o.room_id = r.id and o.status = 'active'
        and o.from_date <= ${addDays(D, -2)}::date and o.back_in_service > ${addDays(D, -2)}::date)
    order by r.number desc limit 1`)
    .then((r) => r.rows)
  if (!room) return took
  const arrival = addDays(D, -2)
  await tx.update(properties).set({ businessDate: arrival }).where(eq(properties.id, vi))
  const made = await tx.transaction((savepoint) =>
    bookInTx(
      savepoint,
      tunde,
      createReservationSchema.parse({
        idempotencyKey: newId(),
        propertyId: vi,
        guest: {
          kind: 'new',
          fields: {
            title: 'Mr',
            firstName: 'Chidi',
            lastName: 'Okeke',
            phone: '+2348023317788',
            nationality: 'NG',
          },
        },
        source: 'phone',
        stays: [
          {
            roomTypeId: room.type_id,
            ratePlanId: plan?.id ?? '',
            arrival,
            departure: addDays(D, -1),
            adults: 1,
            children: 0,
            quoteHash: 'seed',
            // The demo's restrictions sit on fixed dates while its bookings move with today (only
            // recorded when one applies).
            restrictionReason: 'Guest asked for these dates',
          },
        ],
      } satisfies CreateReservationInput),
      {
        bookedAt: instantAt(addDays(D, -4), '11:00', 'Africa/Lagos'),
        bookedOnBusinessDate: addDays(D, -4),
        trustQuote: true,
      },
    ),
  )
  const [okeke] = await tx.select().from(stays).where(eq(stays.reservationId, made.id))
  if (!okeke) return took
  await checkInNamed(
    tx,
    { propertyId: vi, restoreTo: addDays(D, -1) },
    {
      who: tunde,
      stay: okeke,
      roomId: room.id,
      date: arrival,
      time: '15:10',
      registration: nigerian(
        { title: 'Mr', firstName: 'Chidi', lastName: 'Okeke' },
        '12345670921',
        {
          line: '4 Ogui Road',
          city: 'Enugu',
          region: 'Enugu',
        },
      ),
      documentId: null,
      skipReason: 'Camera not working',
    },
  )
  const prep = await prepareCheckOut(db(tx), tunde, { stayId: okeke.id })
  const due = prep.folios[0]?.balance ?? '0.00'
  const paid = toAmount(dec(due).plus('5000'))
  await pay(tx, tunde, okeke.id, { method: 'cash', amount: paid })
  const [folio] = await tx.select({ id: folios.id }).from(folios).where(eq(folios.stayId, okeke.id))
  await refund(db(tx), tunde, {
    idempotencyKey: newId(),
    id: newId(),
    folioId: folio?.id ?? '',
    originalPaymentId: null,
    amount: '5000',
    method: 'cash',
    reason: 'Double payment',
  })
  await checkOut(db(tx), tunde, {
    idempotencyKey: newId(),
    stayId: okeke.id,
    version: (await stayRow(tx, okeke.id)).version,
    durationSeconds: 75,
  })
  took.cash = toAmount(dec(took.cash).plus(paid).minus('5000'))
  return took
}

// D, Chiamaka's shift 1 on Desk 1 (open, so nothing is counted yet).
export async function foliosToday(tx: Tx, context: FolioSeedContext): Promise<string[]> {
  const { chiamaka } = context.access
  const { vi } = context
  const dubois = await stayOf(tx, vi, 'Claire', 'Dubois')
  await addFolioB(db(tx), chiamaka, { stayId: dubois, payerName: 'Lumière SARL' })
  await setRouting(db(tx), chiamaka, {
    stayId: dubois,
    routing: 'room_nights',
    reason: 'Company confirmed',
  })
  const laundry = await charge(tx, chiamaka, dubois, 'laundry', '8000', { reference: 'LDR-1882' })
  await movePostings(db(tx), chiamaka, {
    idempotencyKey: newId(),
    postingIds: [laundry.id],
    toLetter: 'B',
    reason: 'Company pays',
  })
  const minibar = await charge(tx, chiamaka, dubois, 'minibar', '6500')
  await voidPosting(db(tx), chiamaka, {
    idempotencyKey: newId(),
    postingId: minibar.id,
    reason: 'Posted to wrong room',
  })
  await pay(
    tx,
    chiamaka,
    dubois,
    {
      method: 'bank_transfer',
      amount: '300000',
      reference: reference(3),
      senderName: 'Lumiere SARL',
    },
    'B',
  )
  const asante = await stayOf(tx, vi, 'Kwame', 'Asante')
  await charge(tx, chiamaka, asante, 'minibar', '6500')
  // Mr Shittu cancels after his deadline: the first-night penalty is paid from his deposit.
  const [shittu] = await tx
    .select({ reservationId: stays.reservationId })
    .from(stays)
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .where(
      and(eq(stays.propertyId, vi), eq(guests.firstName, 'Kola'), eq(guests.lastName, 'Shittu')),
    )
  if (shittu) {
    const quoted = await endQuote(db(tx), chiamaka, {
      reservationId: shittu.reservationId,
      mode: 'cancel',
    })
    await cancelReservation(db(tx), chiamaka, {
      idempotencyKey: newId(),
      reservationId: shittu.reservationId,
      version: quoted.version,
      reason: 'guest_request',
    })
  }
  return [
    'Folios: Departures shows Mr Asante "Balance ₦14,500.00" with a ₦450,000.00 transfer not confirmed: check him out (Tunde confirms the transfer)',
    "Mrs Dubois' folio: Folio B · Lumière SARL with the moved laundry, a voided minibar under Show voids, ₦300,000.00 transfer not confirmed",
    'Mr Kalu has ₦38,000.00 credit: a ₦25,000.00 refund is over Chiamaka’s ₦20,000.00 limit',
    'As Tunde: Cash › Deposits held shows Mrs Okafor’s ₦150,000.00 and Mr Kola Shittu’s ₦33,750.00 needing a decision',
  ]
}
