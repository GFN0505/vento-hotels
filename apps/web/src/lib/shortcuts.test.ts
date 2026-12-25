import { describe, expect, it } from 'vitest'
import { shortcutBlocked } from './shortcuts'

// Enough of a DOM for the check: an element's closest() and the document's open dialogs.
const element = (matches: string[] = []) => ({
  closest: (selector: string) => (matches.some((m) => selector.includes(m)) ? {} : null),
})
const page = (dialogOpen: boolean) => ({
  querySelector: (selector: string) =>
    dialogOpen && selector.includes('dialog[open]') ? {} : null,
})
const key = (target: unknown, patch: Partial<KeyboardEvent> = {}) =>
  ({ key: 'e', target, metaKey: false, ctrlKey: false, altKey: false, ...patch }) as KeyboardEvent

describe('page shortcuts', () => {
  // Bug report P1-3: in Take deposit, switching to the reference form left focus on the page, so
  // typing TESTREF0001 pressed E and opened Modify reservation on top of the dialog.
  it('do nothing while any dialog or drawer is open, even with focus on the page', () => {
    expect(shortcutBlocked(key(element()), page(true))).toBe(true)
    expect(shortcutBlocked(key(null), page(true))).toBe(true)
  })

  it('do nothing while typing in a field or with a modifier key', () => {
    expect(shortcutBlocked(key(element(['input'])), page(false))).toBe(true)
    expect(shortcutBlocked(key(element(['contenteditable'])), page(false))).toBe(true)
    expect(shortcutBlocked(key(element(), { metaKey: true }), page(false))).toBe(true)
  })

  it('run on the page with nothing open', () => {
    expect(shortcutBlocked(key(element()), page(false))).toBe(false)
  })
})
