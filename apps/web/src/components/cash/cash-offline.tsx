// Offline on Cash (spec: "Offline behaviour"): the shift and the list as last loaded, under one
// banner. Opening, counting and closing need a connection; typed counts stay on the screen.
import { useOfflineNote } from '@/components/shell/offline-banner'

// Its words go in the app's one offline banner (D28), which has the only clock.
export function useCashOffline(savedAt?: number) {
  useOfflineNote('Opening, counting and closing a shift need a connection.', { savedAt })
}
