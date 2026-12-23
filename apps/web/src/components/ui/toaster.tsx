// The app's one toast stack (fix brief D13). Top right, under the top bar: forms, sheets and the POS
// keep their primary actions at the bottom, and a toast stacked over Save or Cancel took the click
// and, hovered, never timed out. Every toast closes on its own after TOAST_MS, except one that sets
// its own duration (Undo, a new version waiting to be loaded). Loaded after the first page.
import { Toaster } from 'sonner'

export const TOAST_MS = 5_000

export function AppToaster() {
  return (
    <Toaster
      position="top-right"
      closeButton
      duration={TOAST_MS}
      // Clear of the top bar (60px on a desktop, 56px on a phone).
      offset={{ top: 72, right: 24 }}
      mobileOffset={{ top: 64, left: 12, right: 12 }}
    />
  )
}
