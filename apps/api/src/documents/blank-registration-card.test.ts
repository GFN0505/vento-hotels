// The blank registration card from fixture data (printing skill: snapshot the text, check the
// pages): one A4 page per copy, the hotel's header, the walk-in screen's order, the terms and the
// NDPA notice, and a logo when the hotel has a PNG or JPEG one.
import type { BlankRegistrationCardData } from '@vento/shared'
import { registrationCardTerms } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { pngFromPixels } from '../storage/png.ts'
import {
  blankRegistrationCardText,
  renderBlankRegistrationCards,
} from './blank-registration-card.ts'
import { pagesIn } from './pdf-testing.ts'

const blank = (extra: Partial<BlankRegistrationCardData> = {}): BlankRegistrationCardData => ({
  hotel: {
    name: 'Kora Victoria Island',
    company: 'Kora Hospitality Ltd · RC 1184402 · TIN 21847390-0001',
    address: 'Plot 1412 Ahmadu Bello Way, Victoria Island, Eti-Osa, Lagos',
    phone: null,
  },
  copies: 1,
  terms: registrationCardTerms('12:00'),
  printedLine: 'Printed 25 Dec 2026 10:12 by Chiamaka Eze · FD-VI-01',
  ...extra,
})

describe('blank registration card', () => {
  it('prints the fields in the walk-in order, the terms and the NDPA notice', () => {
    const text = blankRegistrationCardText(blank())
    const at = (label: string) => text.indexOf(label)
    // Phone first, then the name, nationality, ID, address: as the desk types them.
    for (const [before, after] of [
      ['Phone', 'First name'],
      ['First name', 'Nationality'],
      ['Nationality', 'ID number'],
      ['ID number', 'Home address'],
      ['Home address', 'Date of birth (DD/MM/YYYY)'],
      ['1 · Guest', '2 · Stay · for the desk'],
      ['2 · Stay · for the desk', '3 · Foreign national · guests who are not Nigerian'],
    ] as const) {
      expect(at(before)).toBeGreaterThanOrEqual(0)
      expect(at(before)).toBeLessThan(at(after))
    }
    expect(text).toContain('Kora Hospitality Ltd · RC 1184402 · TIN 21847390-0001')
    expect(text).toContain('Guest signature · date')
    expect(text.join('\n')).toContain('Nigeria Data Protection Act 2023')
    expect(text).toContain(
      'Check-out is 12:00. Late check-out is subject to availability and may be charged.',
    )
  })

  it('renders one A4 page per copy, with and without a logo', async () => {
    const one = await renderBlankRegistrationCards(blank())
    expect(one.subarray(0, 5).toString()).toBe('%PDF-')
    expect(pagesIn(one)).toBe(1)
    const logo = {
      data: Buffer.from(pngFromPixels(60, 30, () => [20, 20, 20])),
      format: 'png' as const,
    }
    const many = await renderBlankRegistrationCards(blank({ copies: 4 }), logo)
    expect(pagesIn(many)).toBe(4)
    expect(many.length).toBeGreaterThan(one.length)
  })
})
