// The sync queue (spec: stage-2-sync-queue.md, design #36): what this device still holds for the
// signed-in person, what Vento didn't apply and why, in its words, with Retry, Open check-in, OK or
// Discard. It reads the device's outbox, never the server, so it works the same offline.
import { CheckCircle2, CloudUpload, Inbox, RefreshCw, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { StatTile } from '@/components/ui/stat-tile'
import { useMe } from '@/lib/me'
import { offlineSince, useOnline } from '@/offline/connection'
import {
  dismiss,
  flush,
  type Queued,
  retry,
  useLastSynced,
  useOutbox,
  useOutboxReady,
  useSending,
} from '@/offline/outbox'
import { syncQueueView } from '@/offline/sync-queue-model'
import { DiscardDialog } from './discard-dialog'
import { NeedsYouCard } from './needs-you-card'
import { clock, plural } from './sync-format'
import { WaitingList } from './waiting-list'

export function SyncQueuePage() {
  useScopedTitle('Sync queue', { groupWide: true })
  const me = useMe()
  const online = useOnline()
  const ready = useOutboxReady()
  const sending = useSending()
  const lastSynced = useLastSynced()
  const view = syncQueueView(useOutbox(), me.data?.member.id)
  const [discarding, setDiscarding] = useState<Queued>()
  const device = me.data?.device?.name
  const loading = !ready || !me.data
  const empty = !view.attention.length && !view.waiting.length
  const since = offlineSince()

  const header = (
    <PageHeader
      scope="none"
      title="Sync queue"
      description={
        <span className="num">
          {device ? `This device · ${device}` : 'This device'}
          {lastSynced ? ` · last synced ${clock(lastSynced)}` : ''}
        </span>
      }
      actions={
        empty ? null : (
          <Button
            size="lg"
            className="max-lg:h-12"
            disabled={!online || sending || !view.waiting.length}
            aria-describedby={online ? undefined : 'sync-needs-connection'}
            onClick={() => void flush()}
          >
            <RefreshCw className="size-4" aria-hidden="true" />
            {sending ? 'Sending…' : 'Sync now'}
          </Button>
        )
      }
    />
  )

  if (loading) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <div aria-hidden="true" className="grid grid-cols-2 gap-3">
          {[0, 1].map((n) => (
            <div key={n} className="h-[120px] animate-pulse rounded-lg bg-surface-2" />
          ))}
        </div>
        <span className="sr-only" role="status">
          Loading the sync queue
        </span>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {header}
      {!online ? (
        <p id="sync-needs-connection" className="text-text-2">
          {since ? <span className="num font-semibold">Offline since {clock(since)}. </span> : null}
          {view.waiting.length
            ? `${plural(view.waiting.length, 'change')} saved on this device ${view.waiting.length === 1 ? 'syncs' : 'sync'} by itself when the connection is back.`
            : 'Changes you make offline wait here and sync by themselves when the connection is back.'}{' '}
          Sync now and Retry need a connection.
        </p>
      ) : null}
      {empty ? (
        <EmptyState icon={CheckCircle2} tone="brand">
          <span className="text-[17px] font-semibold text-text">Everything is synced</span>
          <span className="max-w-[460px] text-text-2">
            Nothing is waiting. Changes saved offline show here until Vento has them.
          </span>
        </EmptyState>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <StatTile
              icon={CloudUpload}
              tone="amber"
              label="Waiting to sync"
              value={view.waiting.length}
              context={online ? 'send by themselves' : 'send when back online'}
            />
            <StatTile
              icon={TriangleAlert}
              tone={view.attention.length ? 'amber' : 'slate'}
              label="Needs you"
              value={view.attention.length}
              context={view.attention.length ? 'choose what to do' : 'nothing to do'}
            />
          </div>
          {view.attention.length ? (
            <section aria-labelledby="needs-you" className="flex flex-col gap-3">
              <h2 id="needs-you" className="text-[15px] font-semibold">
                Needs you
              </h2>
              <ul className="flex flex-col gap-3">
                {view.attention.map((item) => (
                  <NeedsYouCard
                    key={item.input.idempotencyKey}
                    item={item}
                    online={online}
                    onRetry={() => void retry(item.input.idempotencyKey)}
                    onOk={() => void dismiss(item.input.idempotencyKey)}
                    onDiscard={() => setDiscarding(item)}
                  />
                ))}
              </ul>
            </section>
          ) : null}
          {view.waiting.length ? (
            <WaitingList items={view.waiting} sending={sending && online} />
          ) : null}
        </>
      )}
      {view.others ? (
        <p className="flex items-start gap-2 text-sm text-text-2">
          <Inbox className="mt-0.5 size-4 flex-none text-text-3" aria-hidden="true" />
          {view.others === 1
            ? '1 more change is saved here by someone else. It syncs when they sign in.'
            : `${view.others} more changes are saved here by other people. They sync when those people sign in.`}
        </p>
      ) : null}
      {discarding ? (
        <DiscardDialog item={discarding} onClose={() => setDiscarding(undefined)} />
      ) : null}
    </div>
  )
}
