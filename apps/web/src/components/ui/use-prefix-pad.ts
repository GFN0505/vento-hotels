// A Field's text prefix ("₦", "+₦", "/book/") sits over the input's left edge, so the input's left
// padding is taken from the prefix's own width (round 2, N9): "/book/" drew over the slug when the
// padding was fixed for one "₦". Measured once the font has laid it out, and again if it changes.
import { useCallback, useState } from 'react'

// The prefix starts 10px in (left-2.5); the value starts 6px after it.
const START_PX = 10
const GAP_PX = 6

export function usePrefixPad() {
  const [pad, setPad] = useState<number | null>(null)
  const measure = useCallback((node: HTMLSpanElement | null) => {
    if (!node) return
    const read = () => setPad(Math.ceil(START_PX + node.getBoundingClientRect().width + GAP_PX))
    read()
    // A web font arriving changes the width; jsdom has no ResizeObserver.
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(read)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return { pad, measure }
}
