// payments.options: what the Take payment dialog offers at a hotel: the person's open shift here (or
// where it is open instead), the hotel's methods that are on, foreign cash currencies with the CBN
// rate for the business date (and a market rate when finance entered one), the transfer accounts
// and the active terminals, those at the shift's drawer first. Cached on the desk PC for offline use.
import {
  bankAccountLabel,
  FX_CURRENCIES,
  PAYSTACK_RULES,
  type PaymentOptions,
  terminalLabel,
} from '@vento/shared'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { cashDrawers } from '../db/schema/cash.ts'
import { bankAccounts, posTerminals } from '../db/schema/finance.ts'
import { fxRateFor, marketRateFor } from '../finance/fx-rates.ts'
import { methodSettings } from '../finance/payment-methods.ts'
import { type Reader, requireMoney } from '../folios/context.ts'
import { TAKE_ONLY } from '../folios/errors.ts'
import { activeConnection, rateInForce, rateOf } from '../paystack/context.ts'
import { readBookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { myOpenShift } from './take.ts'

export async function paymentOptions(
  db: Reader,
  access: Access,
  input: { propertyId: string },
): Promise<PaymentOptions> {
  requireMoney(access, 'payment.take', TAKE_ONLY)
  const hotel = await readBookingHotel(db, access, input.propertyId)
  const [settings, mine, terminals, accounts] = await Promise.all([
    methodSettings(db, hotel.id),
    myOpenShift(db, access),
    db
      .select()
      .from(posTerminals)
      .where(and(eq(posTerminals.propertyId, hotel.id), isNull(posTerminals.archivedAt)))
      .orderBy(asc(posTerminals.name)),
    db
      .select()
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.organizationId, access.organizationId),
          eq(bankAccounts.entityId, hotel.entityId),
          isNull(bankAccounts.archivedAt),
        ),
      ),
  ])
  const paystack = await paystackOption(db, access, hotel)
  const here =
    mine && mine.shift.propertyId === hotel.id && mine.shift.status === 'open' ? mine.shift : null
  const drawer = here
    ? (
        await db
          .select({ name: cashDrawers.name })
          .from(cashDrawers)
          .where(eq(cashDrawers.id, here.drawerId))
      )[0]
    : undefined
  const atDrawer = new Set(here?.terminalIds ?? [])
  const transferAccount = accounts.find(
    (a) => a.id === settings.bank_transfer.guestTransferAccountId,
  )
  const foreignAccounts = accounts.filter((a) => a.currency !== 'NGN')
  const fx = await Promise.all(
    FX_CURRENCIES.filter(
      (c) =>
        settings.cash.foreignCurrencies.includes(c) ||
        foreignAccounts.some((a) => a.currency === c),
    ).map(async (currency) => {
      const cbn = await fxRateFor(db, access.organizationId, currency, hotel.businessDate)
      const market = await marketRateFor(db, access.organizationId, currency, hotel.businessDate)
      return {
        currency,
        cbn: cbn ? { rate: cbn.rate, date: cbn.date, ageDays: cbn.ageDays } : null,
        market,
      }
    }),
  )
  return {
    hotel: { id: hotel.id, name: hotel.name, businessDate: hotel.businessDate },
    shift: here ? { id: here.id, number: here.number, drawerName: drawer?.name ?? '' } : null,
    shiftElsewhere: mine && !here ? { number: mine.shift.number, hotelName: mine.hotelName } : null,
    cash: { on: settings.cash.enabled, foreign: settings.cash.foreignCurrencies },
    transfer: {
      on: settings.bank_transfer.enabled,
      accounts: [
        ...(transferAccount
          ? [{ currency: 'NGN' as const, label: bankAccountLabel(transferAccount) }]
          : []),
        ...foreignAccounts.map((a) => ({
          currency: a.currency as 'USD' | 'GBP' | 'EUR',
          label: bankAccountLabel(a),
        })),
      ],
    },
    pos: {
      on: settings.pos_terminal.enabled,
      terminals: terminals
        .map((t) => ({ id: t.id, label: terminalLabel(t), atMyDrawer: atDrawer.has(t.id) }))
        .sort((a, b) => Number(b.atMyDrawer) - Number(a.atMyDrawer)),
    },
    fx,
    paystack,
  }
}

// The company's Paystack, as the desk offers it (brick 11b). Test mode at a live hotel is shown as
// blocked; Demo Paystack is allowed on the demo's live hotels.
async function paystackOption(
  db: Reader,
  access: Access,
  hotel: { entityId: string; entityName: string; businessDate: string; liveSince: string | null },
): Promise<PaymentOptions['paystack']> {
  const connection = await activeConnection(db, access.organizationId, hotel.entityId)
  if (!connection) return null
  const rate = rateOf(await rateInForce(db, connection.id, hotel.businessDate))
  const blocked =
    connection.mode === 'test' && connection.provider !== 'demo' && hotel.liveSince
      ? `${hotel.entityName}'s Paystack is in test mode. Ask finance to connect the live key.`
      : null
  return {
    mode: connection.mode,
    demo: connection.provider === 'demo',
    businessName: connection.businessName,
    feePayer: connection.feePayer,
    rate,
    minimum: PAYSTACK_RULES.minimum,
    blocked,
  }
}
