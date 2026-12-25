// The demo's pay by transfer (decision 0055, spec: docs/specs/stage-6-pay-by-transfer.md, "Demo
// seed"), through the site's own services: Kora Abuja (its company has no Paystack) takes guest
// transfers into Access Bank ••••1122 and opens its booking site asking the first night by transfer,
// held 2 hours. Chidi Nwosu booked and pressed "I've paid"; Funke Bello booked and hasn't paid yet;
// Emeka Obi never paid, so his booking was released. The two waiting holds are kept for two days, so
// they are still on Transfers to confirm whenever someone tries the demo (a real hold is 2 hours).
import { addDays, newId } from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import type { Actor } from '../audit/record.ts'
import { loadSite } from '../booking-site/access.ts'
import { bookOnSiteInTx } from '../booking-site/confirm.ts'
import { type PaySetup, sitePaySetup } from '../booking-site/pay.ts'
import type { Database } from '../db/client.ts'
import { bookingSites } from '../db/schema/booking-site.ts'
import { bankAccounts, paymentMethodSettings } from '../db/schema/finance.ts'
import { guestMessages } from '../db/schema/guest-messages.ts'
import { ratePlans } from '../db/schema/rates.ts'
import { guests, reservations } from '../db/schema/reservations.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import { transferHolds } from '../db/schema/transfer-holds.ts'
import type { Tx } from '../reservations/context.ts'
import { guestSaidPaid } from '../transfer-holds/guest.ts'
import { releaseTransferHold } from '../transfer-holds/release.ts'
import { demoSiteSlug, type SitePhotoFile, seedHotel } from './booking-site.ts'
import { logged } from './guest-messages.ts'

type Context = {
  organizationId: string
  groupSlug: string
  abuja: string
  businessDate: string
  actor: Actor
  withPhotos: boolean
}

type Guest = { firstName: string; lastName: string; phone: string; email: string }
const DEMO_HOLD_MS = 48 * 60 * 60 * 1000

// A one-room, two-night Best available booking, on the first type free from `from` days after the
// business date.
export async function bookOnSite(
  tx: Tx,
  context: Pick<Context, 'groupSlug' | 'abuja' | 'businessDate'>,
  guest: Guest,
  from: number,
  pay: PaySetup,
  reserve: 'free' | 'guarantee' = 'guarantee',
) {
  const loaded = await loadSite(tx, demoSiteSlug(context.groupSlug, 'abuja'), { allFeatures: true })
  if (!loaded) throw new Error("Kora Abuja's booking site should be on")
  const types = await tx
    .select({ id: roomTypes.id, code: roomTypes.code })
    .from(roomTypes)
    .where(eq(roomTypes.propertyId, context.abuja))
  const [bar] = await tx
    .select({ id: ratePlans.id })
    .from(ratePlans)
    .where(and(eq(ratePlans.propertyId, context.abuja), eq(ratePlans.code, 'BAR')))
  if (!bar) throw new Error('The demo booking needs Best available at Kora Abuja')
  for (const days of [from, from + 1, from + 2, from + 3]) {
    for (const code of ['DLK', 'STQ', 'EXK', 'JRS']) {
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
              reserve,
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

async function bookingOf(tx: Tx, reservationId: string) {
  const [row] = await tx
    .select({ number: reservations.number, first: guests.firstName, last: guests.lastName })
    .from(reservations)
    .innerJoin(guests, eq(guests.id, reservations.guestId))
    .where(eq(reservations.id, reservationId))
  if (!row) throw new Error('The demo booking should be there')
  return { reservationId, number: row.number, guestName: `${row.first} ${row.last}` }
}

const keepForTheDemo = (tx: Tx, reservationId: string) =>
  tx
    .update(transferHolds)
    .set({ holdUntil: new Date(Date.now() + DEMO_HOLD_MS) })
    .where(eq(transferHolds.reservationId, reservationId))

export async function seedPayByTransfer(
  tx: Tx,
  context: Context,
): Promise<{ lines: string[]; files: SitePhotoFile[] }> {
  const db = tx as unknown as Database
  const [account] = await tx
    .select({ id: bankAccounts.id })
    .from(bankAccounts)
    .where(
      and(
        eq(bankAccounts.organizationId, context.organizationId),
        eq(bankAccounts.accountNumber, '0690001122'),
      ),
    )
  if (!account) throw new Error("The demo needs Kora Abuja's Access Bank account")
  await tx.insert(paymentMethodSettings).values({
    organizationId: context.organizationId,
    propertyId: context.abuja,
    method: 'bank_transfer',
    enabled: true,
    guestTransferAccountId: account.id,
  })

  const files: SitePhotoFile[] = []
  const slug = demoSiteSlug(context.groupSlug, 'abuja')
  await seedHotel(tx, context, context.abuja, slug, files)
  await tx
    .update(bookingSites)
    .set({
      payment: 'deposit',
      depositRule: 'first_night',
      transferOn: true,
      transferAccountId: account.id,
      transferHoldMinutes: 120,
    })
    .where(eq(bookingSites.propertyId, context.abuja))
  const loaded = await loadSite(tx, slug, { allFeatures: true })
  if (!loaded) throw new Error("Kora Abuja's booking site should be on")
  const pay = await sitePaySetup(tx, loaded, false)
  if (pay.rail !== 'transfer') throw new Error('Kora Abuja should ask for a transfer')

  const said = await bookOnSite(
    tx,
    context,
    {
      firstName: 'Chidi',
      lastName: 'Nwosu',
      phone: '+2348035540612',
      email: 'chidi.nwosu@example.com',
    },
    6,
    pay,
  )
  await keepForTheDemo(tx, said)
  const told = await guestSaidPaid(db, await bookingOf(tx, said))
  if (told !== 'told') throw new Error(`Chidi Nwosu's "I've paid" was ${told}`)

  const waiting = await bookOnSite(
    tx,
    context,
    {
      firstName: 'Funke',
      lastName: 'Bello',
      phone: '+2348025540733',
      email: 'funke.bello@example.com',
    },
    9,
    pay,
  )
  await keepForTheDemo(tx, waiting)

  const unpaid = await bookOnSite(
    tx,
    context,
    {
      firstName: 'Emeka',
      lastName: 'Obi',
      phone: '+2348065540844',
      email: 'emeka.obi@example.com',
    },
    12,
    pay,
  )
  const [hold] = await tx
    .select({ holdUntil: transferHolds.holdUntil })
    .from(transferHolds)
    .where(eq(transferHolds.reservationId, unpaid))
  const after = new Date((hold?.holdUntil ?? new Date()).getTime() + 60_000)
  const released = await releaseTransferHold(
    db,
    { organizationId: context.organizationId, propertyId: context.abuja, reservationId: unpaid },
    after,
  )
  if (released !== 'released') throw new Error(`Emeka Obi's unpaid booking was ${released}`)

  // Already sent, as the log shows them: the seed leaves nothing for a dev server to send.
  const booked = [said, waiting, unpaid]
  await tx
    .delete(guestMessages)
    .where(and(inArray(guestMessages.reservationId, booked), eq(guestMessages.status, 'queued')))
  const at = new Date()
  for (const reservationId of booked) {
    for (const channel of ['sms', 'email'] as const) {
      await logged(tx, reservationId, {
        kind: 'transfer_instructions',
        channel,
        status: 'delivered',
        at,
      })
      if (reservationId === unpaid) {
        await logged(tx, reservationId, {
          kind: 'transfer_released',
          channel,
          status: 'delivered',
          at,
        })
      }
    }
  }

  return {
    lines: [
      `Pay by transfer: /book/${slug} asks the first night by transfer to Access Bank ••••1122 (held 2 hours); Chidi Nwosu says he's paid, Funke Bello hasn't yet (both on Front desk › Transfers to confirm at Kora Abuja); Emeka Obi's unpaid booking was released`,
    ],
    files,
  }
}
