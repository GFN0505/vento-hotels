// Owner, 26 Dec 2026: Liora Terrace's booking site, taxes not set up yet, answered every calendar
// request with "Something went wrong on our side".
import { SITE_OFF } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { taxesNotSetUp } from '../finance/errors.ts'
import { answer } from './http.ts'

describe('the booking site’s answer', () => {
  it('tells guests a hotel without taxes isn’t taking bookings, not that something went wrong', async () => {
    const response = await answer(async () => {
      throw taxesNotSetUp('Liora Terrace')
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ message: SITE_OFF, code: 'SITE_NOT_READY' })
  })
})
