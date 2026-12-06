// An exception's side panel (design #20 Leakage's aside; spec: stage-2-quick-turns.md, "Notes and
// Mark reviewed"): the facts as the report lists them, the notes so far, then "Your note" with Ask
// {GM} (or Add note when the hotel has no GM, or the reader is the GM), and Mark reviewed or Reopen.
// Every write needs a connection and carries the device's key, so a double tap applies once.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  EXCEPTION_NOTE_MAX,
  EXCEPTION_NOTE_MIN,
  type ExceptionItem,
  type FollowUp,
  firstName,
  followUpWords,
  newId,
} from '@vento/shared'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { TextArea } from '@/components/reservations/change-parts'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { amountOf, clock, metaOf } from './model'

type Props = {
  item: ExceptionItem
  label: string
  hotelId: string
  date: string
  timeZone: string
  onClose: () => void
}

export function FollowUpPanel({ item, label, hotelId, date, timeZone, onClose }: Props) {
  const ref = { propertyId: hotelId, date, exceptionId: item.id }
  const query = useQuery({ ...orpc.exceptions.followUp.queryOptions({ input: ref }), staleTime: 0 })
  const data = query.data
  return (
    <Sheet
      open
      onClose={onClose}
      title={label}
      description={
        data?.reviewed ? (
          <StatusBadge tone="emerald">
            {followUpWords(
              { state: 'reviewed', name: data.reviewed.byName, at: data.reviewed.at },
              timeZone,
            )}
          </StatusBadge>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-5">
        <Facts item={item} hotelId={hotelId} />
        {query.isPending ? (
          <div
            role="status"
            aria-busy="true"
            aria-label="Loading the notes"
            className="flex flex-col gap-3"
          >
            {['a', 'b'].map((key) => (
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
          <>
            <Notes data={data} timeZone={timeZone} />
            {data.canReview ? <Actions data={data} reference={ref} timeZone={timeZone} /> : null}
          </>
        )}
      </div>
    </Sheet>
  )
}

function Facts({ item, hotelId }: { item: ExceptionItem; hotelId: string }) {
  const meta = metaOf(item)
  const amount = amountOf(item)
  return (
    <div className="flex flex-col gap-3">
      <p className="font-medium break-words">{item.title}</p>
      {meta ? <p className="text-sm break-words text-text-2">{meta}</p> : null}
      {amount ? <p className="num">{amount}</p> : null}
      {item.opens === 'reservation' && item.reservationId ? (
        <Link
          to="/reservations/$reservationId"
          params={{ reservationId: item.reservationId }}
          search={{ hotel: hotelId }}
          className="w-fit font-medium text-pri-ink hover:underline"
        >
          Open the reservation and its audit trail
        </Link>
      ) : item.opens === 'room' ? (
        <Link
          to="/housekeeping"
          search={{ hotel: hotelId }}
          className="w-fit font-medium text-pri-ink hover:underline"
        >
          Open the housekeeping board
        </Link>
      ) : null}
    </div>
  )
}

function Notes({ data, timeZone }: { data: FollowUp; timeZone: string }) {
  if (data.notes.length === 0) return <p className="text-sm text-text-2">No notes yet.</p>
  return (
    <section aria-label="Notes" className="flex flex-col gap-3">
      <h3 className="font-semibold">Notes</h3>
      <ul className="flex flex-col gap-3">
        {data.notes.map((note) => (
          <li key={note.id} className="rounded-md border border-border bg-surface-2 px-3 py-2">
            <p className="text-sm text-text-2">
              {note.byName}
              {note.toName ? ` to ${firstName(note.toName)}` : ''} · {clock(note.at, timeZone)}
            </p>
            <p className="break-words">{note.text}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}

type Ref = { propertyId: string; date: string; exceptionId: string }

function Actions({
  data,
  reference,
  timeZone,
}: {
  data: FollowUp
  reference: Ref
  timeZone: string
}) {
  const queryClient = useQueryClient()
  const online = useOnline()
  const id = useId()
  const [text, setText] = useState('')
  const [tried, setTried] = useState(false)
  // One key per intended write: a retry of the same action with the same text after a failure
  // sends the same key; another action, or edited text, is a new write with a new key.
  const pending = useRef<{ intent: string; key: string } | null>(null)
  const keyFor = (intent: string) => {
    if (pending.current?.intent !== intent) pending.current = { intent, key: newId() }
    return pending.current.key
  }
  const act = useMutation({
    mutationFn: (run: () => Promise<FollowUp>) => run(),
    onError: (error) => toast.error(problemMessage(error)),
  })
  const saved = async (next: FollowUp, words: string) => {
    queryClient.setQueryData(orpc.exceptions.followUp.queryKey({ input: reference }), next)
    void queryClient.invalidateQueries({ queryKey: orpc.ownerReport.get.key() })
    pending.current = null
    toast.success(words)
  }
  const run = async (intent: string, call: (key: string) => Promise<FollowUp>, words: string) => {
    const key = keyFor(intent)
    const next = await act.mutateAsync(() => call(key)).catch(() => null)
    if (next) await saved(next, words)
    return next
  }
  const problem = text.trim().length < EXCEPTION_NOTE_MIN ? 'Write a few words.' : undefined
  const note = async (ask: boolean) => {
    setTried(true)
    if (problem) return
    const next = await run(
      `note:${ask}:${text.trim()}`,
      (idempotencyKey) =>
        api.exceptions.addNote({ ...reference, idempotencyKey, text: text.trim(), ask }),
      ask && data.gm ? `Note sent to ${data.gm.name}` : 'Note added',
    )
    if (next) {
      setText('')
      setTried(false)
    }
  }
  const disabled = !online || act.isPending
  return (
    <section
      aria-label="Follow up"
      className="flex flex-col gap-3 rounded-md border border-border bg-surface-2 p-4"
    >
      <TextArea
        id={id}
        label="Your note"
        value={text}
        onChange={setText}
        maxLength={EXCEPTION_NOTE_MAX}
        error={tried ? problem : undefined}
      />
      <div className="flex flex-wrap gap-2">
        {data.gm ? (
          <Button
            variant="primary"
            className="max-lg:h-11"
            disabled={disabled}
            loading={act.isPending}
            onClick={() => void note(true)}
          >
            Ask {firstName(data.gm.name)}
          </Button>
        ) : null}
        <Button
          variant={data.gm ? 'default' : 'primary'}
          className="max-lg:h-11"
          disabled={disabled}
          onClick={() => void note(false)}
        >
          Add note
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        {data.reviewed ? (
          <>
            <span className="text-sm text-text-2">
              {followUpWords(
                { state: 'reviewed', name: data.reviewed.byName, at: data.reviewed.at },
                timeZone,
              )}
            </span>
            <Button
              className="max-lg:h-11"
              disabled={disabled}
              onClick={() =>
                void run(
                  'reopen',
                  (idempotencyKey) => api.exceptions.reopen({ ...reference, idempotencyKey }),
                  'Reopened',
                )
              }
            >
              Reopen
            </Button>
          </>
        ) : (
          <Button
            className="max-lg:h-11"
            disabled={disabled}
            onClick={() =>
              void run(
                'reviewed',
                (idempotencyKey) => api.exceptions.markReviewed({ ...reference, idempotencyKey }),
                'Marked reviewed',
              )
            }
          >
            Mark reviewed
          </Button>
        )}
      </div>
      {!online ? (
        <p role="status" className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
          Needs a connection. Notes and Mark reviewed work again when you're back online.
        </p>
      ) : null}
    </section>
  )
}
