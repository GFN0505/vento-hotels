// One transfer (spec: stage-5-requisitions.md, "Pages"): from where to where, who sent and received
// it, its lines with Sent, Received and Short, and, for finance, the values and journals. Receive at
// the receiving hotel; Cancel at the sending one while it is on the way.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import type { TransferDetail } from '@vento/shared'
import { Ban, ChevronLeft, PackageCheck, WifiOff } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { PageHeader } from '@/components/ui/page-header'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { naira, plain, shortDate, transferBadge } from './format'

export function TransferPage({ transferId }: { transferId: string }) {
  const transfer = useQuery({
    ...orpc.transfers.get.queryOptions({ input: { transferId } }),
    retry: (count, error) => errorCode(error) !== 'TRANSFER_NOT_FOUND' && count < 2,
  })
  useScopedTitle(transfer.data?.number ?? 'Transfer')
  if (transfer.isPending) return <RowsSkeleton rows={6} label="Loading the transfer" />
  if (!transfer.data) {
    return (
      <div className="flex flex-col gap-3">
        <BackLink />
        {errorCode(transfer.error) === 'TRANSFER_NOT_FOUND' ? (
          <p className="font-medium">
            This transfer doesn't exist or isn't to or from a hotel you work at.
          </p>
        ) : (
          <>
            <p className="font-medium">Couldn't load the transfer.</p>
            <LoadError onRetry={() => transfer.refetch()} retrying={transfer.isFetching} />
          </>
        )}
      </div>
    )
  }
  return <View t={transfer.data} />
}

function BackLink() {
  return (
    <Link
      to="/stores/transfers"
      className="flex min-h-11 items-center gap-2 self-start text-sm text-text-2 hover:text-text"
    >
      <ChevronLeft className="size-4" aria-hidden="true" />
      Transfers
    </Link>
  )
}

function View({ t }: { t: TransferDetail }) {
  const online = useOnline()
  const navigate = useNavigate()
  const client = useQueryClient()
  const [cancelling, setCancelling] = useState(false)
  const badge = transferBadge(t.status, t.shortQuantity)
  const cancel = useMutation({
    mutationFn: (reason: string) => api.transfers.cancel({ transferId: t.id, reason }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: orpc.transfers.key() })
      void client.invalidateQueries({ queryKey: orpc.stores.key() })
      toast.success(`${t.number} cancelled: the stock is back in the ${t.from.storeName}`)
      setCancelling(false)
    },
  })
  const where = (side: TransferDetail['from']) =>
    t.betweenHotels ? `${side.hotelName} · ${side.storeName}` : side.storeName
  const title = online ? undefined : 'Changes need a connection.'
  const facts = [
    `Sent ${shortDate(t.sentBusinessDate)} by ${t.sentByName}`,
    t.received
      ? `Received ${shortDate(t.received.businessDate)} by ${t.received.byName}${t.received.reason ? `: “${t.received.reason}”` : ''}`
      : null,
    t.cancelled ? `Cancelled by ${t.cancelled.byName}: ${t.cancelled.reason}` : null,
    t.note ? `Note: ${t.note}` : null,
    t.sentValue ? `Sent value ${naira(t.sentValue)}` : null,
    t.shortValue && t.shortValue !== '0.00' ? `Short ${naira(t.shortValue)}` : null,
    [t.journals.send, t.journals.receive, t.journals.cancel].some(Boolean)
      ? `Journals ${[t.journals.send, t.journals.receive, t.journals.cancel].filter(Boolean).join(', ')}`
      : null,
  ].filter(Boolean)
  return (
    <div className="flex flex-col gap-5">
      <BackLink />
      <PageHeader
        title={t.number}
        badge={<StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>}
        description={`${where(t.from)} → ${where(t.to)}`}
        actions={
          <>
            {t.can.cancel ? (
              <Button
                variant="danger"
                size="lg"
                className="max-lg:h-11"
                disabled={!online}
                title={title}
                onClick={() => setCancelling(true)}
              >
                <Ban className="size-4" aria-hidden="true" />
                Cancel transfer
              </Button>
            ) : null}
            {t.can.receive ? (
              <Button
                variant="primary"
                size="lg"
                className="max-lg:h-11"
                disabled={!online}
                title={title}
                onClick={() =>
                  void navigate({
                    to: '/stores/transfers/$transferId/receive',
                    params: { transferId: t.id },
                  })
                }
              >
                <PackageCheck className="size-4" aria-hidden="true" />
                Receive
              </Button>
            ) : null}
          </>
        }
      />
      {!online ? (
        <p className="flex items-center gap-2 rounded-lg bg-am-bg px-4 py-3 text-am">
          <WifiOff className="size-4 flex-none" aria-hidden="true" />
          You're offline. Showing the transfer as last loaded; receiving needs a connection.
        </p>
      ) : null}
      <ul className="flex flex-col gap-1 text-sm text-text-2">
        {facts.map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
      </ul>
      <Card className="overflow-hidden">
        <h2 className="border-b border-border px-5 py-3 font-semibold">Lines</h2>
        <ul className="divide-y divide-border">
          {t.lines.map((line) => {
            const short = line.short !== null && Number(line.short) > 0
            return (
              <li
                key={line.id}
                className="flex flex-wrap items-baseline justify-between gap-x-3 px-5 py-3"
              >
                <span className="font-medium">{line.name}</span>
                <span className="num text-sm text-text-2">
                  {[
                    `Sent ${plain(line.sent)} ${line.issueUnit}`,
                    line.received === null ? 'on the way' : `received ${plain(line.received)}`,
                    line.sentValue ? naira(line.sentValue) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  {short ? (
                    <span className="font-medium text-am">{` · ${plain(line.short ?? '0')} short`}</span>
                  ) : null}
                </span>
              </li>
            )
          })}
        </ul>
      </Card>
      {cancelling ? (
        <ReasonDialog
          open
          title={`Cancel ${t.number}?`}
          description={`The stock goes back into the ${t.from.storeName}. Nothing can be received on it after this.`}
          label="Reason"
          confirmLabel="Cancel transfer"
          destructive
          maxLength={200}
          pending={cancel.isPending}
          error={cancel.error ? problemMessage(cancel.error) : undefined}
          onConfirm={(reason) => cancel.mutate(reason)}
          onClose={() => setCancelling(false)}
        />
      ) : null}
    </div>
  )
}
