// Where the offline banner ends on screen, so toasts sit below it (round 2, N8: "Saved on this
// device" covered the end of the banner's text). The banner registers its element; the toast stack
// follows its bottom edge as it wraps, resizes or scrolls away.
let banner: HTMLElement | null = null
const listeners = new Set<() => void>()

export function setOfflineBanner(element: HTMLElement | null): void {
  banner = element
  for (const listener of listeners) listener()
}

// Calls back with the banner's bottom edge in the viewport (0 when there's none or it has scrolled
// away), now and on every change.
export function watchBannerEdge(report: (bottom: number) => void): () => void {
  let resized: ResizeObserver | null = null
  const measure = () => report(banner ? Math.max(0, banner.getBoundingClientRect().bottom) : 0)
  const attach = () => {
    resized?.disconnect()
    resized = null
    if (banner) {
      resized = new ResizeObserver(measure)
      resized.observe(banner)
    }
    measure()
  }
  listeners.add(attach)
  window.addEventListener('scroll', measure, { passive: true, capture: true })
  attach()
  return () => {
    listeners.delete(attach)
    window.removeEventListener('scroll', measure, { capture: true })
    resized?.disconnect()
  }
}
