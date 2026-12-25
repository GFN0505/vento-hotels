// Reserve free or Guarantee my room (decision 0056): what a hotel's settings offer for a stay, the
// cancellation terms each choice is booked on, and until when a free reservation is held. A
// guarantee's late-cancellation charge is the deposit it took, so the two always match.
import {
  type CancellationPolicy,
  checkInOn,
  dec,
  type GuaranteeDates,
  guaranteeNeededFor,
  SITE_RESERVE_RULES,
  type SitePaymentSetting,
  type SiteReserve,
  siteDayWords,
} from '@vento/shared'
import { holdTimeWords } from '../transfer-holds/guest.ts'
import type { LoadedSite } from './access.ts'
import type { PaySetup } from './pay.ts'
import { cancellationWords } from './rooms.ts'

type Site = Pick<
  LoadedSite['site'],
  'freeReserve' | 'releaseAt' | 'guaranteeFreeHours' | 'guaranteeDates'
>
type Hotel = Pick<LoadedSite['hotel'], 'timeZone' | 'checkInTime'>
type Stay = { arrival: string; departure: string }

// Reserved free: nothing is charged whenever it's cancelled (the reservation has no guarantee).
export const FREE_POLICY: CancellationPolicy = {
  kind: 'free_until',
  hours: 0,
  penalty: { kind: 'first_night' },
}

// A deposit of 100% is full payment by another name.
const keepsPercent = (
  setting: SitePaymentSetting,
): setting is Extract<SitePaymentSetting, { depositRule: 'percent' }> =>
  setting.payment === 'deposit' &&
  setting.depositRule === 'percent' &&
  dec(setting.depositPercent).lessThan(100)

// After the free time the deposit is kept: the first night, or the percentage asked. Full payment
// keeps the first night only (a reasonable charge, FCCPA 2018 s.120), and the rest is refunded.
export function guaranteePolicy(site: Site, setting: SitePaymentSetting): CancellationPolicy {
  const penalty = keepsPercent(setting)
    ? { kind: 'percent_of_stay' as const, percent: dec(setting.depositPercent).toString() }
    : { kind: 'first_night' as const }
  return { kind: 'free_until', hours: site.guaranteeFreeHours, penalty }
}

// Held until the cut-off on the arrival day, and at least two hours when booked close to it.
export function freeHoldEnd(
  site: Pick<Site, 'releaseAt'>,
  hotel: Pick<Hotel, 'timeZone'>,
  arrival: string,
  bookedAt: Date,
): Date {
  const cutOff = checkInOn(arrival, {
    checkInTime: site.releaseAt.slice(0, 5),
    timeZone: hotel.timeZone,
  })
  const least = bookedAt.getTime() + SITE_RESERVE_RULES.minHoldMinutes * 60_000
  return new Date(Math.max(cutOff.getTime(), least))
}

// The busy dates that make this stay need the guarantee, when the site can take one.
export const requiredDates = (site: Site, pay: PaySetup, stay: Stay): GuaranteeDates | null =>
  pay.rail ? guaranteeNeededFor(site.guaranteeDates, stay) : null

// With no way to take money, a free reservation is all the site can offer.
export const freeAllowed = (site: Site, pay: PaySetup, stay: Stay) =>
  !pay.rail || (site.freeReserve && !requiredDates(site, pay, stay))

export function reserveView(
  loaded: Pick<LoadedSite, 'site' | 'hotel'>,
  pay: PaySetup,
  stay: Stay,
  now = new Date(),
): SiteReserve {
  const { site, hotel } = loaded
  const required = requiredDates(site, pay, stay)
  const { freeUntil } = cancellationWords(
    guaranteePolicy(site, pay.setting),
    stay.arrival,
    hotel,
    now,
  )
  const until = holdTimeWords(freeHoldEnd(site, hotel, stay.arrival, now), hotel.timeZone, now)
  return {
    free: freeAllowed(site, pay, stay)
      ? {
          heldUntilText: until,
          words: `Nothing to pay now. Your room is held until ${until}. Cancel free any time.`,
        }
      : null,
    guarantee: pay.rail
      ? {
          words: guaranteeWords(site, pay.setting, hotel, stay.arrival, now),
          refundUntilText: freeUntil ? holdTimeWords(freeUntil, hotel.timeZone, now) : null,
          requiredText: required
            ? required.from === required.to
              ? `The night of ${siteDayWords(required.from)} is busy, so the hotel asks for this.`
              : `Stays from ${siteDayWords(required.from)} to ${siteDayWords(required.to)} are busy, so the hotel asks for this.`
            : null,
        }
      : null,
  }
}

const keptWords = (setting: SitePaymentSetting) =>
  keepsPercent(setting)
    ? `${dec(setting.depositPercent).toNumber()}% of the stay`
    : 'the first night'

function guaranteeWords(
  site: Site,
  setting: SitePaymentSetting,
  hotel: Hotel,
  arrival: string,
  now: Date,
): string {
  const { words, freeUntil } = cancellationWords(
    guaranteePolicy(site, setting),
    arrival,
    hotel,
    now,
  )
  const kept = keptWords(setting)
  return freeUntil
    ? `Held all night. ${words.replace('Free cancellation', 'Full refund')}, then ${kept} is kept.`
    : `Held all night. Arrival is close, so if you cancel, ${kept} is kept.`
}
