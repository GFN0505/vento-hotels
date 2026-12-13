import { describe, expect, it } from 'vitest'
import { agentDetailLine, bookingsLabel, roomNightsLabel } from './format'

describe('travel agent words', () => {
  it("writes the reservation's agent line with the reference and the commission", () => {
    expect(
      agentDetailLine({
        reference: 'SKY-55821',
        commissionPercent: '10.00',
      }),
    ).toBe('ref SKY-55821 · commission 10% (not tracked)')
    expect(agentDetailLine({ reference: null, commissionPercent: null })).toBe('')
  })

  it('counts bookings and room nights in words', () => {
    expect(bookingsLabel(1)).toBe('1 booking')
    expect(roomNightsLabel(1250)).toBe('1,250 room nights')
  })
})
