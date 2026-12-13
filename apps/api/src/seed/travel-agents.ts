// The demo's travel agents (spec: docs/specs/stage-4-travel-agents.md, "Demo seed"), relative to the
// business date D:
// - "Agent net" at Kora Victoria Island, a plan for linked accounts and agents (Deluxe King
//   ₦125,000, Executive King ₦175,000, all-in);
// - Skyline Travel & Tours, commission 10%, linked to Agent net, with two bookings by Chiamaka
//   (SKY-55790 for Mr Musa Danjuma, D+8 → D+11, after the week the chart's tests count;
//   SKY-55804 for Mrs Funke Alabi, D+14 → D+16);
// - Harmattan Holidays, no plan and no bookings.
// Everything is made up. Written through the services (agents, links and bookings), as Tunde and
// Chiamaka would make them, with their audit events.
import {
  addDays,
  type CreateReservationInput,
  createReservationSchema,
  instantAt,
  newId,
} from '@vento/shared'
import { and, eq, inArray, max } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { guestMessages } from '../db/schema/guest-messages.ts'
import { ratePlanRoomTypes, ratePlans } from '../db/schema/rates.ts'
import { guests } from '../db/schema/reservations.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import { termColumns } from '../rates/plan-model.ts'
import { bookInTx } from '../reservations/book.ts'
import type { Access } from '../tenancy/access.ts'
import { createAgent } from '../travel-agents/agents.ts'
import { setPlanAgents } from '../travel-agents/plans.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

type Context = {
  organizationId: string
  vi: string
  businessDate: string
  // Tunde Bello, GM at Victoria Island: adds the agencies and links the plan.
  tunde: Access
  // Chiamaka Eze, front desk at Victoria Island: books for Skyline.
  chiamaka: Access
}

export const AGENT_NET_CODE = 'AGNET'

async function agentNetPlan(tx: Tx, context: Context): Promise<{ id: string; dlk: string }> {
  const { organizationId, vi } = context
  const types = await tx
    .select({ id: roomTypes.id, code: roomTypes.code })
    .from(roomTypes)
    .where(and(eq(roomTypes.propertyId, vi), inArray(roomTypes.code, ['DLK', 'EXK'])))
  const dlk = types.find((type) => type.code === 'DLK')?.id
  const exk = types.find((type) => type.code === 'EXK')?.id
  if (!dlk || !exk)
    throw new Error('The demo needs Deluxe King and Executive King at Victoria Island')
  const [last] = await tx
    .select({ value: max(ratePlans.sortOrder) })
    .from(ratePlans)
    .where(eq(ratePlans.propertyId, vi))
  const terms = {
    name: 'Agent net',
    code: AGENT_NET_CODE,
    pricing: 'own' as const,
    parentId: null,
    adjustment: null,
    mealPlan: 'room_only' as const,
    mealAllocation: null,
    cancellation: {
      kind: 'free_until' as const,
      hours: 48,
      penalty: { kind: 'first_night' as const },
    },
    deposit: { kind: 'none' as const },
    minStay: 1,
    extraAdult: null,
    bookableBy: 'corporate_only' as const,
    pricesIncludeTaxes: true,
  }
  const [plan] = await tx
    .insert(ratePlans)
    .values({
      ...termColumns(terms),
      organizationId,
      propertyId: vi,
      sortOrder: (last?.value ?? 0) + 1,
    })
    .returning({ id: ratePlans.id })
  if (!plan) throw new Error('Agent net was not saved')
  const prices = [
    { roomTypeId: dlk, weekday: '125000.00' },
    { roomTypeId: exk, weekday: '175000.00' },
  ]
  await tx.insert(ratePlanRoomTypes).values(
    prices.map((price) => ({
      organizationId,
      propertyId: vi,
      ratePlanId: plan.id,
      roomTypeId: price.roomTypeId,
      weekdayPrice: price.weekday,
    })),
  )
  await recordAudit(tx, context.tunde, {
    action: 'rate_plan.created',
    entityType: 'rate_plan',
    entityId: plan.id,
    propertyId: vi,
    businessDate: addDays(context.businessDate, -20),
    after: {
      ...terms,
      roomTypes: prices.map((price) => ({ ...price, weekend: null })),
      liveProperty: true,
    },
  })
  return { id: plan.id, dlk }
}

export async function seedTravelAgents(tx: Tx, context: Context): Promise<string[]> {
  const { organizationId, vi, tunde, chiamaka } = context
  const D = context.businessDate
  const plan = await agentNetPlan(tx, context)
  const skyline = await createAgent(tx, tunde, {
    name: 'Skyline Travel & Tours',
    contactName: 'Bisi Lawal',
    phone: '+2348095550143',
    email: 'reservations@skyline-travel.example',
    iataNumber: '86123452',
    commissionPercent: '10',
    notes: 'Conference and Hajj travel. Sends rooming lists by email a week ahead.',
  })
  await createAgent(tx, tunde, {
    name: 'Harmattan Holidays',
    contactName: 'Musa Garba',
    phone: '+2348075550188',
    email: 'desk@harmattan-holidays.example',
  })
  await setPlanAgents(tx, tunde, { ratePlanId: plan.id, agentIds: [skyline.id] })

  const booked: string[] = []
  const bookings = [
    {
      title: 'Mr',
      first: 'Musa',
      last: 'Danjuma',
      phone: '+2348095550161',
      ref: 'SKY-55790',
      from: 8,
      nights: 3,
      on: -4,
    },
    {
      title: 'Mrs',
      first: 'Funke',
      last: 'Alabi',
      phone: '+2348095550162',
      ref: 'SKY-55804',
      from: 14,
      nights: 2,
      on: -1,
    },
  ]
  for (const b of bookings) {
    const [guest] = await tx
      .insert(guests)
      .values({
        organizationId,
        title: b.title,
        firstName: b.first,
        lastName: b.last,
        phone: b.phone,
        nationality: 'NG',
      })
      .returning({ id: guests.id })
    if (!guest) throw new Error(`${b.first} ${b.last} was not saved`)
    const arrival = addDays(D, b.from)
    const bookedOn = addDays(D, b.on)
    const input: CreateReservationInput = {
      idempotencyKey: newId(),
      propertyId: vi,
      guest: { kind: 'existing', id: guest.id },
      source: 'phone',
      travelAgentId: skyline.id,
      agentReference: b.ref,
      stays: [
        {
          roomTypeId: plan.dlk,
          ratePlanId: plan.id,
          arrival,
          departure: addDays(arrival, b.nights),
          adults: 1,
          children: 0,
          quoteHash: 'seed',
          restrictionReason: 'Agency booked these dates',
        },
      ],
    }
    const made = await tx.transaction((savepoint) =>
      bookInTx(savepoint, chiamaka, createReservationSchema.parse(input), {
        bookedAt: instantAt(bookedOn, '10:40', 'Africa/Lagos'),
        bookedOnBusinessDate: bookedOn,
        trustQuote: true,
      }),
    )
    booked.push(made.id)
  }
  // The demo's history, not new bookings: no confirmations go out to the made-up numbers.
  await tx.delete(guestMessages).where(inArray(guestMessages.reservationId, booked))
  return [
    'Travel agents: Skyline Travel & Tours (10%, Agent net at Kora Victoria Island, 2 bookings) and Harmattan Holidays. Open Guests › Travel agents, or book for Skyline in New reservation.',
  ]
}
