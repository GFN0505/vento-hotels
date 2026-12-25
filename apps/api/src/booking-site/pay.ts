// Paying on the booking site (Stage 4 brick 2, spec: docs/specs/stage-4-site-payments.md, decision
// 0039): the hotel's setting, the owning company's Paystack connection that takes the money, the
// quote the guest sees, and the payment request a booking makes in its own transaction: a desk
// request (brick 11b) of kind `checkout` with no shift and no person, so every check, webhook and
// recording path stays the one recordProviderPayment.
import {
  type FeePayer,
  type FeeRate,
  grossUp,
  newId,
  requestReference,
  SITE_PAYMENT_RULES,
  type SitePay,
  type SitePaymentSetting,
  sitePayNow,
  sitePayView,
  toAmount,
} from '@vento/shared'
import { and, asc, eq } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import type { bookingSites } from '../db/schema/booking-site.ts'
import {
  type ConnectionRow,
  paymentProviderConnections,
  paymentRequests,
} from '../db/schema/paystack.ts'
import { reservations, stays } from '../db/schema/reservations.ts'
import { properties } from '../db/schema/tenancy.ts'
import { ensureFolio, type Tx } from '../folios/context.ts'
import { rateInForce, rateOf } from '../paystack/context.ts'
import { paystackOn as serverTakesPaystack } from '../paystack/switch.ts'
import { transferAccountFor } from '../transfer-holds/context.ts'
import { type LoadedSite, SITE_ACTOR } from './access.ts'
import { payOff } from './errors.ts'

type Reader = Pick<Database, 'select'>
type SiteRow = typeof bookingSites.$inferSelect
type Hotel = Pick<LoadedSite['hotel'], 'entityId' | 'liveSince'>

export const NOT_CONNECTED = 'Connect Paystack in Settings › Payments first.'
// Paystack is off for this server (decision 0056): a transfer is the way to take money.
export const NEEDS_TRANSFER = 'Turn on bank transfers first, so guests have a way to pay.'

export function paySettingOf(site: SiteRow): SitePaymentSetting {
  if (site.payment === 'full') return { payment: 'full' }
  if (site.payment === 'deposit' && site.depositRule === 'percent' && site.depositPercent) {
    return { payment: 'deposit', depositRule: 'percent', depositPercent: site.depositPercent }
  }
  if (site.payment === 'deposit') return { payment: 'deposit', depositRule: 'first_night' }
  return { payment: 'hotel' }
}

// The company's active connection, or why the site can't take money through it: none, or a test
// key on a live hotel (Demo Paystack is the local stand-in, allowed on the demo's live hotels).
export function connectionProblem(
  connection: ConnectionRow | undefined,
  hotel: Hotel,
): string | null {
  if (!serverTakesPaystack()) return NEEDS_TRANSFER
  if (!connection) return NOT_CONNECTED
  if (connection.mode === 'test' && connection.provider !== 'demo' && hotel.liveSince) {
    return 'Paystack is in test mode for this company. Connect a live key before taking payments on a live hotel.'
  }
  return null
}

export async function companyConnection(
  db: Reader,
  organizationId: string,
  entityId: string,
): Promise<ConnectionRow | undefined> {
  const [row] = await db
    .select()
    .from(paymentProviderConnections)
    .where(
      and(
        eq(paymentProviderConnections.organizationId, organizationId),
        eq(paymentProviderConnections.entityId, entityId),
        eq(paymentProviderConnections.status, 'active'),
      ),
    )
  return row
}

export type PaySetup = {
  setting: SitePaymentSetting
  // How the guest pays now: Paystack, a bank transfer (decision 0055), or null at the hotel.
  rail: 'paystack' | 'transfer' | null
  // Paystack's fee in force (Paystack only).
  fee: { rate: FeeRate; feePayer: FeePayer } | null
  // The transfer's hold time and the account chosen (null: the hotel's guest transfer account).
  transfer: { holdMinutes: number; accountId: string | null } | null
}

export const PAY_AT_HOTEL: PaySetup = {
  setting: { payment: 'hotel' },
  rail: null,
  fee: null,
  transfer: null,
}

// What the site asks for today: the setting, through the owning company's Paystack (with the fee in
// force on the business date) when it's usable and this server takes Paystack; otherwise by bank
// transfer when the hotel turned that on and has an account to show; otherwise Pay at the hotel.
export async function sitePaySetup(
  db: Reader,
  loaded: LoadedSite,
  paystackOn: boolean,
): Promise<PaySetup> {
  const setting = paySettingOf(loaded.site)
  if (setting.payment === 'hotel') return PAY_AT_HOTEL
  const connection = paystackOn
    ? await companyConnection(db, loaded.site.organizationId, loaded.hotel.entityId)
    : undefined
  if (connection && !connectionProblem(connection, loaded.hotel)) {
    const rate = await rateInForce(db, connection.id, loaded.hotel.businessDate)
    return {
      setting,
      rail: 'paystack',
      fee: { rate: rateOf(rate), feePayer: connection.feePayer },
      transfer: null,
    }
  }
  if (!loaded.site.transferOn) return PAY_AT_HOTEL
  const account = await transferAccountFor(
    db,
    {
      organizationId: loaded.site.organizationId,
      propertyId: loaded.hotel.id,
      entityId: loaded.hotel.entityId,
    },
    loaded.site.transferAccountId,
  )
  if (!account) return PAY_AT_HOTEL
  return {
    setting,
    rail: 'transfer',
    fee: null,
    transfer: { holdMinutes: loaded.site.transferHoldMinutes, accountId: account.id },
  }
}

// A plan the site can sell with this setup. A non-refundable plan is paid in full now, through
// Paystack only: it isn't sold by transfer or at the hotel (decision 0056).
export const sellable = (setup: PaySetup, nonRefundable: boolean) =>
  !nonRefundable || setup.rail === 'paystack'

// The guest's lines for a stay's total and first night, or null to pay at the hotel.
export function payLines(
  setup: PaySetup,
  stay: { total: string; firstNight: string; nonRefundable: boolean },
): SitePay | null {
  if (!setup.rail) return null
  const now = sitePayNow(setup.setting, stay)
  return now ? sitePayView(stay.total, now, setup.fee, setup.transfer?.holdMinutes ?? null) : null
}

export const holdEnd = (from = new Date(), minutes: number = SITE_PAYMENT_RULES.holdMinutes) =>
  new Date(from.getTime() + minutes * 60 * 1000)

// The first stay of the booking (its Folio A holds the site's payment, as a desk deposit would).
async function firstStay(tx: Tx, reservationId: string) {
  const [row] = await tx
    .select({ id: stays.id, propertyId: stays.propertyId, reservationId: stays.reservationId })
    .from(stays)
    .where(eq(stays.reservationId, reservationId))
    .orderBy(asc(stays.arrival), asc(stays.id))
    .limit(1)
  if (!row) throw new Error('site booking without a stay')
  return row
}

// The checkout request, in the caller's transaction, which holds the reservation (made or locked
// there). The amount is what the booking stored as its deposit; the fee is recomputed here with the
// rate in force on the business date, the connection held FOR SHARE so a disconnect waits.
export async function siteRequestInTx(
  tx: Tx,
  where: { organizationId: string; propertyId: string; entityId: string; liveSince: string | null },
  reservationId: string,
  holdUntil: Date,
): Promise<string> {
  const [reservation] = await tx
    .select({
      number: reservations.number,
      depositDue: reservations.depositDue,
      businessDate: reservations.bookedOnBusinessDate,
    })
    .from(reservations)
    .where(eq(reservations.id, reservationId))
  if (!reservation?.depositDue) throw new Error('site payment without a deposit due')
  const stay = await firstStay(tx, reservationId)
  const folio = await ensureFolio(tx, where, { stay, number: reservation.number }, 'A')
  const [connection] = await tx
    .select()
    .from(paymentProviderConnections)
    .where(
      and(
        eq(paymentProviderConnections.organizationId, where.organizationId),
        eq(paymentProviderConnections.entityId, where.entityId),
        eq(paymentProviderConnections.status, 'active'),
      ),
    )
    .for('share')
  if (!connection || connectionProblem(connection, where)) throw payOff()
  // The hotel's business date now (a Try again after night audit uses the new date's fee rate).
  const [hotel] = await tx
    .select({ businessDate: properties.businessDate })
    .from(properties)
    .where(eq(properties.id, where.propertyId))
  const businessDate = hotel?.businessDate ?? reservation.businessDate
  const rate = await rateInForce(tx, connection.id, businessDate)
  const applied = toAmount(reservation.depositDue)
  const fee = grossUp({ applied, rate: rateOf(rate), feePayer: connection.feePayer })
  const id = newId()
  await tx.insert(paymentRequests).values({
    id,
    organizationId: where.organizationId,
    propertyId: where.propertyId,
    folioId: folio.id,
    reservationId,
    stayId: stay.id,
    shiftId: null,
    memberId: null,
    memberName: SITE_ACTOR,
    deviceId: null,
    connectionId: connection.id,
    kind: 'checkout',
    reference: requestReference(id),
    applied,
    guestFee: fee.guestFee,
    gross: fee.gross,
    feePayer: connection.feePayer,
    feeRateId: rate.id,
    businessDate,
    expiresAt: holdUntil,
    idempotencyKey: newId(),
  })
  await recordSystemAudit(
    tx,
    where.organizationId,
    {
      action: 'payment_request.created',
      entityType: 'payment_request',
      entityId: id,
      propertyId: where.propertyId,
      businessDate,
      after: {
        folioId: folio.id,
        folio: folio.letter,
        reservationNumber: reservation.number,
        kind: 'checkout',
        channel: 'Booking site',
        reference: requestReference(id),
        applied,
        guestFee: fee.guestFee,
        gross: fee.gross,
        feePayer: connection.feePayer,
        feeRateId: rate.id,
        expiresAt: holdUntil.toISOString(),
        liveProperty: where.liveSince !== null,
      },
    },
    SITE_ACTOR,
  )
  return id
}
