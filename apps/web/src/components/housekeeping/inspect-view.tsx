// One room to inspect (design #12 HKInspect; spec: stage-2-inspections.md): who cleaned it and when,
// the room type's checklist with Pass (the default) or Fail on each item, a note for the attendant
// once something fails, and one big button that says what happens: "Pass · 502 inspected" or "Send
// back to Blessing · 2 items". The next room to inspect opens after it.
import { AlertTriangle, ChevronLeft, CircleCheck, Undo2, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import { usePageTitle } from '@/lib/title'
import { useOnline } from '@/offline/connection'
import { dismiss, useOutbox } from '@/offline/outbox'
import { toastSavedOffline } from '@/offline/saved-toast'
import { shortName } from './board-model'
import {
  failWords,
  inspectionLine,
  nextToInspect,
  type ShownInspection,
  toInspect,
} from './inspections-model'
import type { useInspect } from './use-inspect'

type Props = {
  room: ShownInspection
  rooms: readonly ShownInspection[]
  timeZone: string
  send: ReturnType<typeof useInspect>
  onRoom: (assignmentId: string | undefined) => void
  memberId: string | undefined
}

const NOTE_MAX = 300

export function InspectView({ room, rooms, timeZone, send, onRoom, memberId }: Props) {
  usePageTitle(`Inspect ${room.number}`)
  const heading = useRef<HTMLHeadingElement>(null)
  const [failed, setFailed] = useState<number[]>([])
  const [note, setNote] = useState('')
  // A new room: start at its title, as on a new page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the room changes.
  useEffect(() => {
    heading.current?.focus()
    window.scrollTo({ top: 0 })
  }, [room.assignmentId])

  const waiting = toInspect(rooms)
  const place = waiting.findIndex((r) => r.assignmentId === room.assignmentId)
  const first = room.attendant.name.split(' ')[0] ?? room.attendant.name
  const open = room.section === 'to_inspect' && !room.own
  const online = useOnline()
  const items = room.checklist.items
  // Only items still on the list count (it can change while the room is open).
  const failedNow = failed.filter((index) => index < items.length)
  // A room type with no checklist can be sent back with a note alone.
  const sendingBack = failedNow.length > 0 || (items.length === 0 && note.trim().length > 0)

  const decide = async () => {
    const result = sendingBack ? 'fail' : 'pass'
    const list = [...failedNow].sort((a, b) => a - b).map((index) => items[index] as string)
    if (!(await send(room, result, { items: list, note }))) return
    const said =
      result === 'pass' ? `${room.number} inspected` : `${room.number} sent back to ${first}`
    // Offline it waits on the device: say so rather than promise the desk sees it now.
    if (online) toast.success(said)
    else toastSavedOffline(`${said} · saved on this device`)
    onRoom(nextToInspect(rooms, room.assignmentId)?.assignmentId)
  }

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 pb-32">
      <header className="flex items-center gap-2">
        <Button
          variant="ghost"
          size="icon"
          className="size-12"
          aria-label="Back to inspections"
          onClick={() => onRoom(undefined)}
        >
          <ChevronLeft className="size-5" aria-hidden="true" />
        </Button>
        <div className="flex min-w-0 grow flex-col">
          <h1
            ref={heading}
            tabIndex={-1}
            className="num text-[22px] leading-tight font-semibold focus:outline-none"
          >
            Inspect {room.number}
          </h1>
          <span className="text-sm text-text-2">{inspectionLine(room, timeZone)}</span>
        </div>
        {open && place >= 0 ? (
          <span className="num text-sm whitespace-nowrap text-text-2">
            {place + 1} of {waiting.length}
          </span>
        ) : null}
      </header>

      {/* A result refused while working through rooms shows here too, not only on the list. */}
      <Refused memberId={memberId} />
      <Standing room={room} timeZone={timeZone} first={first} />

      {open ? (
        <>
          <section className="overflow-hidden rounded-lg border border-border bg-surface shadow-card">
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <h2 className="font-semibold">
                {room.checklist.kind === 'stayover' ? 'Stayover checklist' : 'Departure checklist'}
              </h2>
              <span className="num text-sm text-text-2">
                {failedNow.length ? `${failedNow.length} failed` : `${items.length} items`}
              </span>
            </div>
            <ul>
              {items.map((item, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a checklist can repeat an item; its place is its identity.
                <li key={index} className="border-b border-border last:border-0">
                  <ItemCheck
                    label={item}
                    failed={failed.includes(index)}
                    onChange={(fail) =>
                      setFailed((now) => (fail ? [...now, index] : now.filter((n) => n !== index)))
                    }
                  />
                </li>
              ))}
            </ul>
          </section>
          {sendingBack || items.length === 0 ? (
            <NoteField first={first} value={note} onChange={setNote} />
          ) : null}
        </>
      ) : null}

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-surface px-4 pt-3 pb-[max(16px,env(safe-area-inset-bottom))] lg:sticky lg:-mx-8 lg:px-8">
        <div className="mx-auto flex max-w-xl flex-col gap-2">
          {open ? (
            <>
              <Button
                size="xl"
                variant="primary"
                className="h-14 w-full text-[16px]"
                onClick={() => void decide()}
              >
                {sendingBack
                  ? `Send back to ${first}${failedNow.length ? ` · ${failedNow.length === 1 ? '1 item' : `${failedNow.length} items`}` : ''}`
                  : `Pass · ${room.number} inspected`}
              </Button>
              <span className="text-center text-sm text-text-2">
                {sendingBack
                  ? `${first} gets it at the top of My rooms. ${room.number} goes back to dirty.`
                  : online
                    ? `The desk sees ${room.number} ready at once.`
                    : "Saved on this device. The desk sees it when you're back online."}
              </span>
            </>
          ) : (
            <Button size="xl" className="h-14 w-full" onClick={() => onRoom(undefined)}>
              Back to inspections
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

// Where the room stands when it isn't waiting for this inspector: inspected, sent back, or cleaned by
// them. A room sent back before says what was wrong last time.
function Standing({
  room,
  timeZone,
  first,
}: {
  room: ShownInspection
  timeZone: string
  first: string
}) {
  if (room.section === 'inspected') {
    return (
      <div className="flex items-start gap-3 rounded-lg border border-em/30 bg-em-bg p-4 text-em">
        <CircleCheck className="mt-0.5 size-5 flex-none" aria-hidden="true" />
        <span className="font-semibold">
          {room.number} inspected
          {room.last ? ` by ${shortName(room.last.by)}` : ''}
          {room.saved ? ' · saved on this device' : ''}
        </span>
      </div>
    )
  }
  if (room.section === 'sent_back') {
    return (
      <div className="flex items-start gap-3 rounded-lg border border-ro/30 bg-ro-bg p-4 text-ro">
        <Undo2 className="mt-0.5 size-5 flex-none" aria-hidden="true" />
        <div className="flex flex-col gap-0.5">
          <span className="font-semibold">
            Sent back to {first}
            {room.saved ? ' · saved on this device' : ''}
          </span>
          {room.last ? <span className="text-sm">{failWords(room.last)}</span> : null}
          <span className="text-sm">It comes back here when {first} taps Done.</span>
        </div>
      </div>
    )
  }
  if (room.own) {
    return (
      <p className="flex items-start gap-3 rounded-lg bg-am-bg p-4 text-am">
        <AlertTriangle className="mt-0.5 size-5 flex-none" aria-hidden="true" />
        You cleaned {room.number}. Another supervisor or the GM inspects it.
      </p>
    )
  }
  if (room.fails && room.last) {
    return (
      <p className="rounded-md border border-border bg-surface px-4 py-3 text-sm text-text-2">
        Sent back {room.fails === 1 ? 'once' : `${room.fails} times`} today. Last time:{' '}
        {failWords(room.last)} ({timeOf(room.last.at, timeZone)})
      </p>
    )
  }
  return null
}

const timeOf = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).format(
    new Date(iso),
  )

// One checklist item: Pass or Fail, as two real radios so arrows and screen readers work.
function ItemCheck({
  label,
  failed,
  onChange,
}: {
  label: string
  failed: boolean
  onChange: (failed: boolean) => void
}) {
  const name = useId()
  const choice = (value: 'pass' | 'fail') => {
    const on = (value === 'fail') === failed
    return (
      <label
        className={cn(
          'relative flex h-12 min-w-16 cursor-pointer items-center justify-center rounded-[6px] px-3 font-medium text-text-2 lg:h-9',
          'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring',
          on && value === 'pass' && 'bg-surface text-em shadow-card ring-1 ring-em/30',
          on && value === 'fail' && 'bg-surface text-ro shadow-card ring-1 ring-ro/30',
        )}
      >
        <input
          type="radio"
          name={name}
          className="absolute inset-0 cursor-pointer opacity-0"
          checked={on}
          onChange={() => onChange(value === 'fail')}
        />
        {value === 'pass' ? 'Pass' : 'Fail'}
      </label>
    )
  }
  return (
    <fieldset
      className={cn(
        'flex min-h-14 items-center justify-between gap-3 px-4 py-2',
        failed && 'bg-ro-bg',
      )}
    >
      <legend className="float-left min-w-0 grow pr-2 font-medium">{label}</legend>
      <div className="flex flex-none rounded-sm border border-input bg-surface-2 p-0.5">
        {choice('pass')}
        {choice('fail')}
      </div>
    </fieldset>
  )
}

function NoteField({
  first,
  value,
  onChange,
}: {
  first: string
  value: string
  onChange: (value: string) => void
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-text-2">
        Note for {first} <span className="font-normal text-text-3">(optional)</span>
      </label>
      <textarea
        id={id}
        rows={2}
        maxLength={NOTE_MAX}
        value={value}
        placeholder="Hair in shower drain. Bath mat missing."
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          'w-full rounded-sm border border-input bg-surface px-2.5 py-2 text-[16px] leading-relaxed lg:text-base',
          'focus:border-ring focus:ring-3 focus:ring-pri-line focus-visible:outline-none',
        )}
      />
    </div>
  )
}

// A pass or fail the server refused (someone else got there first): said in its words, until read.
export function Refused({ memberId }: { memberId: string | undefined }) {
  const refused = useOutbox().filter(
    (item) =>
      item.kind === 'housekeeping.inspect' &&
      item.state === 'attention' &&
      item.memberId === memberId,
  )
  if (!refused.length) return null
  return (
    <ul className="flex flex-col gap-2">
      {refused.map((item) => (
        <li
          key={item.input.idempotencyKey}
          className="flex items-start gap-3 rounded-md bg-am-bg px-3.5 py-3 text-am"
        >
          <AlertTriangle className="mt-0.5 size-4 flex-none" aria-hidden="true" />
          <span className="grow text-sm">{item.message ?? `${item.label}: not saved.`}</span>
          <button
            type="button"
            onClick={() => void dismiss(item.input.idempotencyKey)}
            className="-m-2 grid size-12 flex-none place-items-center rounded-sm hover:bg-surface/40"
            aria-label="Dismiss"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  )
}
