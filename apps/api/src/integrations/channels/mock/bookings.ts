// Demo channels' booking revisions: shaped as Channex sends them (channex/bookings.ts), with a
// masked test card in `guarantee`, so a demo booking goes through the same card removal and reading
// code as a real one. For "Send a demo booking", the demo seed and tests; never sent anywhere.
import { addDays, dec, newId, nightsBetween, toAmount } from '@vento/shared'
import { withoutCard } from '../channex/bookings.ts'
import type { FetchedRevision, RevisionSummary } from '../provider.ts'

export type DemoRevisionInput = {
  status: 'new' | 'modified' | 'cancelled'
  channelName: string
  reference: string
  bookingId: string
  arrival: string
  departure: string
  providerRoomTypeId: string | null
  providerRatePlanId: string | null
  // Per night, all-in, naira.
  nightPrice: string
  adults?: number
  // Rooms of the same type on the booking (1 by default).
  rooms?: number
  guest: { name: string; surname: string; mail?: string | null; phone?: string | null }
  paidBy: 'ota' | 'hotel'
  notes?: string | null
  // When Channex got it; now by default.
  at?: Date
  currency?: string
}

// "2026-12-08T10:03:29.335000": Channex's inserted_at (UTC, no offset).
export const insertedAt = (at: Date) => `${at.toISOString().slice(0, 23)}000`

export function demoRevision(input: DemoRevisionInput): FetchedRevision {
  const nights = nightsBetween(input.arrival, input.departure)
  const days: Record<string, string> = {}
  for (let i = 0; i < nights; i++) days[addDays(input.arrival, i)] = input.nightPrice
  const amount = toAmount(dec(input.nightPrice).times(nights))
  const id = newId()
  const attributes = {
    id,
    booking_id: input.bookingId,
    property_id: null,
    unique_id: `DEMO-${input.reference}`,
    system_id: input.reference,
    ota_reservation_code: input.reference,
    ota_name: input.channelName,
    status: input.status,
    arrival_date: input.arrival,
    departure_date: input.departure,
    arrival_hour: null,
    currency: input.currency ?? 'NGN',
    amount: toAmount(dec(amount).times(input.rooms ?? 1)),
    payment_collect: input.paidBy === 'ota' ? 'ota' : 'property',
    payment_type: input.paidBy === 'ota' ? 'credit_card' : null,
    occupancy: { adults: input.adults ?? 2, children: 0, infants: 0 },
    customer: {
      name: input.guest.name,
      surname: input.guest.surname,
      mail: input.guest.mail ?? null,
      phone: input.guest.phone ?? null,
      country: 'NG',
      language: 'en',
    },
    // A masked test card, as an OTA's virtual card arrives: removed before it is stored.
    guarantee: {
      card_number: '411111******1111',
      card_type: 'VI',
      cardholder_name: 'Demo Card',
      cvv: '***',
      expiration_date: '12/2028',
      is_virtual: true,
    },
    notes: input.notes ?? null,
    services: [],
    rooms: Array.from({ length: input.rooms ?? 1 }, () => ({
      room_type_id: input.providerRoomTypeId,
      rate_plan_id: input.providerRatePlanId,
      checkin_date: input.arrival,
      checkout_date: input.departure,
      amount,
      days,
      occupancy: { adults: input.adults ?? 2, children: 0, infants: 0 },
    })),
    inserted_at: insertedAt(input.at ?? new Date()),
  }
  const { value, removed } = withoutCard(attributes)
  const raw = value as Record<string, unknown>
  if (removed) raw.card_removed = true
  const summary: RevisionSummary = {
    providerRevisionId: id,
    providerBookingId: input.bookingId,
    kind: input.status,
    channelName: input.channelName,
    channelReference: input.reference,
    revisionAt: attributes.inserted_at,
  }
  return { summary, raw }
}
