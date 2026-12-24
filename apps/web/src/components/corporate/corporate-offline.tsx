// Offline on Corporate accounts (spec: "Offline behaviour"): the list and pages as last loaded,
// under one banner. Nothing is queued: every change, receipt and statement needs a connection.
import { useOfflineNote } from '@/components/shell/offline-banner'

export const clock = (at: number) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
    at,
  )

// Its words go in the app's one offline banner (D28), which has the only clock.
export function CorporateOffline(_: { savedAt: number }) {
  useOfflineNote('Changes, receipts and statements need a connection.')
  return null
}
