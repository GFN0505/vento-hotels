// Hotels (spec: stage-6-analytics, "Hotels"; rows as in design ExecHome): All hotels only, one row
// per hotel with the five figures and each change, sorted by revenue, the group's total last.
// Choosing a hotel moves the hotel switch to it, and the page then shows that hotel alone. A table
// on wider screens, cards on a phone.
import type { AnalyticsHotel, AnalyticsKpis, AnalyticsOverview } from '@vento/shared'
import { shortDay } from '@vento/shared'
import { ChevronRight } from 'lucide-react'
import { HotelMark } from '@/components/hotels/hotel-mark'
import { useProperty } from '@/components/shell/property-context'
import { COLUMNS } from './columns'
import { HotelCards } from './hotel-cards'
import { FigureValue } from './kpi-tiles'
import { change } from './model'
import { Bone, ChangeMark, Section } from './states'

export function HotelsSection({ data }: { data: AnalyticsOverview | undefined }) {
  const { select, properties } = useProperty()
  const hotels = data?.hotels
  const open = (id: string) => select(id, { moveFocus: true })
  return (
    <Section id="an-hotels" title="Hotels" hint="Choose a hotel to see it on its own.">
      {!data || !hotels ? (
        <div className="an-rows-bone" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <Bone key={i} width="100%" height={40} />
          ))}
        </div>
      ) : (
        <div className="an-table-wrap">
          <table className="an-table">
            <thead>
              <tr>
                <th scope="col">Hotel</th>
                {COLUMNS.map((c) => (
                  <th key={c.key} scope="col">
                    {c.label}
                    {c.code ? <span className="an-th-code">{c.code}</span> : null}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {hotels.map((hotel) => (
                <HotelRow
                  key={hotel.id}
                  hotel={hotel}
                  data={data}
                  mark={properties.find((p) => p.id === hotel.id)}
                  onOpen={() => open(hotel.id)}
                />
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">All hotels</th>
                <Figures kpis={data.kpis} data={data} />
              </tr>
            </tfoot>
          </table>
          <HotelCards hotels={hotels} data={data} onOpen={open} />
        </div>
      )}
    </Section>
  )
}

function HotelRow({
  hotel,
  data,
  mark,
  onOpen,
}: {
  hotel: AnalyticsHotel
  data: AnalyticsOverview
  mark: Parameters<typeof HotelMark>[0]['hotel'] | undefined
  onOpen: () => void
}) {
  const behind = hotel.to !== data.period.to
  return (
    <tr>
      <th scope="row">
        <button type="button" className="an-hotel" onClick={onOpen}>
          {mark ? <HotelMark hotel={mark} size="sm" /> : null}
          <span className="an-hotel-name">
            <span className="sr-only">Show </span>
            {hotel.name}
            {behind ? <span className="an-faint"> · to {shortDay(hotel.to)}</span> : null}
          </span>
          <ChevronRight aria-hidden="true" className="an-chevron" />
        </button>
      </th>
      <Figures kpis={hotel} data={data} />
    </tr>
  )
}

function Figures({ kpis, data }: { kpis: AnalyticsKpis; data: AnalyticsOverview }) {
  return (
    <>
      {COLUMNS.map((c) => {
        const figure = kpis[c.key]
        return (
          <td key={c.key}>
            <span className="an-cell num">
              <FigureValue value={figure.value} kind={c.kind} compact={c.compact} />
            </span>
            <ChangeMark change={change(figure.value, figure.compared, c.kind, data.comparison)} />
          </td>
        )
      })}
    </>
  )
}
