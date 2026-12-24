// The app's one toast stack (fix brief D13). Top right, under the top bar: forms, sheets and the POS
// keep their primary actions at the bottom, and a toast stacked over Save or Cancel took the click
// and, hovered, never timed out. Every toast closes on its own after TOAST_MS, except one that sets
// its own duration (Undo, a new version waiting to be loaded). Loaded after the first page.
//
// A sheet or dialog is a modal <dialog> in the browser's top layer, with the page behind it inert:
// a toast left in the page showed under the backdrop and couldn't be closed. So the stack lives in
// the innermost open dialog, moved there as dialogs open and close (the same element, so toasts on
// screen stay), and sits below that dialog's Close button.
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Toaster } from 'sonner'
import { watchBannerEdge } from '../shell/banner-edge'
import { onModalsChange, topModal } from './modal-stack'

export const TOAST_MS = 5_000

// Clear of the top bar: 60px on a desktop, 56px on a phone.
const TOP = 72
const PHONE_TOP = 64
const GAP = 8

// Where the stack's top edge goes: under the top bar, and under the open dialog's Close button.
export function toastTop(base: number, closeBottom: number | null): number {
  return closeBottom === null ? base : Math.max(base, Math.ceil(closeBottom) + GAP)
}

// Measured from the dialog's laid-out top, not where it is drawn: a sheet opens sliding in from the
// side or from below, and is mid-slide when this runs.
function closeBottom(): number | null {
  const dialog = topModal()
  const close = dialog?.querySelector(':scope > header button[aria-label="Close"]')
  if (!dialog || !close) return null
  return (
    dialog.offsetTop + close.getBoundingClientRect().bottom - dialog.getBoundingClientRect().top
  )
}

let host: HTMLDivElement | null = null

function hostElement(): HTMLDivElement {
  if (!host) {
    host = document.createElement('div')
    host.dataset.toasts = ''
  }
  return host
}

// Moved straight away, not on the next render: when a dialog leaves the page the stack leaves with
// it, and a toast raised as it closed ("Saved") must land back on the page.
function place(): void {
  const element = hostElement()
  const into = topModal() ?? document.body
  if (element.parentElement !== into) into.append(element)
}

export function AppToaster() {
  const [closeAt, setCloseAt] = useState<number | null>(null)
  // Below the offline banner while it shows (round 2, N8).
  const [bannerAt, setBannerAt] = useState(0)
  useEffect(() => watchBannerEdge((bottom) => setBannerAt(Math.ceil(bottom))), [])
  const under = (base: number) => (bannerAt > 0 ? Math.max(base, bannerAt + GAP) : base)

  useEffect(() => {
    // A centred dialog moves when its content grows or shrinks (a payment confirms), and its Close
    // button with it, so the stack follows the dialog's size too.
    const resized = new ResizeObserver(() => setCloseAt(closeBottom()))
    const update = () => {
      place()
      setCloseAt(closeBottom())
      resized.disconnect()
      const dialog = topModal()
      if (dialog) resized.observe(dialog)
    }
    update()
    const stop = onModalsChange(update)
    return () => {
      stop()
      resized.disconnect()
      host?.remove()
    }
  }, [])

  return createPortal(
    <Toaster
      position="top-right"
      closeButton
      duration={TOAST_MS}
      offset={{ top: toastTop(under(TOP), closeAt), right: 24 }}
      mobileOffset={{ top: toastTop(under(PHONE_TOP), closeAt), left: 12, right: 12 }}
    />,
    hostElement(),
  )
}
