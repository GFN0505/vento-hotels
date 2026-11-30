// Who reads what, written out from @vento/shared's CORPORATE_READERS and CITY_LEDGER_READERS so the
// menu and pages can decide before the API answers; the API still checks every call.
import type { Permission } from '@vento/shared'

export const CORPORATE_READ: readonly Permission[] = [
  'reservation.manage',
  'night_audit.run',
  'leakage.view',
  'corporate.manage',
  'city_ledger.settle',
]

// Typing a letter in a field never runs a page's shortcut.
export const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
