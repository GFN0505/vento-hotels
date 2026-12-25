// When a page's single-key shortcut (N, E, M, T…) must not run: while typing in a field, with a
// modifier held, or while any dialog or drawer is open, wherever the focus is (bug report P1-3: a
// dialog that moved focus to the page let E open Modify reservation on top of Take deposit). The
// sheets and dialogs are native <dialog> elements, so an open one is `dialog[open]`.
const FIELDS = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

type Root = Pick<Document, 'querySelector'>

export function shortcutBlocked(event: KeyboardEvent, root: Root = document): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey) return true
  const target = event.target as { closest?: (selector: string) => unknown } | null
  if (typeof target?.closest === 'function' && target.closest(FIELDS)) return true
  return root.querySelector('dialog[open], [role="dialog"], [role="alertdialog"]') !== null
}
