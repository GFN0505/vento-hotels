// FX rates (spec: stage-1-taxes-and-payment-methods.md, "FX rates"): naira per 1 unit of a foreign
// currency for a rate date, group-wide. Folios, charges and tax lines are always in naira (decision
// 2); foreign money only enters as tender. This file has the vocabulary, the display helper and the
// typo guard. It converts nothing that gets stored.
import { z } from 'zod'
import { type Decimal, dec, fxRateSourceSchema, toAmount } from './money.ts'

export const FX_CURRENCIES = ['USD', 'GBP', 'EUR'] as const
export type FxCurrency = (typeof FX_CURRENCIES)[number]
export const fxCurrencySchema = z.enum(FX_CURRENCIES)

export const FX_CURRENCY_LABELS: Record<FxCurrency, string> = {
  USD: 'US dollar',
  GBP: 'British pound',
  EUR: 'Euro',
}
export const FX_SYMBOLS: Record<FxCurrency, string> = { USD: '$', GBP: '£', EUR: '€' }

// Where a rate came from. Only CBN rates are entered in Stage 1; market rates (finance, with a
// reason) arrive with payments in brick 10 (decision 3).
export const fxSourceSchema = fxRateSourceSchema
export const FX_SOURCES = fxSourceSchema.options
export type FxSource = z.infer<typeof fxSourceSchema>
export const FX_SOURCE_LABELS: Record<FxSource, string> = { cbn: 'CBN', market: 'Market' }

// Naira per unit, above 0, up to 4 decimals; commas are tolerated as typed ("1,620.00").
export const fxRateValueSchema = z
  .string()
  .trim()
  .transform((value) => value.replaceAll(',', ''))
  .pipe(
    z
      .string()
      // abort: the next check turns the text into a decimal, which throws on "" or "abc".
      .regex(/^\d{1,9}(\.\d{1,4})?$/, {
        error: 'Enter the naira rate, like 1620 or 1620.50',
        abort: true,
      })
      .refine((value) => dec(value).greaterThan(0), 'Enter a rate above 0'),
  )
  .transform((value) => dec(value).toFixed(4))

// A rate as stored and used: what a hotel's payment would quote.
export type FxQuote = { currency: FxCurrency; rate: string; source: FxSource; date: string }

const dateLabel = (date: string) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`))

// "1,620" or "1,620.5": the rate as people say it, without trailing zeros.
export function formatFxRate(rate: string): string {
  const [whole = '0', fraction = ''] = dec(rate).toString().split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return fraction ? `${grouped}.${fraction}` : grouped
}

// A rate in a sentence: naira, at least 2 decimals and every decimal it was typed with (up to 4),
// so a rate of 1,620.4525 is never shown as an amount of ₦1,620.45. "₦1,620.00", "₦1,620.4525".
export function nairaRate(rate: string): string {
  const value = dec(rate)
  const [whole = '0', fraction = ''] = value.toFixed(Math.max(2, value.decimalPlaces())).split('.')
  return `₦${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction}`
}

// The foreign equivalent of a naira amount, for display only ("≈ $113.43 at ₦1,620/$, CBN,
// 25 Nov 2026"). Rounded half-up to the cent. Never stored on rates or charges.
export function fxEquivalent(
  amountNgn: string,
  fx: FxQuote,
): { amount: string; currency: FxCurrency; text: string } {
  const amount = toAmount(dec(amountNgn).dividedBy(fx.rate))
  const symbol = FX_SYMBOLS[fx.currency]
  const [whole = '0', cents = '00'] = amount.replace('-', '').split('.')
  const shown = `${amount.startsWith('-') ? '−' : ''}${symbol}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${cents}`
  return {
    amount,
    currency: fx.currency,
    text: `≈ ${shown} at ₦${formatFxRate(fx.rate)}/${symbol}, ${FX_SOURCE_LABELS[fx.source]}, ${dateLabel(fx.date)}`,
  }
}

// The typo guard: a new rate more than this many percent away from the previous one asks to check.
// A UX check, not a statutory value.
export const FX_CHECK_PERCENT = '10'

export function fxRateJump(
  previous: string,
  next: string,
): { needsCheck: boolean; ratio: Decimal } {
  const ratio = dec(next).dividedBy(previous)
  const change = ratio.minus(1).abs().times(100)
  return { needsCheck: change.greaterThan(FX_CHECK_PERCENT), ratio }
}

// "₦16,200.00 is 10 times the last USD rate (₦1,620.00 on 24 Nov). Check the figure."
export function fxCheckMessage(
  currency: FxCurrency,
  next: string,
  previous: { rate: string; date: string },
): string {
  const { ratio } = fxRateJump(previous.rate, next)
  const shown = nairaRate
  const day = dateLabel(previous.date).replace(/ \d{4}$/, '')
  const whole = (value: Decimal) => value.toDecimalPlaces(0).toString()
  const how = ratio.greaterThanOrEqualTo(2)
    ? `${whole(ratio)} times`
    : `${whole(ratio.minus(1).abs().times(100))}% ${ratio.greaterThan(1) ? 'above' : 'below'}`
  return `${shown(next)} is ${how} the last ${currency} rate (${shown(previous.rate)} on ${day}). Check the figure.`
}

// D51: a market rate far from the CBN rate is checked before it's saved. The tolerance is the
// group's setting (group_settings.market_rate_tolerance_percent); this is only its default.
export const MARKET_RATE_TOLERANCE_PERCENT_DEFAULT = 20

// A positive finite rate as a Decimal, or null for "", "abc", 0, negatives and NaN.
function positiveRate(value: string): Decimal | null {
  try {
    const rate = dec(value)
    return rate.isFinite() && rate.greaterThan(0) ? rate : null
  } catch {
    return null
  }
}

// How far the market rate sits from the CBN rate, in whole percent, and whether it's outside
// ±tolerance. Null when either rate isn't a positive number, so nothing is compared with (or
// divided by) zero or a typo; the caller treats it as "no CBN rate to compare with".
export function marketRateGap(
  official: string,
  market: string,
  tolerancePercent: number,
): { far: boolean; percent: string; above: boolean } | null {
  const base = positiveRate(official)
  const rate = positiveRate(market)
  if (!base || !rate) return null
  const change = rate.dividedBy(base).minus(1).times(100)
  return {
    far: change.abs().greaterThan(tolerancePercent),
    percent: change.abs().toDecimalPlaces(0).toString(),
    above: change.greaterThan(0),
  }
}

// "₦99,999.00 is 6073% above today's CBN rate (₦1,620.00). Check the figure: more than 20% away."
export function marketRateFarMessage(
  currency: FxCurrency,
  market: string,
  official: { rate: string; date: string },
  tolerancePercent: number,
): string {
  const gap = marketRateGap(official.rate, market, tolerancePercent)
  const day = dateLabel(official.date).replace(/ \d{4}$/, '')
  if (!gap) return `Check the figure: it can't be compared with the CBN ${currency} rate.`
  return `${nairaRate(market)} is ${gap.percent}% ${gap.above ? 'above' : 'below'} the CBN ${currency} rate (${nairaRate(official.rate)} on ${day}). Check the figure: it's more than ${tolerancePercent}% away.`
}
