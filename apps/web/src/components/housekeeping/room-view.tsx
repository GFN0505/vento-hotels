// One room on the attendant's phone (design #12 HKRoom; spec: stage-2-attendant-rooms.md): what kind
// of clean it is, its checklist, and one big button at the bottom: Start, or "Room clean · send to
// inspection" once started. Do not disturb for an occupied room not started yet. Done opens the next
// room in her list. Report a fault (Stage 2 brick 7), Minibar used (brick 10, under the checklist)
// and Lost & found (brick 11, beside Report a fault, with what was found here today) work offline too.
import {
  Check,
  ChevronLeft,
  CircleCheck,
  DoorClosed,
  PackageSearch,
  Undo2,
  Wrench,
} from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import { usePageTitle } from '@/lib/title'
import { FoundHere } from '../lost-and-found/found-here'
import { shortName } from './board-model'
import { MinibarCard, type MinibarData } from './minibar-card'
import { cleanKind, minutesSince, nextRoom, roomLine, type ShownShiftRoom } from './my-rooms-model'
import { GuestMayBeIn, useNow } from './shift-parts'
import { finish, type useShift, useTicks } from './use-shift'

const ReportSheet = lazy(() =>
  import('../maintenance/report-sheet').then((m) => ({ default: m.ReportSheet })),
)
const LogSheet = lazy(() =>
  import('../lost-and-found/log-sheet').then((m) => ({ default: m.LogSheet })),
)

type Props = {
  room: ShownShiftRoom
  rooms: readonly ShownShiftRoom[]
  timeZone: string
  propertyId: string
  memberId: string | undefined
  // Brick 11: who logs found items here (absent without lost_found.log).
  finder?: string | undefined
  // Brick 10: the hotel's prices, and who posts them (absent without minibar.post).
  minibar?: { data: MinibarData; memberId: string } | undefined
  send: ReturnType<typeof useShift>
  onRoom: (assignmentId: string | undefined) => void
}

export function RoomView({
  room,
  rooms,
  timeZone,
  propertyId,
  memberId,
  finder,
  minibar,
  send,
  onRoom,
}: Props) {
  usePageTitle(`Room ${room.number}`)
  const now = useNow()
  const heading = useRef<HTMLHeadingElement>(null)
  const [asking, setAsking] = useState(false)
  const [reporting, setReporting] = useState(false)
  const [logging, setLogging] = useState(false)
  // A new room: start at its title, as on a new page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the room changes.
  useEffect(() => {
    heading.current?.focus()
    window.scrollTo({ top: 0 })
  }, [room.assignmentId])

  const started = room.group === 'cleaning'
  const done = room.group === 'done'
  const occupied = room.occupancy === 'stayover' || room.occupancy === 'due_out'
  const start = () => (room.occupancy === 'due_out' ? setAsking(true) : void send(room, 'start'))
  const markDone = async () => {
    if (!(await finish(send, room))) return
    onRoom(nextRoom(rooms, room.assignmentId)?.assignmentId)
  }

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 pb-24">
      <header className="flex items-center gap-2">
        <Button
          variant="ghost"
          size="icon"
          className="size-12 lg:size-12"
          aria-label="Back to my rooms"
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
            Room {room.number}
          </h1>
          <span className="text-sm text-text-2">{cleanKind(room)}</span>
        </div>
        {started && room.startedAt ? (
          <span className="num rounded-full bg-bl-bg px-2.5 py-1 text-[12px] font-semibold text-bl">
            {minutesSince(room.startedAt, now)}
          </span>
        ) : null}
        {room.saved ? (
          <span className="rounded-full bg-am-bg px-2 py-0.5 text-[11px] font-semibold text-am">
            Saved on this device
          </span>
        ) : null}
      </header>

      {done ? (
        <div className="flex items-start gap-3 rounded-lg border border-em/30 bg-em-bg p-4 text-em">
          <CircleCheck className="mt-0.5 size-5 flex-none" aria-hidden="true" />
          <div className="flex flex-col gap-0.5">
            <span className="font-semibold">
              Room {room.number} ·{' '}
              {room.status === 'inspected' ? 'inspected' : 'clean · waiting for inspection'}
            </span>
            <span className="text-sm">{roomLine(room, timeZone)}</span>
          </div>
        </div>
      ) : (
        <p className="rounded-md border border-border bg-surface px-4 py-3 text-text-2">
          {roomLine(room, timeZone)}
        </p>
      )}

      {room.sentBack && !done ? <SentBack room={room} timeZone={timeZone} /> : null}

      {done ? null : <Checklist room={room} live={started} />}

      {minibar ? (
        <MinibarCard
          key={room.assignmentId}
          room={room}
          minibar={minibar.data}
          propertyId={propertyId}
          memberId={minibar.memberId}
        />
      ) : null}

      {memberId || finder ? (
        <div className="flex gap-2">
          {memberId ? (
            <Button size="xl" className="h-14 grow" onClick={() => setReporting(true)}>
              <Wrench className="size-5" aria-hidden="true" />
              Report a fault
            </Button>
          ) : null}
          {finder ? (
            <Button size="xl" className="h-14 grow" onClick={() => setLogging(true)}>
              <PackageSearch className="size-5" aria-hidden="true" />
              Lost &amp; found
            </Button>
          ) : null}
        </div>
      ) : null}
      {finder ? (
        <FoundHere
          propertyId={propertyId}
          room={{ id: room.roomId, number: room.number }}
          memberId={finder}
          timeZone={timeZone}
        />
      ) : null}
      {logging && finder ? (
        <Suspense fallback={null}>
          <LogSheet
            propertyId={propertyId}
            memberId={finder}
            room={{ id: room.roomId, number: room.number }}
            onClose={() => setLogging(false)}
          />
        </Suspense>
      ) : null}
      {reporting && memberId ? (
        <Suspense fallback={null}>
          <ReportSheet
            propertyId={propertyId}
            memberId={memberId}
            room={{ id: room.roomId, number: room.number }}
            onClose={() => setReporting(false)}
          />
        </Suspense>
      ) : null}

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-surface px-4 pt-3 pb-[max(16px,env(safe-area-inset-bottom))] lg:sticky lg:-mx-8 lg:px-8">
        <div className="mx-auto flex max-w-xl gap-2">
          {done ? (
            <Button size="xl" className="h-14 grow" onClick={() => onRoom(undefined)}>
              Back to my rooms
            </Button>
          ) : started ? (
            <Button
              size="xl"
              variant="primary"
              className="h-14 grow text-[16px]"
              onClick={() => void markDone()}
            >
              Room clean · send to inspection
            </Button>
          ) : (
            <>
              {occupied && room.group !== 'dnd' ? (
                <Button size="xl" className="h-14" onClick={() => void send(room, 'dnd')}>
                  <DoorClosed className="size-4" aria-hidden="true" />
                  Do not disturb
                </Button>
              ) : null}
              <Button size="xl" variant="primary" className="h-14 grow text-[16px]" onClick={start}>
                {room.group === 'dnd'
                  ? 'Try again · Start'
                  : room.group === 'reclean'
                    ? 'Start again'
                    : 'Start'}
              </Button>
            </>
          )}
        </div>
      </div>
      <GuestMayBeIn
        room={asking ? room : undefined}
        onClose={() => setAsking(false)}
        onStart={() => {
          setAsking(false)
          void send(room, 'start', { guestMayBeIn: true })
        }}
      />
    </div>
  )
}

// What the inspection found (brick 4), on top while the room is cleaned again.
function SentBack({ room, timeZone }: { room: ShownShiftRoom; timeZone: string }) {
  const sent = room.sentBack
  if (!sent) return null
  const at = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(sent.at))
  return (
    <section
      aria-label="Sent back"
      className="flex items-start gap-3 rounded-lg border border-ro/30 bg-ro-bg p-4 text-ro"
    >
      <Undo2 className="mt-0.5 size-5 flex-none" aria-hidden="true" />
      <div className="flex min-w-0 flex-col gap-1">
        <span className="font-semibold">
          Sent back by {shortName(sent.by)} · {at}
          {sent.times > 1 ? ` · ${sent.times} times today` : ''}
        </span>
        {sent.items.length ? (
          <ul className="list-disc pl-5 text-sm">
            {sent.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : null}
        {sent.note ? <p className="text-sm">“{sent.note}”</p> : null}
      </div>
    </section>
  )
}

// The room type's list for this kind of clean. Ticks are for the attendant (kept on the phone) and
// only once started; before that it's a preview of the work.
function Checklist({ room, live }: { room: ShownShiftRoom; live: boolean }) {
  const { ticked, toggle } = useTicks(room.assignmentId)
  const items = room.checklist.items
  const count = ticked.filter((index) => index < items.length).length
  return (
    <section className="overflow-hidden rounded-lg border border-border bg-surface shadow-card">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h2 className="font-semibold">Checklist</h2>
        <span className="num text-sm text-text-2">
          {live ? `${count} of ${items.length}` : `${items.length} items`}
        </span>
      </div>
      {items.length === 0 ? (
        <p className="px-4 py-3 text-text-2">No checklist for this room type yet.</p>
      ) : (
        <ul>
          {items.map((item, index) => {
            const on = ticked.includes(index)
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: a checklist can repeat an item; its place is its identity.
              <li key={index} className="border-b border-border last:border-0">
                {live ? (
                  <label className="flex min-h-12 cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-surface-2">
                    <span className="relative grid size-6 flex-none place-items-center">
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => toggle(index)}
                        className="peer size-6 cursor-pointer appearance-none rounded-[6px] border border-input bg-surface checked:border-pri checked:bg-pri"
                      />
                      <Check
                        aria-hidden="true"
                        strokeWidth={3}
                        className="pointer-events-none absolute size-4 text-white opacity-0 peer-checked:opacity-100"
                      />
                    </span>
                    <span className={cn(on && 'text-text-2 line-through')}>{item}</span>
                  </label>
                ) : (
                  <span className="flex min-h-12 items-center gap-3 px-4 py-2.5 text-text-2">
                    <span
                      aria-hidden="true"
                      className="size-6 flex-none rounded-[6px] border border-border bg-surface-2"
                    />
                    {item}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
