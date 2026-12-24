// Receive a transfer (spec: stage-5-requisitions.md, "User flow" 5), phone first: each line with
// what was sent and an empty Received box; a reason when anything is short; then Receive with the
// receiver's PIN. What was typed stays on the phone until it is received.

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { ChevronLeft, PackageCheck } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useOfflineNote } from '@/components/shell/offline-banner'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field } from '@/components/ui/field'
import { PageHeader } from '@/components/ui/page-header'
import { api, orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { plain, quantityOf, receiveTransferKey, shortDate, unitsWords } from './format'
import { PinConfirm } from './pin-confirm'
import { QuantityLine } from './quantity-line'
import { useTyped } from './use-typed'

export function ReceiveTransferPage({ transferId }: { transferId: string }) {
  const online = useOnline()
  // The app's one offline banner says what this page can't do offline (D28).
  useOfflineNote("What you type stays on this device; receive once you're back online.")
  const navigate = useNavigate()
  const client = useQueryClient()
  const transfer = useQuery(orpc.transfers.get.queryOptions({ input: { transferId } }))
  const { typed, update, clear } = useTyped(receiveTransferKey(transferId))
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string>()
  const [asking, setAsking] = useState(false)
  const t = transfer.data
  useScopedTitle(t ? `Receive ${t.number}` : 'Receive')

  if (transfer.isPending) return <RowsSkeleton rows={5} label="Loading the transfer" />
  if (!t) {
    return (
      <div className="flex flex-col gap-3">
        <p className="font-medium">{problemMessage(transfer.error)}</p>
        {errorCode(transfer.error) ? null : (
          <LoadError
            subject="this transfer"
            onRetry={() => transfer.refetch()}
            retrying={transfer.isFetching}
          />
        )}
      </div>
    )
  }
  const back = (
    <Link
      to="/stores/transfers/$transferId"
      params={{ transferId }}
      className="flex min-h-11 items-center gap-2 self-start text-sm text-text-2 hover:text-text"
    >
      <ChevronLeft className="size-4" aria-hidden="true" />
      {t.number}
    </Link>
  )
  if (!t.can.receive) {
    return (
      <div className="flex flex-col gap-3">
        {back}
        <p className="font-medium">
          {t.status === 'sent'
            ? `Someone at ${t.to.hotelName} receives ${t.number}.`
            : `${t.number} is no longer on the way.`}
        </p>
      </div>
    )
  }
  const now = t.lines.map((line) => ({ line, now: quantityOf(typed.quantities[line.id] ?? '') }))
  const short = now.some((e) => e.now !== undefined && Number(e.now) < Number(e.line.sent))
  const review = () => {
    const found: Record<string, string> = {}
    for (const { line, now: q } of now) {
      const text = typed.quantities[line.id]?.trim() ?? ''
      if (!text) found[line.id] = 'Enter what arrived, 0 if nothing'
      else if (!q) found[line.id] = 'A number, 0 or more'
      else if (Number(q) > Number(line.sent)) {
        found[line.id] = 'Up to what was sent. Count the store if more came.'
      }
    }
    if (short && typed.reason.trim().length < 3) found.reason = 'Give a reason for the difference'
    setProblems(found)
    if (Object.keys(found).length > 0) return setProblem('Check the boxes marked in red.')
    setProblem(undefined)
    setAsking(true)
  }
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      {back}
      <PageHeader
        title={`Receive ${t.number}`}
        description={`From ${t.betweenHotels ? `${t.from.hotelName} · ` : ''}${t.from.storeName} · sent ${shortDate(t.sentBusinessDate)} by ${t.sentByName}`}
      />
      <Card className="overflow-hidden">
        <h2 className="border-b border-border px-5 py-3 font-semibold">What arrived</h2>
        <ul className="divide-y divide-border">
          {now.map(({ line, now: q }) => {
            const less = q !== undefined && Number(q) < Number(line.sent)
            return (
              <QuantityLine
                key={line.id}
                id={line.id}
                name={line.name}
                facts={`Sent ${unitsWords(line.sent, line.issueUnit)}`}
                label="Received"
                note={
                  less && q !== undefined
                    ? `${plain(String(Number(line.sent) - Number(q)))} short`
                    : 'Count what came off the bus'
                }
                warn={less}
                error={problems[line.id]}
                all={line.sent}
                unit={line.issueUnit}
                typed={typed.quantities[line.id] ?? ''}
                onType={(text) => update({ quantities: { ...typed.quantities, [line.id]: text } })}
              />
            )
          })}
        </ul>
      </Card>
      {short ? (
        <Card className="p-5">
          <Field
            label="Reason for the difference"
            value={typed.reason}
            maxLength={200}
            autoComplete="off"
            hint="Recorded with your name and shown to the owner."
            error={problems.reason}
            onChange={(event) => update({ reason: event.target.value })}
            className="max-lg:h-11"
          />
        </Card>
      ) : null}
      {problem ? (
        <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
          {problem}
        </p>
      ) : null}
      <div className="sticky bottom-0 z-20 -mx-4 flex items-center gap-3 border-t border-border bg-surface px-4 py-3 sm:-mx-6 sm:px-6">
        <span className="num grow">
          <span className="block text-sm text-text-2">Into</span>
          <span className="block font-semibold">{t.to.storeName}</span>
        </span>
        <Button
          variant="primary"
          size="lg"
          className="h-12 px-6"
          disabled={!online}
          onClick={review}
        >
          <PackageCheck className="size-4" aria-hidden="true" />
          Receive
        </Button>
      </div>
      {asking ? (
        <PinConfirm
          title="Receive"
          description={`${t.lines.length} ${t.lines.length === 1 ? 'line' : 'lines'} into the ${t.to.storeName}.`}
          confirmLabel="Receive"
          run={(pin, idempotencyKey) =>
            api.transfers.receive({
              transferId,
              lines: now.map((e) => ({ lineId: e.line.id, quantity: e.now ?? '0' })),
              ...(short ? { reason: typed.reason.trim() } : {}),
              pin,
              idempotencyKey,
            })
          }
          onClose={() => setAsking(false)}
          onDone={(saved) => {
            clear()
            void client.invalidateQueries({ queryKey: orpc.transfers.key() })
            void client.invalidateQueries({ queryKey: orpc.stores.key() })
            toast.success(
              Number(saved.shortQuantity) > 0
                ? `${saved.number} received · ${plain(saved.shortQuantity)} short`
                : `${saved.number} received`,
            )
            void navigate({
              to: '/stores/transfers/$transferId',
              params: { transferId },
              replace: true,
            })
          }}
        />
      ) : null}
    </div>
  )
}
