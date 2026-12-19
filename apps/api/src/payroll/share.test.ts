// Stage 5 brick 15: sharing a hotel's pool by points × days, the retained % first, the shares adding
// up to the kobo, and nothing shared when nobody eligible worked or corrections leave nothing.
import { dec } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { sharePools } from './share.ts'

const VI = 'vi'
const pool = (collected: string, retainedPercent = '0.00') => ({
  propertyId: VI,
  collected,
  retainedPercent,
})
const sharer = (employeeId: string, points: string, days: number, propertyId = VI) => ({
  employeeId,
  propertyId,
  points,
  days,
})

describe('sharePools', () => {
  it('shares hop 11’s ₦47,393.88 by points × days, to the kobo', () => {
    const { pools, shares } = sharePools(
      [pool('47393.88')],
      [sharer('a', '1.0', 30), sharer('b', '2.0', 30), sharer('c', '1.0', 10)],
    )
    expect(shares.get('a')).toBe('14218.16')
    expect(shares.get('b')).toBe('28436.33')
    expect(shares.get('c')).toBe('4739.39')
    expect(pools[0]).toMatchObject({
      retained: '0.00',
      shared: '47393.88',
      units: '100.0',
      sharers: 3,
    })
    const total = [...shares.values()].reduce((t, v) => t.plus(v), dec('0'))
    expect(total.toFixed(2)).toBe('47393.88')
  })

  it('gives the kobo rounding leaves over to the first sharer', () => {
    const { shares } = sharePools(
      [pool('100.00')],
      [sharer('a', '1.0', 1), sharer('b', '1.0', 1), sharer('c', '1.0', 1)],
    )
    expect([shares.get('a'), shares.get('b'), shares.get('c')]).toEqual(['33.34', '33.33', '33.33'])
  })

  it('keeps the retained % back before sharing, rounded once half-up', () => {
    const { pools, shares } = sharePools([pool('47393.88', '5.00')], [sharer('a', '1.0', 20)])
    expect(pools[0]).toMatchObject({ retained: '2369.69', shared: '45024.19' })
    expect(shares.get('a')).toBe('45024.19')
  })

  it('shares nothing when nobody eligible worked, or corrections leave nothing', () => {
    const idle = sharePools([pool('5000.00')], [sharer('a', '1.0', 0)])
    expect(idle.pools[0]).toMatchObject({ shared: '0.00', sharers: 0 })
    expect(idle.shares.get('a')).toBe('0.00')
    const negative = sharePools([pool('-250.00', '10.00')], [sharer('a', '1.0', 5)])
    expect(negative.pools[0]).toMatchObject({
      collected: '-250.00',
      retained: '0.00',
      shared: '0.00',
    })
  })

  it('shares each hotel’s pool only among its own staff', () => {
    const { shares } = sharePools(
      [pool('900.00'), { propertyId: 'ik', collected: '300.00', retainedPercent: '0.00' }],
      [sharer('a', '1.0', 10), sharer('b', '1.0', 10, 'ik')],
    )
    expect(shares.get('a')).toBe('900.00')
    expect(shares.get('b')).toBe('300.00')
  })
})
