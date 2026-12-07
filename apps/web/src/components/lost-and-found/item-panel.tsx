// A found item's side panel (spec: stage-2-lost-and-found.md, rules 6–7): the photo (a 60-second
// link, for people who manage items and whoever logged it), the details, the stay it came from (to
// call the guest; only for people who manage items), the history, and the actions while it is held:
// Guest contacted, Move, Returned, Dispose (only when due, or Destroy for ID documents; never by
// whoever logged it). Every action needs a connection and a personal sign-in.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  clockAt,
  formatRateDate,
  LOST_ITEM_DISPOSAL_LABELS,
  LOST_ITEM_NOTE_MAX,
  LOST_ITEM_NOTE_MIN,
  LOST_ITEM_PLACE_MAX,
  LOST_ITEM_PLACE_MIN,
  LOST_ITEM_RETURNED_TO_MAX,
  LOST_ITEM_RETURNED_TO_MIN,
  type LostItemDetail,
  type LostItemDisposal,
  lostItemStatusWords,
  lostItemTone,
} from '@vento/shared'
import { PackageSearch } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Pills, TextArea } from '@/components/reservations/change-parts'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Sheet } from '@/components/ui/sheet'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { foundWords } from './model'

type Props = { id: string; timeZone: string; onClose: () => void }

export function ItemPanel({ id, timeZone, onClose }: Props) {
  const queryClient = useQueryClient()
  const online = useOnline()
  const query = useQuery({ ...orpc.lostItems.get.queryOptions({ input: { id } }), staleTime: 0 })
  const data = query.data

  const saved = async (detail: LostItemDetail, words: string) => {
    queryClient.setQueryData(orpc.lostItems.get.queryKey({ input: { id } }), detail)
    await queryClient.invalidateQueries({ queryKey: orpc.lostItems.list.key() })
    void queryClient.invalidateQueries({ queryKey: orpc.lostItems.room.key() })
    toast.success(words)
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={data?.description ?? 'Found item'}
      description={
        data ? (
          <span className="flex flex-wrap items-center gap-2">
            <span className="num">{data.number}</span>
            <StatusBadge tone={lostItemTone(data, data.businessDate)}>
              {lostItemStatusWords(data, data.businessDate)}
            </StatusBadge>
          </span>
        ) : undefined
      }
    >
      {query.isPending ? (
        <div
          role="status"
          aria-busy="true"
          aria-label="Loading the item"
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
          {data.hasPhoto && data.can.photo ? (
            <Photo id={data.id} online={online} idDocuments={data.idDocuments} />
          ) : null}
          <Facts data={data} timeZone={timeZone} />
          {!online ? (
            <p role="status" className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
              Changing an item needs a connection. It'll be here when you're back.
            </p>
          ) : null}
          {data.can.manage && data.status === 'stored' ? (
            <Actions data={data} online={online} onSaved={saved} />
          ) : null}
          <History data={data} timeZone={timeZone} />
        </div>
      )}
    </Sheet>
  )
}

function Facts({ data, timeZone }: { data: LostItemDetail; timeZone: string }) {
  const rows: [string, string][] = [
    ['Found', foundWords(data, timeZone)],
    ['By', data.foundByName],
    ['Stored in', data.storage],
  ]
  if (data.stay) {
    rows.push([
      'Guest',
      `${data.stay.guestName} · ${data.stay.reservationNumber} · ${data.stay.inHouse ? 'in house' : `left ${formatRateDate(data.stay.departure, false)}`}`,
    ])
  }
  if (data.status === 'stored' && !data.idDocuments) {
    rows.push(['Kept until', formatRateDate(data.keptUntil)])
  }
  if (data.contactNote) rows.push(['Contacted', data.contactNote])
  if (data.returnedTo) rows.push(['Returned to', `${data.returnedTo} · ${data.closeNote ?? ''}`])
  if (data.disposal) {
    rows.push([LOST_ITEM_DISPOSAL_LABELS[data.disposal], data.closeNote ?? ''])
  }
  return (
    <div className="flex flex-col gap-3">
      {data.idDocuments ? (
        <p className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
          ID documents are never kept: return them, or destroy them. Their photo is deleted then.
        </p>
      ) : null}
      <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-2">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-sm text-text-3">{label}</dt>
            <dd className="text-text">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function Photo({ id, online, idDocuments }: { id: string; online: boolean; idDocuments: boolean }) {
  // An ID document's photo is shown only when asked for: every look at it is recorded.
  const [asked, setAsked] = useState(!idDocuments)
  // The link works for 60 seconds; the picture stays while the panel is open.
  const link = useQuery({
    ...orpc.lostItems.photo.queryOptions({ input: { id } }),
    enabled: online && asked,
    staleTime: 50_000,
    gcTime: 0,
  })
  if (!asked) {
    return (
      <Button className="w-fit max-lg:h-11" disabled={!online} onClick={() => setAsked(true)}>
        Show ID photo
      </Button>
    )
  }
  if (!link.data) {
    return (
      <span className="grid h-40 place-items-center rounded-md border border-border bg-surface-2 text-sm text-text-2">
        {link.isPending && online ? 'Loading photo…' : 'The photo shows when you’re online.'}
      </span>
    )
  }
  return (
    <img
      src={link.data.url}
      alt="The item, as found"
      className="max-h-[60vh] w-full rounded-md border border-border object-contain"
    />
  )
}

type Act = 'contacted' | 'move' | 'return' | 'dispose'
const ACTS: { value: Act; label: string }[] = [
  { value: 'contacted', label: 'Guest contacted' },
  { value: 'move', label: 'Move' },
  { value: 'return', label: 'Returned' },
  { value: 'dispose', label: 'Dispose' },
]

function Actions({
  data,
  online,
  onSaved,
}: {
  data: LostItemDetail
  online: boolean
  onSaved: (detail: LostItemDetail, words: string) => Promise<void>
}) {
  const [act, setAct] = useState<Act>('contacted')
  const [note, setNote] = useState('')
  const [storage, setStorage] = useState('')
  const [returnedTo, setReturnedTo] = useState('')
  const [how, setHow] = useState<LostItemDisposal>(data.can.dispose[0] ?? 'disposed')
  const [tried, setTried] = useState(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: another action starts the form afresh.
  useEffect(() => {
    setNote('')
    setTried(false)
  }, [act])
  const run = useMutation({
    mutationFn: async (call: () => Promise<LostItemDetail>) => call(),
    onError: (error) => toast.error(problemMessage(error)),
  })
  const send = async (call: () => Promise<LostItemDetail>, words: string) => {
    const detail = await run.mutateAsync(call).catch(() => null)
    if (detail) await onSaved(detail, words)
  }

  const noteProblem =
    note.trim().length < LOST_ITEM_NOTE_MIN ? 'Say what happened, in a few words.' : undefined
  const problems: Record<Act, string | undefined> = {
    contacted: noteProblem,
    move: storage.trim().length < LOST_ITEM_PLACE_MIN ? 'Say where it is now.' : undefined,
    return:
      returnedTo.trim().length < LOST_ITEM_RETURNED_TO_MIN ? 'Say who it went to.' : noteProblem,
    dispose: noteProblem,
  }
  const submit = () => {
    setTried(true)
    if (problems[act]) return
    const id = data.id
    if (act === 'contacted') {
      void send(
        () => api.lostItems.contacted({ id, note: note.trim() }),
        `${data.number} · guest contacted`,
      )
    } else if (act === 'move') {
      void send(
        () => api.lostItems.move({ id, storage: storage.trim() }),
        `${data.number} moved to ${storage.trim()}`,
      )
    } else if (act === 'return') {
      void send(
        () => api.lostItems.return({ id, returnedTo: returnedTo.trim(), note: note.trim() }),
        `${data.number} returned to ${returnedTo.trim()}`,
      )
    } else {
      void send(
        () => api.lostItems.dispose({ id, how, note: note.trim() }),
        `${data.number} ${how === 'destroyed' ? 'destroyed' : 'disposed of'}`,
      )
    }
  }
  const disabled = !online || run.isPending
  const disposeWords = data.can.own
    ? 'You logged this item, so someone else disposes of it.'
    : `Kept until ${formatRateDate(data.keptUntil)}. It can be disposed of after that.`

  return (
    <section
      aria-label="Actions"
      className="flex flex-col gap-3 rounded-md border border-border bg-surface-2 p-4"
    >
      <Pills legend="What happened" name="lf-act" options={ACTS} value={act} onChange={setAct} />
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        {act === 'move' ? (
          <Field
            label="Stored in now"
            placeholder={data.storage}
            value={storage}
            maxLength={LOST_ITEM_PLACE_MAX}
            onChange={(event) => setStorage(event.target.value)}
            error={tried ? problems.move : undefined}
            className="max-lg:h-11"
          />
        ) : null}
        {act === 'return' ? (
          <Field
            label="Returned to"
            placeholder="e.g. Ada Obi"
            value={returnedTo}
            maxLength={LOST_ITEM_RETURNED_TO_MAX}
            onChange={(event) => setReturnedTo(event.target.value)}
            error={
              tried && returnedTo.trim().length < LOST_ITEM_RETURNED_TO_MIN
                ? problems.return
                : undefined
            }
            className="max-lg:h-11"
          />
        ) : null}
        {act === 'dispose' && data.can.dispose.length === 0 ? (
          <p className="text-sm text-text-2">{disposeWords}</p>
        ) : null}
        {act === 'dispose' && data.can.dispose.length > 1 ? (
          <Pills
            legend="How"
            name="lf-how"
            options={data.can.dispose.map((value) => ({
              value,
              label: LOST_ITEM_DISPOSAL_LABELS[value],
            }))}
            value={how}
            onChange={setHow}
          />
        ) : null}
        {act !== 'move' && !(act === 'dispose' && data.can.dispose.length === 0) ? (
          <TextArea
            id={`lf-note-${data.id}`}
            label={
              act === 'return'
                ? 'How they proved it was theirs'
                : act === 'contacted'
                  ? 'Note'
                  : 'What was done'
            }
            value={note}
            onChange={setNote}
            maxLength={LOST_ITEM_NOTE_MAX}
            error={tried ? noteProblem : undefined}
          />
        ) : null}
        <Button
          type="submit"
          variant={act === 'dispose' ? 'danger' : 'primary'}
          size="lg"
          disabled={disabled || (act === 'dispose' && data.can.dispose.length === 0)}
          loading={run.isPending}
        >
          {act === 'contacted'
            ? 'Save · guest contacted'
            : act === 'move'
              ? 'Move item'
              : act === 'return'
                ? 'Mark returned'
                : how === 'destroyed'
                  ? 'Destroy'
                  : 'Dispose'}
        </Button>
      </form>
    </section>
  )
}

function History({ data, timeZone }: { data: LostItemDetail; timeZone: string }) {
  if (!data.history.length) return null
  return (
    <section aria-labelledby={`lf-history-${data.id}`} className="flex flex-col gap-2">
      <h3 id={`lf-history-${data.id}`} className="font-semibold">
        History
      </h3>
      <ol className="flex flex-col gap-2 border-l border-border pl-4">
        {data.history.map((entry) => (
          <li key={`${entry.at}-${entry.text}`} className="flex flex-col">
            <span className="flex items-center gap-1.5">
              <PackageSearch className="size-3 flex-none text-text-3" aria-hidden="true" />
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
