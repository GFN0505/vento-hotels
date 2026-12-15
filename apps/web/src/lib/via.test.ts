import { describe, expect, it } from 'vitest'
import { activeModule, effectiveVia, moduleOf, stepsBack, viaState } from './via'

const PATHS = [
  '/reports',
  '/corporate',
  '/finance',
  '/maintenance',
  '/maintenance/power',
  '/settings',
]

describe('the menu a page sits under', () => {
  it('is the entry the address starts with, at a path boundary', () => {
    expect(moduleOf('/reports/profit_and_loss', PATHS)).toBe('/reports')
    expect(moduleOf('/corporate', PATHS)).toBe('/corporate')
    expect(moduleOf('/reportsx', PATHS)).toBeUndefined()
  })

  it('is the longest entry when one sits inside another', () => {
    expect(moduleOf('/maintenance/power', PATHS)).toBe('/maintenance/power')
    expect(moduleOf('/maintenance/work-orders', PATHS)).toBe('/maintenance')
  })

  it('is Home only for the root', () => {
    expect(moduleOf('/', PATHS)).toBe('/')
    expect(moduleOf('/walk-in', PATHS)).toBeUndefined()
  })
})

describe('the highlighted menu entry', () => {
  it('follows the address when the page was opened from its own menu', () => {
    expect(activeModule('/reports/profit_and_loss', undefined, PATHS)).toBe('/reports')
  })

  it('stays on Finance for a report opened from Finance', () => {
    expect(activeModule('/reports/profit_and_loss', '/finance', PATHS)).toBe('/finance')
    expect(activeModule('/corporate', '/finance', PATHS)).toBe('/finance')
  })

  it('stays on Home for a page opened from Home', () => {
    expect(activeModule('/front-desk', '/', PATHS)).toBe('/')
    expect(activeModule('/settings/members', '/', PATHS)).toBe('/')
  })

  it('ignores a menu the person cannot see', () => {
    expect(activeModule('/reports/trial_balance', '/analytics', PATHS)).toBe('/reports')
  })

  it('ignores the via on a page inside that same menu', () => {
    expect(effectiveVia('/finance/bills', '/finance', PATHS)).toBeUndefined()
    expect(effectiveVia('/', '/', PATHS)).toBeUndefined()
    expect(effectiveVia('/reports/trial_balance', '/finance', PATHS)).toBe('/finance')
  })
})

describe('the via link state', () => {
  it('records the page the link was on', () => {
    expect(viaState('/finance')({ __TSR_index: 4 })).toEqual({ via: '/finance', viaIndex: 4 })
  })

  it('keeps the first page when followed from a page opened through the same menu', () => {
    expect(viaState('/finance')({ __TSR_index: 6, via: '/finance', viaIndex: 4 })).toEqual({
      via: '/finance',
      viaIndex: 4,
    })
  })

  it('steps back only when the menu page is the entry right before', () => {
    expect(stepsBack({ __TSR_index: 5, viaIndex: 4 })).toBe(true)
    expect(stepsBack({ __TSR_index: 6, viaIndex: 4 })).toBe(false)
    expect(stepsBack({ __TSR_index: 1 })).toBe(false)
  })
})
