// The Paystack card on Settings › Payments (spec: "Connection", flow C; pattern from the Bank
// accounts card): the hotel's company's own Paystack account, connected once by finance or the
// owner on their own sign-in. The key is never shown again ("key ending 4f2a"); the webhook URL is
// for pasting in Paystack. On a live company every change is in the owner's report.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type PaystackCard as Card$, formatRateDate } from '@vento/shared'
import { Copy } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { copy } from '@/components/paystack/copy'
import { RowsSkeleton } from '@/components/settings/load-states'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { PaystackSheet, type PaystackSheetMode } from './paystack-sheet'

type Props = { propertyId: string; canWrite: boolean }

const clock = (at: string) =>
  `${formatRateDate(at.slice(0, 10), false)} ${new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Lagos',
  }).format(new Date(at))}`

export function PaystackCard({ propertyId, canWrite }: Props) {
  const client = useQueryClient()
  const query = useQuery(orpc.paystack.connection.get.queryOptions({ input: { propertyId } }))
  const [sheet, setSheet] = useState<PaystackSheetMode>()
  const [disconnecting, setDisconnecting] = useState(false)
  const [rotating, setRotating] = useState(false)
  const [problem, setProblem] = useState<string>()
  const rotate = useMutation(orpc.paystack.connection.rotateWebhook.mutationOptions())
  const disconnect = useMutation(orpc.paystack.connection.disconnect.mutationOptions())
  const saved = (card: Card$) => {
    client.setQueryData(orpc.paystack.connection.get.queryKey({ input: { propertyId } }), card)
    void client.invalidateQueries({ queryKey: orpc.payments.key() })
  }
  const card = query.data
  const connection = card?.connection
  const editable = Boolean(card?.canEdit) && canWrite

  // Off for this server (decision 0056): nothing to connect, so nothing to see.
  if (card?.off) return null
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border px-4 py-3 sm:px-5">
        <div>
          <h2 className="flex items-center gap-2 font-semibold">
            Paystack
            {connection?.mode === 'test' ? <StatusBadge tone="amber">Test mode</StatusBadge> : null}
            {connection?.provider === 'demo' ? (
              <StatusBadge tone="slate">Demo · local only</StatusBadge>
            ) : null}
          </h2>
          <p className="text-sm text-text-2">
            Guests pay by transfer and card through your own Paystack account; payments confirm
            themselves.
          </p>
        </div>
        {editable && card && !connection ? (
          <span className="flex flex-wrap gap-2">
            {card.demoAvailable ? (
              <Button className="max-lg:h-11" onClick={() => setSheet('demo')}>
                Connect demo Paystack
              </Button>
            ) : null}
            <Button variant="primary" className="max-lg:h-11" onClick={() => setSheet('connect')}>
              Connect Paystack
            </Button>
          </span>
        ) : null}
      </div>
      {query.isPending ? (
        <RowsSkeleton rows={2} label="Loading Paystack" />
      ) : !card ? (
        <div className="flex flex-col items-start gap-2 p-5">
          <p role="alert" className="text-text-2">
            Couldn't load Paystack. Nothing changed.
          </p>
          <Button
            className="max-lg:h-11"
            loading={query.isFetching}
            onClick={() => void query.refetch()}
          >
            Retry
          </Button>
        </div>
      ) : !connection ? (
        <p className="p-4 text-text-2 sm:p-5">{card.entityName} · Not connected</p>
      ) : (
        <div className="flex flex-col gap-4 p-4 sm:p-5">
          <p className="font-medium">
            Connected · {connection.mode === 'live' ? 'Live' : 'Test'} · {connection.businessName} ·
            key ending {connection.keyLast4}
          </p>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-text-2">Paystack pays into</dt>
            <dd>{connection.paysInto.label}</dd>
            <dt className="text-text-2">Who pays the Paystack fee</dt>
            <dd>{connection.feePayer === 'guest' ? 'The guest' : 'The hotel'}</dd>
            <dt className="text-text-2">Fee rates</dt>
            <dd className="flex flex-col gap-0.5">
              {connection.feeRates.map((rate) => (
                <span key={rate.id} className={rate.inForce ? '' : 'text-text-3'}>
                  {rate.words} · from {formatRateDate(rate.effectiveFrom, false)} · {rate.source}
                </span>
              ))}
            </dd>
          </dl>
          {connection.webhookUrl ? (
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-text-2">Webhook URL</span>
              <span className="flex items-center gap-2">
                <code className="min-w-0 break-all rounded-sm bg-surface-2 px-2 py-1 text-sm">
                  {connection.webhookUrl}
                </code>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Copy webhook URL"
                  onClick={() => void copy(connection.webhookUrl ?? '', 'Webhook URL')}
                >
                  <Copy className="size-4" aria-hidden="true" />
                </Button>
              </span>
              <span className="text-sm text-text-3">
                In Paystack › Settings › API keys & webhooks, paste this as the{' '}
                {connection.mode === 'live' ? 'Live' : 'Test'} webhook URL. Leave 'Pass fees to
                customers' off: Vento adds the fee itself.
              </span>
            </div>
          ) : null}
          <p className="text-sm text-text-2">
            {connection.lastEventAt
              ? `Last event from Paystack ${clock(connection.lastEventAt)}`
              : connection.provider === 'demo'
                ? 'Demo Paystack confirms payments from the demo box at the desk.'
                : 'No events from Paystack yet. Check the webhook URL.'}
          </p>
          {connection.overpaidOn ? (
            <p role="status" className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
              A guest paid more than Vento asked on {formatRateDate(connection.overpaidOn, false)}.
              Turn off 'Pass fees to customers' in Paystack.
            </p>
          ) : null}
          {problem ? (
            <p role="alert" className="text-sm text-ro">
              {problem}
            </p>
          ) : null}
          {rotating ? (
            <div role="alert" className="flex flex-col gap-2 rounded-sm bg-am-bg px-3 py-2 text-am">
              <span className="text-sm">
                Make a new webhook URL? The current one stops working at once: Paystack's events
                reach Vento only after you paste the new one in Paystack. Payments still confirm
                within 2 minutes meanwhile.
              </span>
              <span className="flex flex-wrap gap-2">
                <Button
                  className="max-lg:h-11"
                  loading={rotate.isPending}
                  onClick={() => {
                    setProblem(undefined)
                    rotate
                      .mutateAsync({ propertyId })
                      .then((next) => {
                        saved(next)
                        setRotating(false)
                        toast.success('New webhook URL made. Paste it in Paystack.')
                      })
                      .catch((error: unknown) => setProblem(problemMessage(error)))
                  }}
                >
                  Make a new URL
                </Button>
                <Button variant="ghost" className="max-lg:h-11" onClick={() => setRotating(false)}>
                  Keep this URL
                </Button>
              </span>
            </div>
          ) : null}
          {editable ? (
            <span className="flex flex-wrap gap-2">
              <Button className="max-lg:h-11" onClick={() => setSheet('settings')}>
                Change settings
              </Button>
              <Button className="max-lg:h-11" onClick={() => setSheet('key')}>
                Change key
              </Button>
              <Button className="max-lg:h-11" onClick={() => setSheet('rate')}>
                Add fee rate
              </Button>
              {connection.provider === 'paystack' ? (
                <Button className="max-lg:h-11" onClick={() => setRotating(true)}>
                  Make a new URL
                </Button>
              ) : null}
              <Button
                variant="ghost"
                className="text-ro max-lg:h-11"
                onClick={() => setDisconnecting(true)}
              >
                Disconnect Paystack
              </Button>
            </span>
          ) : null}
        </div>
      )}
      {sheet && card ? (
        <PaystackSheet
          mode={sheet}
          card={card}
          propertyId={propertyId}
          onSaved={saved}
          onClose={() => setSheet(undefined)}
        />
      ) : null}
      <ReasonDialog
        open={disconnecting}
        title="Disconnect Paystack"
        description={`Disconnect ${card?.entityName ?? ''}'s Paystack? The desk goes back to recording transfers with a reference, confirmed by a manager or the bank statement.`}
        label="Reason"
        confirmLabel="Disconnect Paystack"
        destructive
        pending={disconnect.isPending}
        error={problem}
        onClose={() => {
          setDisconnecting(false)
          setProblem(undefined)
        }}
        onConfirm={(reason) => {
          setProblem(undefined)
          disconnect
            .mutateAsync({ propertyId, reason })
            .then((next) => {
              saved(next)
              setDisconnecting(false)
              toast.success('Paystack disconnected')
            })
            .catch((error: unknown) => setProblem(problemMessage(error)))
        }}
      />
    </Card>
  )
}
