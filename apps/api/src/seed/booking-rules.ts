// The demo's booking rules (decision 0056, spec: docs/specs/stage-6-booking-rules.md, "Demo seed").
// Victoria Island's site asks the first night, by bank transfer whenever Paystack is off, so both of
// its choices work on any server. Kora Abuja asks for the guarantee over Christmas and New Year, and
// Halima Yusuf has a room reserved free there, held until 6 pm on the arrival day.
import { and, eq } from 'drizzle-orm'
import { type Actor, recordAudit } from '../audit/record.ts'
import { loadSite } from '../booking-site/access.ts'
import { sitePaySetup } from '../booking-site/pay.ts'
import { bookingSites } from '../db/schema/booking-site.ts'
import { guestMessages } from '../db/schema/guest-messages.ts'
import type { Tx } from '../reservations/context.ts'
import { demoSiteSlug } from './booking-site.ts'
import { logged } from './guest-messages.ts'
import { bookOnSite } from './pay-by-transfer.ts'

type Context = {
  organizationId: string
  groupSlug: string
  vi: string
  abuja: string
  businessDate: string
  actor: Actor
}

export async function seedBookingRules(tx: Tx, context: Context): Promise<string[]> {
  const slug = demoSiteSlug(context.groupSlug, 'abuja')
  const loaded = await loadSite(tx, slug, { allFeatures: true })
  if (!loaded) throw new Error("Kora Abuja's booking site should be on")
  const free = await bookOnSite(
    tx,
    context,
    {
      firstName: 'Halima',
      lastName: 'Yusuf',
      phone: '+2348095540955',
      email: 'halima.yusuf@example.com',
    },
    4,
    await sitePaySetup(tx, loaded, false),
    'free',
  )
  // Already sent, as the log shows it: the seed leaves nothing for a dev server to send.
  await tx
    .delete(guestMessages)
    .where(and(eq(guestMessages.reservationId, free), eq(guestMessages.status, 'queued')))
  for (const channel of ['sms', 'email'] as const) {
    await logged(tx, free, { kind: 'confirmation', channel, status: 'delivered', at: new Date() })
  }

  const year = Number(context.businessDate.slice(0, 4))
  await change(tx, context, context.abuja, {
    guaranteeDates: [{ from: `${year}-12-24`, to: `${year + 1}-01-01` }],
  })
  await change(tx, context, context.vi, {
    depositRule: 'first_night',
    depositPercent: null,
    transferOn: true,
    transferHoldMinutes: 120,
  })
  return [
    `Booking rules: guests on /book/${slug} and /book/${demoSiteSlug(context.groupSlug, 'vi')} choose Reserve free (held until 6 pm) or Guarantee my room (the first night); Kora Abuja asks for the guarantee from 24 Dec to 1 Jan; Halima Yusuf reserved free there`,
  ]
}

async function change(
  tx: Tx,
  context: Context,
  propertyId: string,
  after: Partial<typeof bookingSites.$inferInsert>,
) {
  const [site] = await tx
    .update(bookingSites)
    .set(after)
    .where(
      and(
        eq(bookingSites.organizationId, context.organizationId),
        eq(bookingSites.propertyId, propertyId),
      ),
    )
    .returning({ id: bookingSites.id })
  if (!site) throw new Error('The demo needs this hotel on the booking site')
  await recordAudit(tx, context.actor, {
    action: 'booking_site.payment_settings_changed',
    entityType: 'booking_site',
    entityId: site.id,
    propertyId,
    businessDate: context.businessDate,
    after,
  })
}
