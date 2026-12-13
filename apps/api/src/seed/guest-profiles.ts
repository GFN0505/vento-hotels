// The demo's guest profiles (spec: docs/specs/stage-4-guest-profiles.md, "Demo seed"), relative to
// the business date D:
// - Mr Kwame Mensah, VIP: a stay at Kora Victoria Island (D−40 → D−38, checked out) and one booked at
//   Kora Ikeja GRA by Ifeoma (D+30 → D+32); preferences "High floor" and "Extra pillows"; one note by Tunde;
// - a possible duplicate pair, Ama Owusu twice on the same phone (one with an email);
// - Mr Segun Bankole, blacklisted by Tunde with a reason;
// - Block blacklisted guests on at Kora Victoria Island, off at Kora Ikeja GRA.
// Everything is made up. Written as the services write it, with the audit events.
import {
  addDays,
  type CreateReservationInput,
  createReservationSchema,
  instantAt,
  newId,
} from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { guestMessages } from '../db/schema/guest-messages.ts'
import { guestBlacklistEvents, guestNotes } from '../db/schema/guest-profiles.ts'
import { ratePlans } from '../db/schema/rates.ts'
import { guests, reservations, stays } from '../db/schema/reservations.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import { properties } from '../db/schema/tenancy.ts'
import { bookInTx } from '../reservations/book.ts'
import type { Access } from '../tenancy/access.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

type Context = {
  organizationId: string
  hotels: { vi: string; ikeja: string }
  businessDate: string
  // Tunde Bello, GM at Victoria Island: books there, blacklists and sets its block.
  tunde: Access
  // Ifeoma Nnadi, front desk at Ikeja: books Mr Mensah's Ikeja stay.
  ifeoma: Access
}

export const DEMO_BLACKLIST_REASON = 'Left without paying ₦180,000 for room 214, 2 Nov'

export async function seedGuestProfiles(tx: Tx, context: Context): Promise<string[]> {
  const { organizationId, tunde } = context
  const { vi, ikeja } = context.hotels
  const D = context.businessDate

  // A hotel's business date moved to `date` for one booking, then back to its own.
  async function on<T>(propertyId: string, date: string, step: () => Promise<T>): Promise<T> {
    const [hotel] = await tx
      .select({ businessDate: properties.businessDate })
      .from(properties)
      .where(eq(properties.id, propertyId))
    await tx.update(properties).set({ businessDate: date }).where(eq(properties.id, propertyId))
    try {
      return await step()
    } finally {
      await tx
        .update(properties)
        .set({ businessDate: hotel?.businessDate ?? D })
        .where(eq(properties.id, propertyId))
    }
  }
  async function deluxeAt(propertyId: string) {
    const [type] = await tx
      .select({ id: roomTypes.id })
      .from(roomTypes)
      .where(and(eq(roomTypes.propertyId, propertyId), eq(roomTypes.code, 'DLK')))
    const [plan] = await tx
      .select({ id: ratePlans.id })
      .from(ratePlans)
      .where(and(eq(ratePlans.propertyId, propertyId), eq(ratePlans.code, 'BAR')))
    if (!type || !plan) throw new Error('The demo needs Deluxe King and BAR at every hotel')
    return { roomTypeId: type.id, ratePlanId: plan.id }
  }
  async function book(
    by: Access,
    propertyId: string,
    guestId: string,
    arrival: string,
    bookedOn: string,
  ) {
    const input: CreateReservationInput = {
      idempotencyKey: newId(),
      propertyId,
      guest: { kind: 'existing', id: guestId },
      source: 'phone',
      stays: [
        {
          ...(await deluxeAt(propertyId)),
          arrival,
          departure: addDays(arrival, 2),
          adults: 1,
          children: 0,
          quoteHash: 'seed',
          restrictionReason: 'Guest asked for these dates',
        },
      ],
    }
    return on(propertyId, bookedOn, () =>
      tx.transaction((savepoint) =>
        bookInTx(savepoint, by, createReservationSchema.parse(input), {
          bookedAt: instantAt(bookedOn, '11:00', 'Africa/Lagos'),
          bookedOnBusinessDate: bookedOn,
          trustQuote: true,
        }),
      ),
    )
  }

  // --- Mr Kwame Mensah ----------------------------------------------------------------------------
  const [kwame] = await tx
    .insert(guests)
    .values({
      organizationId,
      title: 'Mr',
      firstName: 'Kwame',
      lastName: 'Mensah',
      phone: '+233244550147',
      email: 'kwame.mensah@guest.example',
      nationality: 'GH',
      vip: true,
      preferences: ['High floor', 'Extra pillows'],
    })
    .returning({ id: guests.id })
  if (!kwame) throw new Error('Kwame Mensah was not saved')
  const before = addDays(D, -40)
  const past = await book(tunde, vi, kwame.id, before, addDays(before, -10))
  // Checked out before the demo's folios begin (as the front desk seed does for Mrs Okafor).
  const checkedIn = instantAt(before, '15:10', 'Africa/Lagos')
  const checkedOut = instantAt(addDays(before, 2), '11:20', 'Africa/Lagos')
  await tx
    .update(stays)
    .set({
      status: 'checked_out',
      checkedInAt: checkedIn,
      checkedInByMemberId: tunde.memberId,
      checkedInByName: tunde.userName,
      checkedInBusinessDate: before,
      checkedOutAt: checkedOut,
      checkedOutByMemberId: tunde.memberId,
      checkedOutByName: tunde.userName,
      checkedOutBusinessDate: addDays(before, 2),
    })
    .where(eq(stays.reservationId, past.id))
  await tx.update(reservations).set({ status: 'checked_out' }).where(eq(reservations.id, past.id))
  const upcoming = await book(context.ifeoma, ikeja, kwame.id, addDays(D, 30), D)
  // The demo's history, not new bookings: no confirmations go out to his (made-up) number.
  await tx.delete(guestMessages).where(inArray(guestMessages.reservationId, [past.id, upcoming.id]))
  const note = 'Flies in from Accra; usually arrives after 10pm. Keep his room ready late.'
  await tx.insert(guestNotes).values({
    organizationId,
    guestId: kwame.id,
    body: note,
    byMemberId: tunde.memberId,
    byName: tunde.userName,
  })
  await recordAudit(tx, tunde, {
    action: 'guest.note_added',
    entityType: 'guest',
    entityId: kwame.id,
    after: { length: note.length },
  })

  // --- Ama Owusu, twice ---------------------------------------------------------------------------
  await tx.insert(guests).values([
    {
      organizationId,
      title: 'Ms',
      firstName: 'Ama',
      lastName: 'Owusu',
      phone: '+233205551289',
      nationality: 'GH',
    },
    {
      organizationId,
      title: 'Ms',
      firstName: 'Ama',
      lastName: 'Owusu',
      phone: '+233205551289',
      email: 'ama.owusu@guest.example',
      nationality: 'GH',
    },
  ])

  // --- Mr Segun Bankole, blacklisted --------------------------------------------------------------
  const [segun] = await tx
    .insert(guests)
    .values({
      organizationId,
      title: 'Mr',
      firstName: 'Segun',
      lastName: 'Bankole',
      phone: '+2348035550192',
      nationality: 'NG',
      blacklisted: true,
      blacklistReason: DEMO_BLACKLIST_REASON,
      blacklistedAt: instantAt(addDays(D, -20), '09:30', 'Africa/Lagos'),
    })
    .returning({ id: guests.id })
  if (!segun) throw new Error('Segun Bankole was not saved')
  await tx.insert(guestBlacklistEvents).values({
    organizationId,
    guestId: segun.id,
    action: 'blacklisted',
    reason: DEMO_BLACKLIST_REASON,
    byMemberId: tunde.memberId,
    byName: tunde.userName,
  })
  await recordAudit(tx, tunde, {
    action: 'guest.blacklisted',
    entityType: 'guest',
    entityId: segun.id,
    reason: DEMO_BLACKLIST_REASON,
    before: { blacklisted: false },
    after: { blacklisted: true },
  })

  // --- Block blacklisted guests: on at Victoria Island, off at Ikeja ------------------------------
  await tx.update(properties).set({ blockBlacklistedGuests: true }).where(eq(properties.id, vi))
  await recordAudit(tx, tunde, {
    action: 'property.blacklist_block_changed',
    entityType: 'property',
    entityId: vi,
    propertyId: vi,
    businessDate: D,
    before: { on: false },
    after: { on: true },
  })

  return [
    `Guests: Mr Kwame Mensah (VIP) with a stay at Kora Victoria Island and ${upcoming.number} at Kora Ikeja GRA, "High floor" and "Extra pillows", and Tunde's note`,
    'Guests › Possible duplicates: Ama Owusu twice on one phone; compare and merge them as Tunde',
    `Mr Segun Bankole is blacklisted ("${DEMO_BLACKLIST_REASON}"): pick him in New reservation to see the banner; Kora Victoria Island blocks him, Kora Ikeja GRA warns`,
  ]
}
