// The demo's site payments (spec: docs/specs/stage-4-site-payments.md, "Demo seed"), through the
// site's own services on Demo Paystack (no network): Kora Victoria Island's site asks for a 30%
// deposit (Ikeja stays Pay at the hotel); Ngozi Eze booked on the site and paid her deposit; Bayo
// Adeyemi booked and never paid, so his booking was released after its 30 minutes.
import { addDays, newId } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { type Actor, recordAudit } from '../audit/record.ts'
import { loadSite } from '../booking-site/access.ts'
import { demoPay } from '../booking-site/checkout.ts'
import { bookOnSiteInTx } from '../booking-site/confirm.ts'
import { type PaySetup, sitePaySetup } from '../booking-site/pay.ts'
import { releaseHold } from '../booking-site/release.ts'
import type { Database } from '../db/client.ts'
import { bookingSites, siteBookings } from '../db/schema/booking-site.ts'
import { ratePlans } from '../db/schema/rates.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import type { PaystackDeps } from '../paystack/context.ts'
import { DemoProvider } from '../providers/demo-payments.ts'
import type { Tx } from '../reservations/context.ts'
import { demoSiteSlug } from './booking-site.ts'

type Context = {
  organizationId: string
  groupSlug: string
  vi: string
  businessDate: string
  actor: Actor
}

type Guest = { firstName: string; lastName: string; phone: string; email: string }

// A one-room, two-night Best available booking on the site, on the first type free from `from`
// days after the business date (the demo's other bookings fill some nights).
async function bookOnSite(tx: Tx, context: Context, guest: Guest, from: number, pay: PaySetup) {
  const loaded = await loadSite(tx, demoSiteSlug(context.groupSlug, 'vi'), { allFeatures: true })
  if (!loaded) throw new Error('The demo booking site should be on')
  const types = await tx
    .select({ id: roomTypes.id, code: roomTypes.code })
    .from(roomTypes)
    .where(eq(roomTypes.propertyId, context.vi))
  const [bar] = await tx
    .select({ id: ratePlans.id })
    .from(ratePlans)
    .where(and(eq(ratePlans.propertyId, context.vi), eq(ratePlans.code, 'BAR')))
  if (!bar) throw new Error('The demo booking needs Best available')
  const order = ['STQ', 'DLK', 'EXK', 'JRS']
  for (const days of [from, from + 1, from + 2, from + 3]) {
    for (const code of order) {
      const type = types.find((t) => t.code === code)
      if (!type) continue
      const arrival = addDays(context.businessDate, days)
      try {
        return await tx.transaction((savepoint) =>
          bookOnSiteInTx(
            savepoint,
            loaded,
            {
              idempotencyKey: newId(),
              roomTypeId: type.id,
              ratePlanId: bar.id,
              arrival,
              departure: addDays(arrival, 2),
              adults: 2,
              children: 0,
              rooms: 1,
              ...guest,
            },
            'demo-seed',
            {},
            pay,
          ),
        )
      } catch (error) {
        if ((error as { data?: { code?: string } }).data?.code !== 'SOLD_OUT') throw error
      }
    }
  }
  throw new Error(`No room free for ${guest.firstName} ${guest.lastName}'s site booking`)
}

export async function seedSitePayments(tx: Tx, context: Context): Promise<string[]> {
  const db = tx as unknown as Database
  const deps: PaystackDeps = {
    db,
    email: { send: async () => {} },
    webOrigin: '',
    payments: {
      providers: (target) => new DemoProvider(db, target.connectionId),
      publicBaseUrl: 'http://localhost:5180',
      demoAllowed: true,
      customerEmailDomain: 'guests.vento.invalid',
    },
  }
  const [site] = await tx
    .update(bookingSites)
    .set({ payment: 'deposit', depositRule: 'percent', depositPercent: '30.00' })
    .where(
      and(
        eq(bookingSites.organizationId, context.organizationId),
        eq(bookingSites.propertyId, context.vi),
      ),
    )
    .returning()
  if (!site) throw new Error('The demo needs Victoria Island on the booking site')
  await recordAudit(tx, context.actor, {
    action: 'booking_site.payment_settings_changed',
    entityType: 'booking_site',
    entityId: site.id,
    propertyId: context.vi,
    businessDate: context.businessDate,
    before: { payment: 'hotel', depositRule: null, depositPercent: null },
    after: { payment: 'deposit', depositRule: 'percent', depositPercent: '30.00' },
  })
  const loaded = await loadSite(tx, site.slug, { allFeatures: true })
  if (!loaded) throw new Error('The demo booking site should be on')
  const pay = await sitePaySetup(tx, loaded, true)
  if (!pay.fee) throw new Error('The demo site payments need Demo Paystack connected')

  const paid = await bookOnSite(
    tx,
    context,
    {
      firstName: 'Ngozi',
      lastName: 'Eze',
      phone: '+2348065530211',
      email: 'ngozi.eze@example.com',
    },
    9,
    pay,
  )
  await demoPay(deps, paid)

  const unpaid = await bookOnSite(
    tx,
    context,
    {
      firstName: 'Bayo',
      lastName: 'Adeyemi',
      phone: '+2348025530377',
      email: 'bayo.adeyemi@example.com',
    },
    12,
    pay,
  )
  const [held] = await tx
    .select({ until: siteBookings.paymentHoldUntil })
    .from(siteBookings)
    .where(eq(siteBookings.reservationId, unpaid))
  const after = new Date((held?.until ?? new Date()).getTime() + 60_000)
  const released = await releaseHold(
    deps,
    { organizationId: context.organizationId, propertyId: context.vi, reservationId: unpaid },
    after,
  )
  if (released !== 'released') throw new Error(`The demo's unpaid site booking was ${released}`)

  return [
    `Site payments (Demo Paystack, local only): Victoria Island's site asks a 30% deposit (Ikeja: pay at the hotel); Ngozi Eze paid hers on the site; Bayo Adeyemi's unpaid booking was released after 30 minutes`,
  ]
}
