// The modal dialogs open now, innermost last (Take payment inside the check-out sheet). A modal
// <dialog> sits in the browser's top layer and makes the rest of the page inert, so anything that
// must show above it, like the toasts, has to live inside the innermost one.
const open: HTMLDialogElement[] = []
const listeners = new Set<() => void>()

function changed() {
  for (const listener of listeners) listener()
}

export function modalOpened(dialog: HTMLDialogElement) {
  if (open.includes(dialog)) return
  open.push(dialog)
  changed()
}

export function modalClosed(dialog: HTMLDialogElement) {
  const at = open.indexOf(dialog)
  if (at === -1) return
  open.splice(at, 1)
  changed()
}

export function topModal(): HTMLDialogElement | null {
  return open.at(-1) ?? null
}

export function onModalsChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
