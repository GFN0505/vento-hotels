// "Saved on this device · sends when you're back online" (fix brief D13, D28): one toast for any
// change kept on the device, which times out like the rest and is cleared as soon as the outbox has
// sent everything of this person's, so it never sits there after the sync. Sonner is imported when
// needed: the outbox runs on the first page, the toast stack loads after it.
const ID = 'saved-offline'
let shown = false

export function toastSavedOffline(message: string): void {
  shown = true
  void import('sonner').then(({ toast }) => toast(message, { id: ID }))
}

// Told by the outbox when nothing of this person's is waiting any more.
export function clearSavedToast(): void {
  if (!shown) return
  shown = false
  void import('sonner').then(({ toast }) => toast.dismiss(ID))
}
