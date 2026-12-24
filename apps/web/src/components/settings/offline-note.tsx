// Settings need a connection (spec: hotels and companies, "Offline behaviour"): the page shows what
// was saved on this device, read-only, and says why. Nothing is queued.
import { useOfflineNote } from '@/components/shell/offline-banner'

export const NEEDS_CONNECTION = 'Needs a connection'

// `note` replaces the usual line, e.g. the taxes pages' "Bills keep using the rules saved on each
// device." The words go in the app's one offline banner (D28), which has the only clock.
export function SettingsOffline({ note }: { note?: string } = {}) {
  useOfflineNote(
    note ??
      'Settings are read-only while offline. Changes need a connection so every device gets them.',
  )
  return null
}
