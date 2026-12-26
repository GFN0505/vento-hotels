// Settings › Housekeeping (spec: stage-2-assign-rooms.md): room credits per room type, the workload
// of one clean, for the selected hotel. Each row saves on its own; a change applies to rooms assigned
// from then on. Brick 3 adds each type's checklists (checklists-card.tsx), brick 8 the hotel's room
// check times (check-times-card.tsx), brick 10 the minibar price list (minibar-prices-card.tsx).

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CREDIT_OPTIONS, type Credits, type Property, type RoomCredits } from '@vento/shared'
import { BedDouble } from 'lucide-react'
import { useId } from 'react'
import { toast } from 'sonner'
import { RowsSkeleton } from '@/components/settings/load-states'
import { useSettingsOffline } from '@/components/settings/offline-note'
import { PageNote } from '@/components/shell/page-link'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { RetentionCard } from '../lost-and-found/retention-card'
import { CheckTimesCard } from '../room-checks/check-times-card'
import { ChecklistsCard } from './checklists-card'
import { MinibarPricesCard } from './minibar-prices-card'

export function HousekeepingSettingsPage() {
  useScopedTitle('Housekeeping')
  const me = useMe()
  const { scope } = useProperty()
  if (me.isPending || !scope) return <RowsSkeleton rows={4} label="Loading room credits" />
  if (!(me.can('housekeeping.assign') || me.can('rooms.setup'))) {
    return (
      <NoAccess
        what="housekeeping settings"
        ask="Only a housekeeping supervisor or GM can set room credits."
      />
    )
  }
  if (scope.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Housekeeping" scope="pick" />
        <PickHotel title="Room credits are set per hotel. Pick a hotel." />
      </div>
    )
  }
  return <HotelCredits key={scope.hotel.id} hotel={scope.hotel} />
}

function HotelCredits({ hotel }: { hotel: Property }) {
  useSettingsOffline()
  const online = useOnline()
  const query = useQuery(
    orpc.housekeeping.credits.queryOptions({ input: { propertyId: hotel.id } }),
  )
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Housekeeping"
        description={`${hotel.name} · room credits and checklists per room type, room check times, minibar prices and how long found items are kept`}
      />
      <Card>
        <div className="border-b border-border px-4 py-3.5">
          <h2 className="font-semibold">Room credits</h2>
          <p className="text-sm text-text-2">
            The board adds them up per attendant. A change applies to rooms assigned from now on.
          </p>
        </div>
        {query.isPending ? (
          <RowsSkeleton rows={4} label="Loading room credits" />
        ) : !query.data ? (
          <div className="flex flex-wrap items-center gap-3 px-4 py-4">
            <span className="grow text-text-2">
              {query.error ? problemMessage(query.error) : "Room credits didn't load."}
            </span>
            <Button className="max-lg:h-11" onClick={() => query.refetch()}>
              Try again
            </Button>
          </div>
        ) : query.data.roomTypes.length === 0 ? (
          <EmptyState icon={BedDouble} tone="brand">
            No room types at {hotel.name} yet.{' '}
            <PageNote
              page="rooms"
              text="Set them up in Rates & channels › Rooms."
              ask="Ask your GM to set up rooms."
            />
          </EmptyState>
        ) : (
          <ul>
            {query.data.roomTypes.map((type) => (
              <CreditRow key={type.id} data={query.data} type={type} />
            ))}
          </ul>
        )}
      </Card>
      {query.data && query.data.roomTypes.length ? <ChecklistsCard data={query.data} /> : null}
      <CheckTimesCard propertyId={hotel.id} />
      <MinibarPricesCard propertyId={hotel.id} />
      <RetentionCard online={online} />
    </div>
  )
}

function CreditRow({ data, type }: { data: RoomCredits; type: RoomCredits['roomTypes'][number] }) {
  const id = useId()
  const online = useOnline()
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (credits: Credits) =>
      api.housekeeping.setCredits({ propertyId: data.hotel.id, roomTypeId: type.id, credits }),
    onSuccess: (saved) => {
      toast.success(`${type.name}: ${saved.credits} credits`)
      void queryClient.invalidateQueries({ queryKey: orpc.housekeeping.key() })
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  return (
    <li className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 last:border-0">
      <span className="flex min-w-0 grow flex-col">
        <label htmlFor={id} className="font-medium">
          {type.name}
        </label>
        <span className="num text-sm text-text-3">
          {type.code} · {type.rooms === 1 ? '1 room' : `${type.rooms} rooms`}
        </span>
      </span>
      <select
        id={id}
        value={save.isPending && save.variables ? save.variables : type.credits}
        disabled={!data.canEdit || !online || save.isPending}
        onChange={(event) => save.mutate(event.target.value as Credits)}
        className="num h-11 w-28 rounded-sm border border-input bg-surface px-2.5 text-[16px] text-text focus:border-ring focus-visible:outline-none focus:ring-3 focus:ring-pri-line disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-text-2 lg:h-9 lg:text-[15px]"
      >
        {CREDIT_OPTIONS.map((option) => (
          <option key={option} value={option}>
            {option} {option === '1.0' ? 'credit' : 'credits'}
          </option>
        ))}
      </select>
    </li>
  )
}
