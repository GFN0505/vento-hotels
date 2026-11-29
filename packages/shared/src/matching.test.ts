import { describe, expect, it } from 'vitest'
import {
  ageWords,
  daysFrom,
  findSplit,
  howWords,
  namesSender,
  nameTokens,
  normaliseReference,
  posAgrees,
  referenceFound,
  withinFeeBand,
  withinWindow,
} from './matching.ts'
import { guessBankMapping, guessTerminalMapping } from './statements.ts'

describe('matching rules', () => {
  it('normalises references to letters and digits, upper case', () => {
    expect(normaliseReference('nip/100004-2511 25 99')).toBe('NIP10000425112599')
    expect(normaliseReference('Lumière')).toBe('LUMIERE')
  })

  it('finds a reference of 10+ characters whole in a narration or reference', () => {
    const ref = '100004251125991235'
    expect(referenceFound(ref, 'NIP FRM KWAME ASANTE 1000-0425-1125-991235')).toBe(true)
    expect(referenceFound(ref, null, `ref ${ref}`)).toBe(true)
    expect(referenceFound(ref, 'NIP FRM KWAME ASANTE 10000425112599')).toBe(false)
    // Too short to trust.
    expect(referenceFound('ABC123456', 'TRF ABC123456')).toBe(false)
    expect(referenceFound('ABC1234567', 'TRF ABC1234567')).toBe(true)
  })

  it('drops titles and company suffixes from names', () => {
    expect(nameTokens('Mrs Claire Dubois')).toEqual(['CLAIRE', 'DUBOIS'])
    expect(nameTokens('Lumière SARL')).toEqual(['LUMIERE'])
    expect(nameTokens('A.B. Trading Ltd')).toEqual(['TRADING'])
  })

  it('needs two of the name in the narration, or one for a one-word name', () => {
    expect(namesSender('Kwame Asante', 'NIP FRM KWAME ASANTE')).toBe(true)
    expect(namesSender('Mr Kwame Asante', 'NIP FRM KWAME')).toBe(false)
    expect(namesSender('Lumiere SARL', 'LUMIERE SARL INV 2611')).toBe(true)
    expect(namesSender('Ngozi Okafor', 'NIP FRM OKAFOR NGOZI C')).toBe(true)
    expect(namesSender(null, 'anything')).toBe(false)
  })

  it('bands POS fees with decimals and rounds once', () => {
    expect(withinFeeBand('183750.00', '183650.00', '0.50')).toBe(true)
    // 0.5% of 183,750 is 918.75, so 182,831.25 is the floor.
    expect(withinFeeBand('183750.00', '182831.25', '0.50')).toBe(true)
    expect(withinFeeBand('183750.00', '182831.24', '0.50')).toBe(false)
    expect(withinFeeBand('183750.00', '183750.01', '0.50')).toBe(false)
    expect(posAgrees('183750.00', { amount: '183750.00', settledAmount: null }, '0.50')).toBe(true)
    expect(posAgrees('183750.00', { amount: '18375.00', settledAmount: null }, '0.50')).toBe(false)
  })

  it('counts window edges inclusively', () => {
    expect(daysFrom('2026-11-24', '2026-11-26')).toBe(2)
    expect(withinWindow('2026-11-24', '2026-11-26', 2)).toBe(true)
    expect(withinWindow('2026-11-23', '2026-11-26', 2)).toBe(false)
    expect(withinWindow('2026-11-28', '2026-11-26', 2)).toBe(true)
  })

  it('finds a split of two or three lines summing exactly', () => {
    const lines = [
      { id: 'a', amount: '200000.00' },
      { id: 'b', amount: '45000.00' },
      { id: 'c', amount: '100000.00' },
    ]
    expect(findSplit(lines, '300000.00')?.map((l) => l.id)).toEqual(['a', 'c'])
    expect(findSplit(lines, '345000.00')?.map((l) => l.id)).toEqual(['a', 'b', 'c'])
    expect(findSplit(lines, '310000.00')).toBeNull()
  })

  it('words ages and how a match was made', () => {
    expect(ageWords(0, 2)).toBe('today')
    expect(ageWords(1, 2)).toBe('1 day')
    expect(ageWords(3, 2)).toBe('3 days · over 2 days')
    expect(howWords('auto', 'rrn')).toBe('Automatic · RRN')
    expect(howWords('accepted', null)).toBe('Accepted')
    expect(howWords('manual', null)).toBe('By hand')
  })
})

describe('column guesses', () => {
  it('guesses a Zenith layout and leaves an ambiguous date format to the person', () => {
    const guess = guessBankMapping(
      ['Trans. Date', 'Value Date', 'Description', 'Debit', 'Credit', 'Balance'],
      ['25/11/2026'],
    )
    expect(guess).toMatchObject({
      date: 'Trans. Date',
      valueDate: 'Value Date',
      narration: 'Description',
      amountIn: 'Credit',
      amountOut: 'Debit',
      balance: 'Balance',
      amountMode: 'split',
    })
    expect(guess.dateFormat).toBeUndefined()
    expect(guessBankMapping(['Date', 'Narration', 'Amount'], ['2026-11-25']).dateFormat).toBe(
      'YYYY-MM-DD',
    )
  })

  it('guesses a terminal report and never a card column', () => {
    const guess = guessTerminalMapping([
      'Transaction Date',
      'Terminal ID',
      'RRN',
      'Masked PAN',
      'Amount',
      'Fee',
      'Settled Amount',
      'Status',
    ])
    expect(guess).toMatchObject({
      dateTime: 'Transaction Date',
      terminalId: 'Terminal ID',
      rrn: 'RRN',
      amount: 'Amount',
      fee: 'Fee',
      settled: 'Settled Amount',
      status: 'Status',
    })
    expect(Object.values(guess)).not.toContain('Masked PAN')
  })
})
