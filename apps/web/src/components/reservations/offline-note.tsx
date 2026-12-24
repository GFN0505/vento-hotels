// Reservations offline (spec: "Offline behaviour"): the last loaded rows stay on screen, read-only,
// and the note says since when; new bookings need a connection, since availability is only true on
// the server. Nothing is queued.
import { useOfflineNote } from '@/components/shell/offline-banner'

// The words go in the app's one offline banner (D28), which has the only clock.
export function ReservationsOffline({ searching }: { savedAt: number; searching?: boolean }) {
  useOfflineNote(
    searching
      ? 'Search needs a connection.'
      : 'New bookings need a connection to check live availability.',
  )
  return null
}
