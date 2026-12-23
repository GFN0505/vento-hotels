// The Field's two review fixes (stage-6 test fixes brick 2): a caller's ref is merged with the
// Field's own, and a submit error hidden by an edit shows again only when the form checked it again.
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { mergeRefs, reshowsError } from './field-logic'

describe('mergeRefs', () => {
  it('sets an object ref and calls a callback ref with the same node', () => {
    const own = createRef<HTMLInputElement>()
    const callers = vi.fn()
    const node = {} as HTMLInputElement
    mergeRefs(own, callers, undefined)(node)
    expect(own.current).toBe(node)
    expect(callers).toHaveBeenCalledWith(node)
    mergeRefs(own, callers)(null)
    expect(own.current).toBeNull()
    expect(callers).toHaveBeenLastCalledWith(null)
  })
})

describe('reshowsError', () => {
  it('shows the edited-away error again when the form re-renders it during the submit', () => {
    expect(reshowsError({ hidden: true, armed: true, error: true })).toBe(true)
  })

  it('never brings a stale error back outside a submit, or once the form cleared it', () => {
    // A render after the submit's tick (an await, a keystroke) with the old error still passed.
    expect(reshowsError({ hidden: true, armed: false, error: true })).toBe(false)
    // The form found the field fine this time.
    expect(reshowsError({ hidden: true, armed: true, error: false })).toBe(false)
    // Nothing hidden: nothing to bring back.
    expect(reshowsError({ hidden: false, armed: true, error: true })).toBe(false)
  })
})
