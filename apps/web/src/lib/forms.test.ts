import { describe, expect, it, vi } from 'vitest'
import { focusFirstInvalid, PROBLEM_SELECTOR } from './forms'

describe('going to the first problem (fix brief D19, D25, D52)', () => {
  it('scrolls to and focuses the first invalid field or problem message', () => {
    const first = { focus: vi.fn(), scrollIntoView: vi.fn() }
    const root = { querySelector: vi.fn(() => first) }
    expect(focusFirstInvalid(root)).toBe(true)
    expect(root.querySelector).toHaveBeenCalledWith(PROBLEM_SELECTOR)
    expect(first.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' })
    expect(first.focus).toHaveBeenCalledWith({ preventScroll: true })
  })
  it('jumps instead of gliding for people who ask for less motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }))
    const first = { focus: vi.fn(), scrollIntoView: vi.fn() }
    focusFirstInvalid({ querySelector: () => first })
    expect(first.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' })
    vi.unstubAllGlobals()
  })
  it('does nothing when nothing is wrong', () => {
    expect(focusFirstInvalid({ querySelector: () => null })).toBe(false)
    expect(focusFirstInvalid(null)).toBe(false)
  })
})
