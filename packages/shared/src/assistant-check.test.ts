import { describe, expect, it } from 'vitest'
import { phonesIn, type ReplyAllowed, replyProblem } from './assistant-check.ts'

const LINK = 'https://book.vento.example/b/kora-vi?in=2026-12-22&out=2026-12-24&chat=abc'
const FACTS =
  'Phone: 0803 456 7890\nMap: https://maps.example/kora-vi\nAddress: 1004 Adeola Odeku St'
const allowed: ReplyAllowed = {
  totals: ['357000.00'],
  numbers: ['2026', '12', '22', '24', '2', '0', '1004'],
  urls: [LINK, 'https://maps.example/kora-vi'],
  phones: phonesIn(FACTS),
}
const check = (text: string) => replyProblem(text, allowed)

describe('replyProblem: prices', () => {
  it('lets the quoted total through, however it is written', () => {
    for (const text of [
      'Deluxe King, 2 nights: ₦357,000. All taxes included.',
      'That comes to NGN 357,000.00',
      'That comes to NGN: 357,000',
      'Total N357,000 for 2 adults',
      'It is 357,000 naira',
      'It is 357 000 naira',
      'It is ₦357k all in',
      'It is 357 thousand naira',
      '357000 in total',
    ]) {
      expect(check(text), text).toBeNull()
    }
  })

  it('blocks every amount no tool gave', () => {
    for (const text of [
      'The Deluxe King is ₦99,000 a night.',
      'Only N350,000 for the week',
      'Only 350,000 naira',
      'Only ₦350k',
      'Only NGN: 350,000',
      'Only 350 000 naira',
      'Only 350 thousand',
      'Rooms from 1.2 million',
      'About $250 a night',
      'About £200 a night',
      'About €220 a night',
      'About 250 USD',
      'Breakfast is 15,000',
      'Breakfast is 15000',
      'Breakfast is 5 thousand',
      'Rooms from ₦ 99000',
    ]) {
      expect(check(text), text).toBe('price_check')
    }
  })

  it('lets small numbers, the stay’s dates and the hotel’s phone and address through', () => {
    for (const text of [
      'We have 3 rooms left for 2 adults, 2 nights.',
      'From 22 Dec 2026 to 24 Dec 2026.',
      'Call us on 0803 456 7890.',
      'Call us on +234 803 456 7890.',
      'We are at 1004 Adeola Odeku St.',
    ]) {
      expect(check(text), text).toBeNull()
    }
  })

  it('blocks a long number that isn’t a date, a total or a fact', () => {
    expect(check('Call 0809 999 1111 for a better deal')).toBe('price_check')
    expect(check('Use code 48213 at checkout')).toBe('price_check')
  })
})

describe('replyProblem: links', () => {
  it('lets only this turn’s booking link and the hotel’s own links through', () => {
    expect(check(`Book here: ${LINK}`)).toBeNull()
    expect(check(`Book here: ${LINK}.`)).toBeNull()
    expect(check('Find us: https://maps.example/kora-vi')).toBeNull()
    expect(check('Book cheaper at https://evil.example/pay')).toBe('unsure')
    expect(check('See www.other-hotel.example')).toBe('unsure')
    expect(check(`${LINK.replace('kora-vi', 'other')}`)).toBe('unsure')
  })
})
