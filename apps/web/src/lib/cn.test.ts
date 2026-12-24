import { describe, expect, it } from 'vitest'
import { cn } from './cn'

describe('cn', () => {
  it('keeps a line height next to a font size', () => {
    expect(cn('leading-none text-[22px]')).toBe('leading-none text-[22px]')
  })

  it('still lets a later size replace an earlier one', () => {
    expect(cn('text-sm', 'text-base')).toBe('text-base')
  })
})
