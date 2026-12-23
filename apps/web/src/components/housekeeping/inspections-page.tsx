// Inspections (design #12 HKInspect; spec: docs/specs/stage-2-inspections.md): the rooms attendants
// marked done this shift, an arrival first, for a supervisor or GM to pass or send back; below, the
// rooms sent back and those inspected. Opening a room (?room=) shows its checklist (inspect-view.tsx).
// Pass and send back go through the outbox, so they work with no connection and show at once.
import { useQuery } from '@tanstack/react-query'
import type { Property } from '@vento/shared'
import { ChevronRight, ClipboardCheck } from 'lucide-react'
import { useMemo } from 'react'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOutbox } from '@/offline/outbox'
import { InspectView, Refused } from './inspect-view'
import {
  failWords,
  inspectionLine,
  type ShownInspection,
  withQueuedResults,
} from './inspections-model'
import { useInspect } from './use-inspect'

// Picks up rooms attendants finish while the supervisor walks the floors.
const REFRESH_MS = 15_000

type Props = {
  room: string | undefined
  onRoom: (assignmentId: string | undefined) => void
}

export function InspectionsPage(props: Props) {
  const me = useMe()
  const { scope } = useProperty()
  useScopedTitle('Inspections')
  if (me.isPending || !scope) return <ListSkeleton />
  if (!me.can('housekeeping.inspect')) {
    return (
      <NoAccess
        what="Inspections"
        ask="They're for housekeeping supervisors and GMs. Ask your GM if you need them."
      />
    )
  }
  if (scope.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Inspections" scope="pick" />
        <PickHotel title="Inspections are per hotel. Pick a hotel." />
      </div>
    )
  }
  return (
    <HotelInspections
      key={scope.hotel.id}
      hotel={scope.hotel}
      memberId={me.data?.member.id}
      {...props}
    />
  )
}

function HotelInspections({
  hotel,
  memberId,
  room,
  onRoom,
}: Props & { hotel: Property; memberId: string | undefined }) {
  const query = useQuery({
    ...orpc.housekeeping.inspections.queryOptions({ input: { propertyId: hotel.id } }),
    refetchInterval: REFRESH_MS,
  })
  const outbox = useOutbox()
  const inspector = query.data?.inspector
  const who = useMemo(
    () => (memberId && inspector ? { memberId, name: inspector.name } : undefined),
    [memberId, inspector],
  )
  const send = useInspect(hotel.id, who)
  const rooms = useMemo(
    () => (query.data ? withQueuedResults(query.data, outbox) : []),
    [query.data, outbox],
  )

  if (query.isPending) return <ListSkeleton />
  if (!query.data) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
        <PageHeader title="Inspections" />
        <div className="flex flex-col items-start gap-3 rounded-md border border-border bg-surface p-5">
          <p className="text-text-2">{problemMessage(query.error)}</p>
          <Button size="xl" onClick={() => query.refetch()}>
            Try again
          </Button>
        </div>
      </div>
    )
  }
  const timeZone = query.data.hotel.timeZone
  const open = room ? rooms.find((r) => r.assignmentId === room) : undefined
  if (open) {
    return (
      <InspectView
        key={open.assignmentId}
        room={open}
        rooms={rooms}
        timeZone={timeZone}
        send={send}
        onRoom={onRoom}
        memberId={memberId}
      />
    )
  }
  const waiting = rooms.filter((r) => r.section === 'to_inspect')
  const sentBack = rooms.filter((r) => r.section === 'sent_back')
  const inspected = rooms.filter((r) => r.section === 'inspected')
  const saved = rooms.filter((r) => r.saved).length
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-5">
      <PageHeader
        title={`Inspections · ${waiting.length}`}
        description={[
          hotel.name,
          `${waiting.length} to inspect`,
          inspected.length ? `${inspected.length} inspected` : null,
          saved ? `${saved} saved on this device` : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      />
      <Refused memberId={memberId} />
      {waiting.length === 0 ? (
        <EmptyState icon={ClipboardCheck} tone="brand">
          No rooms waiting for inspection at {hotel.name}. Rooms show here when an attendant taps
          Done.
        </EmptyState>
      ) : (
        <Section title="To inspect" count={waiting.length}>
          {waiting.map((r) => (
            <Row key={r.assignmentId} room={r} timeZone={timeZone} onOpen={onRoom} />
          ))}
        </Section>
      )}
      {sentBack.length ? (
        <Section title="Sent back" count={sentBack.length}>
          {sentBack.map((r) => (
            <Row key={r.assignmentId} room={r} timeZone={timeZone} onOpen={onRoom} />
          ))}
        </Section>
      ) : null}
      {inspected.length ? (
        <Section title="Inspected" count={inspected.length}>
          {inspected.map((r) => (
            <Row key={r.assignmentId} room={r} timeZone={timeZone} onOpen={onRoom} />
          ))}
        </Section>
      ) : null}
    </div>
  )
}

function Section({
  title,
  count,
  children,
}: {
  title: string
  count: number
  children: React.ReactNode
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h2 className="flex items-center gap-2 px-1 text-[11px] font-semibold tracking-[0.06em] text-text-3 uppercase">
        {title}
        <span className="num">· {count}</span>
      </h2>
      <ul className="flex flex-col gap-2">{children}</ul>
    </section>
  )
}

function Row({
  room,
  timeZone,
  onOpen,
}: {
  room: ShownInspection
  timeZone: string
  onOpen: (assignmentId: string) => void
}) {
  const quiet = room.section === 'inspected'
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(room.assignmentId)}
        className={cn(
          'flex min-h-16 w-full items-center gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-left shadow-card hover:bg-surface-2',
          quiet && 'shadow-none',
        )}
      >
        <span className="flex min-w-0 grow flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-2">
            <span className={cn('num font-semibold', quiet ? 'text-base' : 'text-lg')}>
              <span className="sr-only">Room </span>
              {room.number}
            </span>
            {room.section === 'to_inspect' && room.arrivalToday ? (
              <span className="text-[11px] font-bold tracking-[0.04em] text-ro uppercase">
                Rush
              </span>
            ) : null}
            {room.section === 'inspected' ? (
              <span className="rounded-full bg-em-bg px-2 py-0.5 text-[11px] font-semibold text-em">
                Inspected
              </span>
            ) : null}
            {room.own && room.section === 'to_inspect' ? (
              <span className="rounded-full bg-surface-3 px-2 py-0.5 text-[11px] font-semibold text-text-2">
                You cleaned it
              </span>
            ) : null}
            {room.saved ? (
              <span className="rounded-full bg-am-bg px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-am">
                Saved on this device
              </span>
            ) : null}
          </span>
          <span className="text-sm text-text-2">{inspectionLine(room, timeZone)}</span>
          {room.section === 'sent_back' && room.last ? (
            <span className="text-sm text-ro">{failWords(room.last)}</span>
          ) : null}
        </span>
        <ChevronRight className="size-5 flex-none text-text-3" aria-hidden="true" />
      </button>
    </li>
  )
}

function ListSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3" aria-busy="true">
      <span className="sr-only" role="status">
        Loading inspections
      </span>
      <span className="h-14 w-48 animate-pulse rounded-md bg-surface-2" aria-hidden="true" />
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className="h-16 animate-pulse rounded-lg bg-surface-2" aria-hidden="true" />
      ))}
    </div>
  )
}
