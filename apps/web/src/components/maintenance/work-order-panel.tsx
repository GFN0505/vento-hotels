// A work order's side panel (spec: stage-2-work-orders.md, flow 5; design #13 MaintBoard's aside):
// its details, the photo (a 60-second link), the history, and the actions for its status. Open or
// assigned: Start, or Assign to. In progress: Resolve with a note and an optional cost, and Back in
// service today when the room is out of order from it. Resolved: Close or Reopen. Any room work order
// not closed: Put out of order through the Stage 1 dialog, linked. Every action needs a connection.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  formatMoney,
  formatRateDate,
  OOO_REASON_LABELS,
  oooReasonOf,
  type SupportedCurrency,
  WORK_ORDER_AREA_LABELS,
  WORK_ORDER_CATEGORY_LABELS,
  WORK_ORDER_NOTE_MAX,
  WORK_ORDER_NOTE_MIN,
  WORK_ORDER_STATUS_LABELS,
  type WorkOrderDetail,
} from '@vento/shared'
import { Ban, Camera, Wrench } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { TextArea } from '@/components/reservations/change-parts'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field } from '@/components/ui/field'
import { SelectField } from '@/components/ui/select-field'
import { Sheet } from '@/components/ui/sheet'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { clockAt, headlineOf, occupiedWords } from './board-model'

const OutOfOrderDialog = lazy(() =>
  import('../rooms/out-of-order-dialog').then((m) => ({ default: m.OutOfOrderDialog })),
)

type Props = {
  id: string
  timeZone: string
  onClose: () => void
}

export const STATUS_TONE = {
  open: 'amber',
  assigned: 'blue',
  in_progress: 'blue',
  resolved: 'emerald',
  closed: 'slate',
} as const

export function WorkOrderPanel({ id, timeZone, onClose }: Props) {
  const queryClient = useQueryClient()
  const online = useOnline()
  const query = useQuery({ ...orpc.workOrders.get.queryOptions({ input: { id } }), staleTime: 0 })
  const data = query.data
  const [ooo, setOoo] = useState(false)

  const saved = async (detail: WorkOrderDetail, words: string) => {
    queryClient.setQueryData(orpc.workOrders.get.queryKey({ input: { id } }), detail)
    await queryClient.invalidateQueries({ queryKey: orpc.workOrders.board.key() })
    void queryClient.invalidateQueries({ queryKey: orpc.housekeeping.key() })
    toast.success(words)
  }

  const title = data ? headlineOf(data) : 'Work order'
  return (
    <Sheet
      open
      onClose={onClose}
      title={title}
      description={
        data ? (
          <span className="flex flex-wrap items-center gap-2">
            <span className="num">{data.number}</span>
            <StatusBadge tone={STATUS_TONE[data.status]}>
              {WORK_ORDER_STATUS_LABELS[data.status]}
            </StatusBadge>
            {data.priority === 'urgent' ? <StatusBadge tone="rose">Urgent</StatusBadge> : null}
          </span>
        ) : undefined
      }
    >
      {query.isPending ? (
        <div
          role="status"
          aria-busy="true"
          aria-label="Loading the work order"
          className="flex flex-col gap-3"
        >
          {['a', 'b', 'c', 'd'].map((key) => (
            <span key={key} className="h-5 animate-pulse rounded-sm bg-surface-2" />
          ))}
        </div>
      ) : !data ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-text-2">{problemMessage(query.error)}</p>
          <Button onClick={() => query.refetch()} loading={query.isFetching}>
            Try again
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <Facts data={data} timeZone={timeZone} />
          {data.hasPhoto && data.can.photo ? <Photo id={data.id} online={online} /> : null}
          {!online ? (
            <p role="status" className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
              Work orders need a connection to change. They'll be here when you're back.
            </p>
          ) : null}
          {data.can.manage ? (
            <Actions
              data={data}
              online={online}
              onSaved={saved}
              onOutOfOrder={() => setOoo(true)}
            />
          ) : null}
          <History data={data} timeZone={timeZone} />
        </div>
      )}
      {ooo && data?.room ? (
        <Suspense fallback={null}>
          <OutOfOrderDialog
            propertyId={data.propertyId}
            businessDate={data.businessDate}
            room={{ id: data.room.id, number: data.room.number, typeName: '' }}
            mode="create"
            workOrder={{
              id: data.id,
              number: data.number,
              reason: reasonWords(data),
              note: data.title,
            }}
            onClose={() => {
              setOoo(false)
              void query.refetch()
            }}
          />
        </Suspense>
      ) : null}
    </Sheet>
  )
}

function reasonWords(data: WorkOrderDetail) {
  const reason = oooReasonOf(data.category)
  return reason.reasonText ?? OOO_REASON_LABELS[reason.reason]
}

function Facts({ data, timeZone }: { data: WorkOrderDetail; timeZone: string }) {
  const where = data.room
    ? `Room ${data.room.number} · ${occupiedWords(data)}`
    : `${data.location} · ${WORK_ORDER_AREA_LABELS[data.area]}`
  const rows: [string, string][] = [
    ['Where', where],
    ['What', `${WORK_ORDER_CATEGORY_LABELS[data.category]} · ${data.title}`],
    ['Reported', `${data.reportedByName} · ${clockAt(data.reportedAt, timeZone)}`],
    ['Assigned to', data.assignee?.name ?? 'Nobody yet'],
  ]
  if (data.resolutionNote) {
    rows.push([
      'Resolution',
      `${data.resolutionNote}${data.cost ? ` · ${formatMoney({ amount: data.cost, currency: data.currency as SupportedCurrency })}` : ''}`,
    ])
  }
  return (
    <div className="flex flex-col gap-3">
      <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-2">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-sm text-text-3">{label}</dt>
            <dd className="text-text">{value}</dd>
          </div>
        ))}
      </dl>
      {data.outOfOrder ? (
        <p className="num rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
          Out of order to {formatRateDate(data.outOfOrder.backInService, false)}
        </p>
      ) : null}
    </div>
  )
}

function Photo({ id, online }: { id: string; online: boolean }) {
  const [link, setLink] = useState<string>()
  const [busy, setBusy] = useState(false)
  // The link works for 60 seconds; the picture stays until the panel closes.
  const show = async () => {
    setBusy(true)
    try {
      setLink((await api.workOrders.photo({ id })).url)
    } catch (error) {
      toast.error(problemMessage(error))
    } finally {
      setBusy(false)
    }
  }
  if (link) {
    return (
      <img
        src={link}
        alt="The fault, as reported"
        className="max-h-[60vh] w-full rounded-md border border-border object-contain"
      />
    )
  }
  return (
    <Button
      className="w-fit max-lg:h-11"
      loading={busy}
      disabled={!online}
      onClick={() => void show()}
    >
      <Camera className="size-4" aria-hidden="true" />
      Show photo
    </Button>
  )
}

function Actions({
  data,
  online,
  onSaved,
  onOutOfOrder,
}: {
  data: WorkOrderDetail
  online: boolean
  onSaved: (detail: WorkOrderDetail, words: string) => Promise<void>
  onOutOfOrder: () => void
}) {
  const [assignee, setAssignee] = useState(data.assignee?.id ?? '')
  const [note, setNote] = useState('')
  const [cost, setCost] = useState('')
  const [back, setBack] = useState(true)
  const [reopening, setReopening] = useState(false)
  const [tried, setTried] = useState(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new status starts the form afresh.
  useEffect(() => {
    setNote('')
    setCost('')
    setTried(false)
    setReopening(false)
  }, [data.status])

  const act = useMutation({
    mutationFn: async (run: () => Promise<WorkOrderDetail>) => run(),
    onError: (error) => toast.error(problemMessage(error)),
  })
  const run = async (
    call: () => Promise<WorkOrderDetail>,
    words: (d: WorkOrderDetail) => string,
  ) => {
    const detail = await act.mutateAsync(call).catch(() => null)
    if (detail) await onSaved(detail, words(detail))
  }
  const noteProblem =
    note.trim().length < WORK_ORDER_NOTE_MIN ? 'Say what was done, in a few words.' : undefined
  const costProblem =
    cost.trim() && !/^\d{1,12}(\.\d{1,2})?$/.test(cost.trim().replace(/,/g, ''))
      ? 'Enter an amount like 15000 or 15000.50.'
      : undefined
  const offersBack = Boolean(data.outOfOrder) && !data.roomOutOfOrderOther
  const disabled = !online || act.isPending
  const canOoo =
    data.can.outOfOrder && data.area === 'room' && data.status !== 'closed' && !data.outOfOrder

  return (
    <section
      aria-label="Actions"
      className="flex flex-col gap-3 rounded-md border border-border bg-surface-2 p-4"
    >
      {data.status === 'open' || data.status === 'assigned' ? (
        <>
          <Button
            variant="primary"
            size="lg"
            disabled={disabled}
            loading={act.isPending}
            onClick={() =>
              void run(
                () => api.workOrders.start({ id: data.id }),
                (d) => `${d.number} started`,
              )
            }
          >
            Start
          </Button>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 grow">
              <SelectField
                label="Assign to"
                value={assignee}
                placeholder="Pick someone"
                options={data.people.map((p) => ({ value: p.id, label: p.name }))}
                onChange={(event) => setAssignee(event.target.value)}
                className="max-lg:h-11"
              />
            </div>
            <Button
              className="max-lg:h-11"
              disabled={
                disabled ||
                !assignee ||
                (data.status === 'assigned' && assignee === data.assignee?.id)
              }
              onClick={() =>
                void run(
                  () => api.workOrders.assign({ id: data.id, assigneeId: assignee }),
                  (d) => `${d.number} assigned to ${d.assignee?.name ?? 'them'}`,
                )
              }
            >
              Assign
            </Button>
          </div>
        </>
      ) : null}

      {data.status === 'in_progress' ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            setTried(true)
            if (noteProblem || costProblem) return
            void run(
              () =>
                api.workOrders.resolve({
                  id: data.id,
                  note: note.trim(),
                  ...(cost.trim() ? { cost: cost.trim().replace(/,/g, '') } : {}),
                  backInService: offersBack && back,
                }),
              (d) => `${d.number} resolved`,
            )
          }}
        >
          <TextArea
            id={`wo-note-${data.id}`}
            label="What was done"
            value={note}
            onChange={setNote}
            maxLength={WORK_ORDER_NOTE_MAX}
            error={tried ? noteProblem : undefined}
          />
          <Field
            label="Cost (optional)"
            prefix="₦"
            inputMode="decimal"
            placeholder="e.g. 15000"
            value={cost}
            onChange={(event) => setCost(event.target.value)}
            error={tried ? costProblem : undefined}
            className="max-lg:h-11"
          />
          {offersBack ? (
            <label
              htmlFor={`wo-back-${data.id}`}
              className="flex min-h-11 items-center gap-2.5 font-medium lg:min-h-8"
            >
              <Checkbox
                id={`wo-back-${data.id}`}
                checked={back}
                onChange={(event) => setBack(event.target.checked)}
              />
              Back in service today
            </label>
          ) : null}
          <Button
            type="submit"
            variant="primary"
            size="lg"
            disabled={disabled}
            loading={act.isPending}
          >
            Resolve
          </Button>
        </form>
      ) : null}

      {data.status === 'resolved' ? (
        reopening ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              setTried(true)
              if (note.trim().length < WORK_ORDER_NOTE_MIN) return
              void run(
                () => api.workOrders.reopen({ id: data.id, note: note.trim() }),
                (d) => `${d.number} reopened`,
              )
            }}
          >
            <TextArea
              id={`wo-reopen-${data.id}`}
              label="What's still wrong"
              value={note}
              onChange={setNote}
              maxLength={WORK_ORDER_NOTE_MAX}
              error={
                tried && note.trim().length < WORK_ORDER_NOTE_MIN
                  ? "Say what's still wrong."
                  : undefined
              }
            />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="primary" disabled={disabled} loading={act.isPending}>
                Reopen
              </Button>
              <Button variant="ghost" onClick={() => setReopening(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              size="lg"
              className="grow"
              disabled={disabled}
              loading={act.isPending}
              onClick={() =>
                void run(
                  () => api.workOrders.close({ id: data.id }),
                  (d) => `${d.number} closed`,
                )
              }
            >
              Close
            </Button>
            <Button size="lg" disabled={disabled} onClick={() => setReopening(true)}>
              Reopen
            </Button>
          </div>
        )
      ) : null}

      {canOoo ? (
        <Button variant="danger" className="max-lg:h-11" disabled={disabled} onClick={onOutOfOrder}>
          <Ban className="size-4" aria-hidden="true" />
          Put out of order
        </Button>
      ) : null}
    </section>
  )
}

function History({ data, timeZone }: { data: WorkOrderDetail; timeZone: string }) {
  if (!data.history.length) return null
  return (
    <section aria-labelledby={`wo-history-${data.id}`} className="flex flex-col gap-2">
      <h3 id={`wo-history-${data.id}`} className="font-semibold">
        History
      </h3>
      <ol className="flex flex-col gap-2 border-l border-border pl-4">
        {data.history.map((entry) => (
          <li key={`${entry.at}-${entry.text}`} className="flex flex-col">
            <span className="flex items-center gap-1.5">
              <Wrench className="size-3 flex-none text-text-3" aria-hidden="true" />
              {entry.text}
            </span>
            <span className="num text-sm text-text-3">
              {entry.byName} · {clockAt(entry.at, timeZone)}
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}
