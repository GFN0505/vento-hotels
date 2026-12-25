// What the guest sees and does about a transfer hold (decision 0055): the account, the amount, the
// booking number as the description and the time it's held until, on the booking site's done page
// and Manage booking; and "I've paid", which opens the hotel's WhatsApp with the details filled in
// (the guest attaches the receipt there) and tells the desk here. Pressing it never confirms
// anything: someone still has to see the money in the bank. It keeps the booking an hour past its
// time so the desk can check, and is ignored when pressed again within two minutes.
import {
  calendarDateIn,
  clockAt,
  dec,
  formatNaira,
  type SiteTransfer,
  siteDayWords,
  TRANSFER_HOLD_RULES,
  toAmount,
  whatsAppPaidLink,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { transferHolds } from '../db/schema/transfer-holds.ts'
import { notify } from '../notifications/notify.ts'
import { type HoldRow, lockHold, type Reader } from './context.ts'
import { releaseAt } from './release.ts'

export async function holdOf(db: Reader, reservationId: string): Promise<HoldRow | null> {
  const [row] = await db
    .select()
    .from(transferHolds)
    .where(eq(transferHolds.reservationId, reservationId))
  return row ?? null
}

// "16:30" today at the hotel, else "16:30, Thu 3 Dec".
export function holdTimeWords(at: Date, timeZone: string, now = new Date()): string {
  const clock = clockAt(at, timeZone)
  const day = calendarDateIn(timeZone, at)
  return day === calendarDateIn(timeZone, now) ? `${clock} today` : `${clock}, ${siteDayWords(day)}`
}

export function transferViewOf(
  hold: HoldRow,
  booking: {
    number: string
    guestName: string
    arrival: string
    departure: string
    total: string
    timeZone: string
    hotelWhatsApp: string | null
    bookAgain: string | null
    // By the terms booked on (terms.ts).
    split: { kept: string; back: string }
  },
): SiteTransfer {
  const { kept, back } = booking.split
  const some = (amount: string) => (dec(amount).greaterThan(0) ? formatNaira(amount) : null)
  const until = releaseAt(hold)
  return {
    status: hold.status,
    kind: hold.kind,
    amount: hold.amount,
    amountText: formatNaira(hold.amount),
    laterText: formatNaira(toAmount(dec(booking.total).minus(hold.amount))),
    account: {
      bankName: hold.bankName,
      accountNumber: hold.accountNumber,
      accountName: hold.accountName,
    },
    reference: booking.number,
    holdUntil: until.toISOString(),
    holdUntilText: holdTimeWords(until, booking.timeZone),
    saidPaidAt: hold.saidPaidAt?.toISOString() ?? null,
    whatsAppUrl:
      hold.status === 'awaiting'
        ? whatsAppPaidLink(booking.hotelWhatsApp, {
            number: booking.number,
            guestName: booking.guestName,
            arrival: booking.arrival,
            departure: booking.departure,
            amount: hold.amount,
          })
        : null,
    ifSent: { kept, keptText: some(kept), backText: some(back) },
    bookAgain: booking.bookAgain,
  }
}

export type SaidPaid = 'told' | 'again' | 'too_soon' | 'not_awaiting'

// The guest pressed "I've paid": the desk is told the first time (the list puts it first), each
// press keeps the booking an hour more, and every one is audited.
export async function guestSaidPaid(
  db: Database,
  booking: { reservationId: string; number: string; guestName: string },
  now = new Date(),
): Promise<SaidPaid> {
  return db.transaction(async (tx) => {
    const hold = await lockHold(tx, booking.reservationId)
    if (hold?.status !== 'awaiting' || releaseAt(hold).getTime() <= now.getTime()) {
      return 'not_awaiting'
    }
    const gap = TRANSFER_HOLD_RULES.saidPaidGapSeconds * 1000
    if (hold.lastSaidPaidAt && now.getTime() - hold.lastSaidPaidAt.getTime() < gap) {
      return 'too_soon'
    }
    const first = hold.saidPaidCount === 0
    await tx
      .update(transferHolds)
      .set({
        saidPaidAt: hold.saidPaidAt ?? now,
        lastSaidPaidAt: now,
        saidPaidCount: hold.saidPaidCount + 1,
        updatedAt: now,
      })
      .where(eq(transferHolds.id, hold.id))
    await recordSystemAudit(
      tx,
      hold.organizationId,
      {
        action: 'transfer_hold.guest_said_paid',
        entityType: 'transfer_hold',
        entityId: hold.id,
        propertyId: hold.propertyId,
        after: {
          reservationNumber: booking.number,
          amount: hold.amount,
          times: hold.saidPaidCount + 1,
          keptUntil: releaseAt({ ...hold, saidPaidAt: hold.saidPaidAt ?? now }).toISOString(),
        },
      },
      'Guest',
    )
    if (first) {
      await notify(tx, {
        organizationId: hold.organizationId,
        propertyId: hold.propertyId,
        eventKey: `said-paid:${hold.id}`,
        subject: {
          kind: 'transfer_said_paid',
          reservationId: booking.reservationId,
          holdId: hold.id,
          number: booking.number,
          guestName: booking.guestName,
          amount: hold.amount,
        },
      })
    }
    return first ? 'told' : 'again'
  })
}
