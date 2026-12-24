// Offline on Matching (spec: "Offline behaviour"): the queue as last loaded, under one banner.
// Nothing is queued: importing and matching need a connection.
import { useOfflineNote } from '@/components/shell/offline-banner'

export const NEEDS_CONNECTION = 'Matching needs a connection.'

// Its words go in the app's one offline banner (D28), which has the only clock.
export function useMatchingOffline(savedAt?: number) {
  useOfflineNote('Importing and matching need a connection.', { savedAt })
}
