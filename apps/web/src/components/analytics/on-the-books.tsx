// On the books (spec: stage-6-analytics, "On the books"): confirmed and in-house room nights from
// tonight for the next 30 and 90 nights, against the same time last year once a year of closes has
// kept the books, and a bar per night for the next 90 with weekends shaded. Its own request, so it
// loads and fails on its own; it doesn't follow the period picker.
import { useQuery } from '@tanstack/react-query'
import { type AnalyticsOnTheBooks, dec, shortDay } from '@vento/shared'
import { orpc } from '@/lib/api'
import { keepWithinHotel } from '@/lib/scope'
import { BooksNights } from './books-nights'
import { compactNaira, count, fullNaira, keptLine, wholeNaira, wholePercent } from './model'
import { Bone, Section, SectionError } from './states'

type Window = AnalyticsOnTheBooks['windows'][number]

export function OnTheBooks({ propertyId }: { propertyId: string | null }) {
  const query = useQuery({
    ...orpc.analytics.onTheBooks.queryOptions({ input: { propertyId } }),
    placeholderData: keepWithinHotel(propertyId ?? undefined),
  })
  const data = query.data
  return (
    <Section
      id="an-books"
      title="On the books"
      hint={data ? `From tonight, ${shortDay(data.from)}` : 'From tonight'}
    >
      {query.isError && !data ? (
        <SectionError
          what="on the books"
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : !data ? (
        <div className="an-books" aria-hidden="true">
          <Bone width="100%" height={120} />
          <Bone width="100%" height={120} />
        </div>
      ) : !data.hasHotels ? (
        <p className="an-quiet">
          No hotel is live yet. On the books starts after the first night audit.
        </p>
      ) : (
        <>
          <div className="an-books">
            {data.windows.map((w) => (
              <BooksWindow key={w.nights} window={w} />
            ))}
          </div>
          {data.windows.some((w) => w.lastYear) ? null : (
            <p className="an-quiet">{keptLine(data.keptFrom)}</p>
          )}
          <BooksNights nightly={data.nightly} />
        </>
      )}
    </Section>
  )
}

function BooksWindow({ window: w }: { window: Window }) {
  const last = w.lastYear
  // Whole points ahead of (or behind) the same nights last year.
  const ahead =
    last && w.occupancy !== null && last.occupancy !== null
      ? dec(w.occupancy).minus(last.occupancy).toDecimalPlaces(0)
      : null
  return (
    <article className="an-book">
      <h3>Next {w.nights} nights</h3>
      <p className="an-book-figure num">
        {wholePercent(w.occupancy)}
        <span>occupancy</span>
      </p>
      <p className="an-book-line num">
        {count(w.booked)} room nights
        {' · '}
        <span aria-hidden="true">{compactNaira(w.roomRevenue)}</span>
        <span className="sr-only">{fullNaira(w.roomRevenue)}</span>
        {w.adr ? ` · average price ${wholeNaira(w.adr)}` : ''}
      </p>
      {last ? (
        <p className="an-book-last num">
          Same time last year: {wholePercent(last.occupancy)} ·{' '}
          <span aria-hidden="true">{compactNaira(last.roomRevenue)}</span>
          <span className="sr-only">{fullNaira(last.roomRevenue)}</span>
          {ahead && !ahead.isZero()
            ? ` · ${ahead.abs().toString()} pts ${ahead.isPositive() ? 'ahead' : 'behind'}`
            : ''}
        </p>
      ) : null}
    </article>
  )
}
