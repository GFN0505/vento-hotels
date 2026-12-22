// The owner's hotels today (spec: stage-5-role-homes-polish.md, owner on All hotels): one card per
// hotel with arrivals and departures as progress, in house, rooms out of order and whether
// yesterday closed. Choosing a card narrows Home to that hotel. From `home.group`, the read the
// exceptions strip shares; lazy-loaded with its own stylesheet.
import { useQuery } from '@tanstack/react-query'
import { addDays, formatRateDate, type HomeHotelDay } from '@vento/shared'
import { RotateCw } from 'lucide-react'
import { plural } from '@/components/home/figures-model'
import { Button } from '@/components/ui/button'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import './role-home.css'

export function GroupDays({ onOpen }: { onOpen: (hotelId: string) => void }) {
  const query = useQuery(orpc.home.group.queryOptions())
  const days = query.data?.days
  return (
    <section
      className="rh"
      aria-labelledby="group-days-heading"
      aria-busy={days ? undefined : true}
    >
      <div className="rh-head">
        <h2 id="group-days-heading" className="rh-title">
          Each hotel today
        </h2>
        <p className="rh-basis">Every hotel on its own business date</p>
      </div>
      {query.isError && !days ? (
        <div role="alert" className="rh-card rh-failed">
          <p>We couldn't load your hotels' day.</p>
          <Button variant="default" size="lg" onClick={() => void query.refetch()}>
            <RotateCw className="size-4" aria-hidden="true" />
            Try again
          </Button>
        </div>
      ) : days ? (
        <ul className="rh-days rh-list">
          {days.map((day) => (
            <li key={day.hotel.id}>
              <DayCard day={day} onOpen={onOpen} />
            </li>
          ))}
        </ul>
      ) : (
        <div className="rh-days">
          <div className="rh-skeleton is-small" aria-hidden="true" />
          <div className="rh-skeleton is-small" aria-hidden="true" />
        </div>
      )}
    </section>
  )
}

function Flow({
  label,
  done,
  of,
  rest,
}: {
  label: string
  done: number
  of: number
  rest: string
}) {
  const percent = of > 0 ? Math.round((done / of) * 100) : 0
  return (
    <span className="rh-flow">
      <span className="rh-flow-line">
        <span>{label}</span>
        <strong>{of}</strong>
      </span>
      <span
        className="rh-bar is-thin"
        role="progressbar"
        aria-label={`${label}: ${rest}`}
        aria-valuemin={0}
        aria-valuemax={of}
        aria-valuenow={done}
      >
        <span style={{ width: `${percent}%` }} />
      </span>
      <span className="rh-flow-line">{rest}</span>
    </span>
  )
}

function DayCard({ day, onOpen }: { day: HomeHotelDay; onOpen: (hotelId: string) => void }) {
  const yesterday = addDays(day.hotel.businessDate, -1)
  const closed = day.lastClosed !== null && day.lastClosed >= yesterday
  return (
    <button type="button" className="rh-card rh-day" onClick={() => onOpen(day.hotel.id)}>
      <span className="rh-day-head">
        <span className="rh-day-name">{day.hotel.name}</span>
        <span className="rh-day-date">{formatRateDate(day.hotel.businessDate, false)}</span>
      </span>
      <span className="rh-day-flows">
        <Flow
          label="Arrivals"
          done={day.arrivals.checkedIn}
          of={day.arrivals.total}
          rest={`${day.arrivals.checkedIn} in · ${day.arrivals.toCome} to come`}
        />
        <Flow
          label="Departures"
          done={day.departures.checkedOut}
          of={day.departures.total}
          rest={`${day.departures.checkedOut} out · ${day.departures.due} due`}
        />
      </span>
      <span className="rh-day-facts">
        <span>{plural(day.inHouse.rooms, 'room')} in house</span>
        <span className={cn(day.outOfOrder > 0 && 'is-amber')}>{day.outOfOrder} out of order</span>
        <span className={cn(!closed && 'is-amber')}>
          {day.lastClosed
            ? closed
              ? `Closed ${formatRateDate(day.lastClosed, false)}`
              : `Last closed ${formatRateDate(day.lastClosed, false)}`
            : 'No day closed yet'}
        </span>
      </span>
    </button>
  )
}
