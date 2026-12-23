import { describe, expect, it } from 'vitest'
import { dec } from './money.ts'
import { checkTaxes, includesLineWords, mergedCovers, sameTaxes, splitCovers } from './pos-bills.ts'
import { lastActivity, type PosCheck, roomOrderWaiting, tableState } from './pos-orders.ts'
import { inSentence } from './reports.ts'
import type { TaxRuleInForce } from './taxes.ts'

// Illustrative rules as the tablet gets them with its menu (rates are data, never constants):
// service charge 10%, VAT 7.5% and Lagos consumption tax 5%, each on the net.
const rule = (
  kind: TaxRuleInForce['kind'],
  name: string,
  ratePercent: string,
  categories: TaxRuleInForce['categories'],
): TaxRuleInForce => ({
  taxId: `0192f0a0-0000-7000-8000-00000000000${kind === 'service_charge' ? 1 : kind === 'vat' ? 2 : 3}`,
  rateId: `0192f0a0-0000-7000-8000-00000000001${kind === 'service_charge' ? 1 : kind === 'vat' ? 2 : 3}`,
  kind,
  name,
  ratePercent,
  categories,
  base: 'net',
})
const RULES = [
  rule('service_charge', 'Service charge', '10', ['food', 'beverage']),
  rule('vat', 'VAT', '7.5', ['food', 'beverage']),
  rule('state_tax', 'Lagos consumption tax', '5', ['food', 'beverage']),
]

describe("the bill's includes lines (D10)", () => {
  it('backs service charge, VAT and consumption tax out of the all-in total, on the net', () => {
    // ₦16,000 all-in, by category as on the room folio: food ₦10,000 → net 8,163.27 and beverage
    // ₦6,000 → net 4,897.96; each line on its net, rounded once, half-up, then added up by tax.
    const taxes = checkTaxes(
      [
        { total: '10000.00', category: 'food' },
        { total: '6000.00', category: 'beverage' },
      ],
      RULES,
    )
    expect(taxes.lines.map((line) => [includesLineWords(line), line.amount])).toEqual([
      ['Service charge 10%', '1306.13'],
      ['VAT 7.5%', '979.60'],
      ['Lagos consumption tax 5%', '653.06'],
    ])
    const sum = taxes.lines
      .reduce((total, line) => total.plus(line.amount), dec(taxes.net))
      .plus(taxes.rounding)
    expect(sum.toFixed(2)).toBe('16000.00')
  })

  it('gives exempt items no lines and keeps them in the net', () => {
    const taxes = checkTaxes(
      [
        { total: '1225.00', category: 'food' },
        { total: '500.00', category: 'exempt' },
      ],
      RULES,
    )
    expect(taxes.net).toBe('1500.00')
    expect(taxes.lines.map((line) => line.amount)).toEqual(['100.00', '75.00', '50.00'])
  })

  it('tells a bill printed with other rates from the one the server froze', () => {
    const lines = [{ total: '12250.00', category: 'food' as const }]
    const printed = checkTaxes(lines, RULES)
    const server = checkTaxes(lines, [
      rule('service_charge', 'Service charge', '12.5', ['food', 'beverage']),
      ...RULES.slice(1),
    ])
    expect(sameTaxes(printed, checkTaxes(lines, RULES))).toBe(true)
    expect(sameTaxes(printed, server)).toBe(false)
    expect(sameTaxes(null, null)).toBe(true)
    expect(sameTaxes(null, printed)).toBe(false)
  })

  it('shows a stored line without its rate as just its name (bills from before the rates)', () => {
    expect(includesLineWords({ name: 'VAT' })).toBe('VAT')
    expect(includesLineWords({ name: 'VAT', ratePercent: '7.50' })).toBe('VAT 7.5%')
  })
})

describe('covers on split and merge (D56)', () => {
  const lines = (seats: (number | null)[]) =>
    seats.map((seat, index) => ({ id: `line-${index}`, seat }))

  it('moves one cover with each seat split off, and a merge puts them back', () => {
    const check = { covers: 3, lines: lines([1, 2, 3]) }
    const split = splitCovers(check, [{ lineIds: ['line-1'] }, { lineIds: ['line-2'] }])
    expect(split).toEqual({ stays: 1, parts: [1, 1] })
    expect(mergedCovers(mergedCovers(split.stays, 1), 1)).toBe(3)
  })

  it('keeps a seat whose items are only partly moved on the original', () => {
    const check = { covers: 2, lines: lines([1, 2, 2]) }
    expect(splitCovers(check, [{ lineIds: ['line-1'] }])).toEqual({ stays: 2, parts: [0] })
  })

  it('gives shared items no covers, so a one-cover check never becomes two', () => {
    const check = { covers: 1, lines: lines([1, null]) }
    expect(splitCovers(check, [{ lineIds: ['line-1'] }])).toEqual({ stays: 1, parts: [0] })
  })

  it('never hands out more covers than the check has', () => {
    // Covers lowered to 2 after items went on seats 1–3.
    const check = { covers: 2, lines: lines([1, 2, 3]) }
    const split = splitCovers(check, [{ lineIds: ['line-1'] }, { lineIds: ['line-2'] }])
    expect(split.stays + split.parts.reduce((sum, n) => sum + n, 0)).toBe(2)
    expect(split.stays).toBe(1)
  })

  it('leaves the original at least one cover when every seat moves off it', () => {
    const check = { covers: 3, lines: lines([1, 2, 3, null]) }
    // Seats 1–3 to one new check, the shared item stays: 1 + 2, still 3 in all.
    expect(splitCovers(check, [{ lineIds: ['line-0', 'line-1', 'line-2'] }])).toEqual({
      stays: 1,
      parts: [2],
    })
  })

  it('caps a merge at the most covers a check can hold', () => {
    expect(mergedCovers(15, 10)).toBe(20)
  })
})

describe('the table map (D9)', () => {
  const now = Date.parse('2026-12-23T21:00:00.000Z')
  const check = (openedAt: string, sentAt: string | null) =>
    ({
      openedAt,
      lines: [{ status: sentAt ? 'sent' : 'new', sentAt }],
    }) as unknown as PosCheck

  it('is amber after 25 minutes with nothing sent since seating or the last Send', () => {
    // Seated at 19:00 with nothing sent: waiting.
    expect(tableState([check('2026-12-23T19:00:00.000Z', null)], now)).toBe('waiting')
    // Seated at 19:00, food sent at 20:50: not waiting; sent at 20:30: waiting again.
    expect(tableState([check('2026-12-23T19:00:00.000Z', '2026-12-23T20:50:00.000Z')], now)).toBe(
      'seated',
    )
    expect(tableState([check('2026-12-23T19:00:00.000Z', '2026-12-23T20:30:00.000Z')], now)).toBe(
      'waiting',
    )
    // Just seated.
    expect(tableState([check('2026-12-23T20:45:00.000Z', null)], now)).toBe('seated')
    expect(tableState([], now)).toBe('free')
    expect(lastActivity(check('2026-12-23T19:00:00.000Z', '2026-12-23T20:30:00.000Z'))).toBe(
      '2026-12-23T20:30:00.000Z',
    )
  })

  it('makes a room-service order amber once it has been open over 25 minutes, sent or not', () => {
    expect(
      roomOrderWaiting(check('2026-12-23T20:30:00.000Z', '2026-12-23T20:58:00.000Z'), now),
    ).toBe(true)
    expect(roomOrderWaiting(check('2026-12-23T20:40:00.000Z', null), now)).toBe(false)
  })
})

describe('labels mid-sentence (D58)', () => {
  it('keeps abbreviations as they are', () => {
    expect(inSentence('P&L')).toBe('P&L')
    expect(inSentence('Trial balance')).toBe('trial balance')
  })
})
