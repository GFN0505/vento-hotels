// Night audit (spec: docs/specs/stage-1-night-audit.md; design #15): a hotel page. With All hotels,
// the shared Pick a hotel panel with each hotel's night ("Business date 25 Nov · Not started",
// "Running · 40 of 85", "Closed 26 Nov 00:52 · Bola Ojo"). Opening it needs night_audit.run, or
// leakage.view to read it.
import { useQuery } from '@tanstack/react-query'
import type { Property } from '@vento/shared'
import { useEffect, useRef } from 'react'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { PageHeader } from '@/components/ui/page-header'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { AuditSkeleton } from './audit-skeleton'
import { HotelAudit } from './hotel-audit'
import { groupLines } from './run-model'

export type AuditSearch = {
  step?: 'no-shows' | 'post' | undefined
  page?: number | undefined
}
export type OnAuditSearch = (patch: Partial<AuditSearch>, options?: { push?: boolean }) => void

export function NightAuditPage({
  search,
  onSearch,
}: {
  search: AuditSearch
  onSearch: OnAuditSearch
}) {
  useScopedTitle('Night audit')
  const me = useMe()
  const { scope } = useProperty()
  // Another hotel: back to Checks and the first page of closes (the wizard remounts, so any sheet
  // over it closes; the shell moves focus to the h1 and announces the hotel).
  const hotelId = scope?.kind === 'hotel' ? scope.hotel.id : scope?.kind
  const seen = useRef(hotelId)
  useEffect(() => {
    if (seen.current === hotelId) return
    const had = seen.current
    seen.current = hotelId
    if (had) onSearch({ step: undefined, page: undefined })
  }, [hotelId, onSearch])
  if (me.isPending || !scope) return <AuditSkeleton />
  if (!me.can('night_audit.run') && !me.can('leakage.view')) {
    return (
      <NoAccess
        what="night audit"
        ask="Only the night auditor, a GM or finance can open night audit. Ask your GM."
      />
    )
  }
  if (scope.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Night audit" scope="pick" />
        <GroupPick />
      </div>
    )
  }
  return <HotelAudit key={scope.hotel.id} hotel={scope.hotel} search={search} onSearch={onSearch} />
}

const TONE = { blue: 'text-bl', rose: 'text-ro', slate: 'text-text-2' } as const

function GroupPick() {
  const group = useQuery({
    ...orpc.nightAudit.groupState.queryOptions({ input: {} }),
    refetchInterval: 10_000,
  })
  const byId = new Map((group.data?.hotels ?? []).map((h) => [h.propertyId, h]))
  const aside = (hotel: Property) => {
    const state = byId.get(hotel.id)
    if (!state) {
      return group.isPending ? (
        <span className="h-3 w-28 flex-none animate-pulse rounded-sm bg-surface-2" />
      ) : null
    }
    const lines = groupLines(state)
    return (
      <span className="flex max-w-1/2 flex-none flex-col items-end text-right text-sm">
        <span className={cn('num font-medium', TONE[lines.tone])}>{lines.now}</span>
        {lines.last ? <span className="num text-text-3">{lines.last}</span> : null}
      </span>
    )
  }
  return <PickHotel title="Night audit is per hotel. Pick a hotel." aside={aside} />
}
