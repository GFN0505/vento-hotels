// The Field's logic that needs no DOM (field.tsx), kept apart so it's tested on its own.
import type { Ref, RefCallback } from 'react'

// One callback ref that sets every ref given (the Field's own and the caller's).
export function mergeRefs<T>(...refs: (Ref<T> | undefined)[]): RefCallback<T> {
  return (node) => {
    for (const ref of refs) {
      if (typeof ref === 'function') ref(node)
      else if (ref) ref.current = node
    }
  }
}

// After an edit hides a submit error, it shows again when the form checks it again: a render
// while a submit is still in its own tick (`armed`: the form's handler set its state) that still
// carries an error. The submit itself never re-renders the Field (`armed` is a ref), so an old
// error can't flash back before the form has said it still applies.
export function reshowsError(p: { hidden: boolean; armed: boolean; error: boolean }): boolean {
  return p.hidden && p.armed && p.error
}
