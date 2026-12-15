// The list under the segments: a search box (guest, booking, amount, reference or sender) where it
// helps, the segment's rows from the server 50 a page, and its empty states.
import type { MatchingSummary } from '@vento/shared'
import { Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ImportsList } from './imports-list'
import { LinesList } from './lines-list'
import { MatchedList } from './matched-list'
import type { Opened } from './matching-page'
import { MoneyOutList } from './money-out-list'
import { PaymentsList } from './payments-list'
import type { MatchingSearch, Segment } from './search'
import { SetAsideList } from './set-aside-list'

export type ListProps = {
  propertyId: string
  summary: MatchingSummary
  search: MatchingSearch
  onSearch: (patch: MatchingSearch) => void
  onOpen: (opened: Opened) => void
}

export function SegmentList(props: ListProps & { segment: Segment }) {
  const { segment, search, onSearch } = props
  const searchable =
    segment === 'lines' ||
    segment === 'money_out' ||
    segment === 'payments' ||
    segment === 'matched'
  return (
    <section aria-label="Matching" className="flex flex-col gap-3">
      {searchable ? (
        <SearchBox
          key={segment}
          value={search.q}
          onChange={(q) => onSearch({ q, page: undefined })}
        />
      ) : null}
      {segment === 'lines' ? <LinesList {...props} /> : null}
      {segment === 'money_out' ? <MoneyOutList {...props} /> : null}
      {segment === 'payments' ? <PaymentsList {...props} /> : null}
      {segment === 'matched' ? <MatchedList {...props} /> : null}
      {segment === 'set_aside' ? <SetAsideList {...props} /> : null}
      {segment === 'imports' ? <ImportsList {...props} /> : null}
    </section>
  )
}

function SearchBox({
  value,
  onChange,
}: {
  value: string | undefined
  onChange: (q: string | undefined) => void
}) {
  const [text, setText] = useState(value ?? '')
  useEffect(() => {
    const timer = setTimeout(() => {
      const q = text.trim() || undefined
      if (q !== value) onChange(q)
    }, 300)
    return () => clearTimeout(timer)
  }, [text, value, onChange])
  return (
    <label className="relative flex min-w-0 grow basis-56 items-center sm:max-w-xs">
      <span className="sr-only">Search by guest, booking, amount, reference or sender</span>
      <Search
        className="pointer-events-none absolute left-2.5 size-4 text-text-3"
        aria-hidden="true"
      />
      <input
        type="search"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder="Search guest, amount or reference"
        className="h-11 w-full rounded-sm border border-input bg-surface pr-2.5 pl-8 text-[16px] text-text placeholder:text-text-3 focus:border-ring focus:ring-3 focus:ring-pri-line focus-visible:outline-none lg:h-8 lg:text-base"
      />
    </label>
  )
}
