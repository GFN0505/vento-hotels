// Hotels on a phone (spec: stage-6-analytics, "Phone"): a card per hotel with occupancy, RevPAR and
// revenue and their changes. The hotel's name is the button; it covers the card, so a tap anywhere
// on it chooses the hotel, while screen readers still read the figures as text.
import type { AnalyticsHotel, AnalyticsOverview } from '@vento/shared'
import { shortDay } from '@vento/shared'
import { ChevronRight } from 'lucide-react'
import { COLUMNS, PHONE } from './columns'
import { FigureValue } from './kpi-tiles'
import { change } from './model'
import { ChangeMark } from './states'

export function HotelCards({
  hotels,
  data,
  onOpen,
}: {
  hotels: readonly AnalyticsHotel[]
  data: AnalyticsOverview
  onOpen: (id: string) => void
}) {
  return (
    <ul className="an-hotel-cards">
      {hotels.map((hotel) => (
        <li key={hotel.id} className="an-hotel-card">
          <button type="button" className="an-hotel-card-name" onClick={() => onOpen(hotel.id)}>
            <span className="sr-only">Show </span>
            {hotel.name}
            {hotel.to !== data.period.to ? (
              <span className="an-faint"> · to {shortDay(hotel.to)}</span>
            ) : null}
            <ChevronRight aria-hidden="true" className="an-chevron" />
          </button>
          <dl>
            {COLUMNS.filter((c) => PHONE.has(c.key)).map((c) => {
              const figure = hotel[c.key]
              return (
                <div key={c.key}>
                  <dt>
                    {c.label}
                    {c.code ? <span className="an-th-code">{c.code}</span> : null}
                  </dt>
                  <dd className="num">
                    <FigureValue value={figure.value} kind={c.kind} compact={c.compact} />
                  </dd>
                  <dd>
                    <ChangeMark
                      change={change(figure.value, figure.compared, c.kind, data.comparison)}
                    />
                  </dd>
                </div>
              )
            })}
          </dl>
        </li>
      ))}
    </ul>
  )
}
