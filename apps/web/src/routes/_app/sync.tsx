// The sync queue (spec: stage-2-sync-queue.md): reached from the top bar's connection chip and the
// offline banner, no sidebar item. It reads this device's outbox, so every module and role has it.
import { createFileRoute } from '@tanstack/react-router'
import { SyncQueuePage } from '@/components/sync/sync-queue-page'

export const Route = createFileRoute('/_app/sync')({
  staticData: { title: 'Sync queue', groupWide: true },
  component: SyncQueuePage,
})
