// Mapping (spec flow 2): per channel, each room type × rate plan (not corporate-only) with a
// switch and, for Channex, the provider's room type and rate plan picked from the lists Channex
// returned at Connect (Demo channels fills them in). Archived ones show "Archived · not sent".
// Save mapping queues a full resync. Refresh from Channex picks up a channel, room type or rate
// plan added there since; it waits for unsaved rows, which a new list would clear.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type ChannelSettings, mappedRowCount } from '@vento/shared'
import { RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { SelectField } from '@/components/ui/select-field'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { refreshWords } from './format'

type Row = {
  channelId: string
  roomTypeId: string
  ratePlanId: string
  on: boolean
  providerRoomTypeId: string | null
  providerRatePlanId: string | null
}

const keyOf = (r: Pick<Row, 'channelId' | 'roomTypeId' | 'ratePlanId'>) =>
  `${r.channelId}:${r.roomTypeId}:${r.ratePlanId}`

type Props = { settings: ChannelSettings; canWrite: boolean }

export function MappingCard({ settings, canWrite }: Props) {
  const queryClient = useQueryClient()
  const connection = settings.connection
  const saved = useMemo(
    () => new Map(settings.mapping.map((row) => [keyOf(row), row])),
    [settings.mapping],
  )
  const [rows, setRows] = useState<Map<string, Row>>(() => new Map(saved))
  const save = useMutation(
    orpc.channels.saveMapping.mutationOptions({
      onSuccess: (next) => {
        queryClient.setQueryData(
          orpc.channels.settings.queryKey({ input: { propertyId: next.propertyId } }),
          next,
        )
        void queryClient.invalidateQueries({ queryKey: orpc.channels.status.key() })
        void queryClient.invalidateQueries({ queryKey: orpc.channels.log.key() })
        toast.success('Mapping saved. Sending everything to your channels.')
      },
      onError: (error) => toast.error(problemMessage(error)),
    }),
  )
  const refresh = useMutation(
    orpc.channels.refresh.mutationOptions({
      onSuccess: (next) => {
        if (connection && next.connection) toast.success(refreshWords(connection, next.connection))
        queryClient.setQueryData(
          orpc.channels.settings.queryKey({ input: { propertyId: next.propertyId } }),
          next,
        )
      },
      onError: (error) => toast.error(problemMessage(error)),
    }),
  )
  if (!connection) return null
  const channex = connection.provider === 'channex'
  const rowOf = (channelId: string, roomTypeId: string, ratePlanId: string): Row =>
    rows.get(keyOf({ channelId, roomTypeId, ratePlanId })) ?? {
      channelId,
      roomTypeId,
      ratePlanId,
      on: false,
      providerRoomTypeId: null,
      providerRatePlanId: null,
    }
  const change = (row: Row, patch: Partial<Row>) =>
    setRows((current) => new Map(current).set(keyOf(row), { ...row, ...patch }))
  const changed = [...rows.values()].filter((row) => {
    const before = saved.get(keyOf(row))
    return (
      (before?.on ?? false) !== row.on ||
      (before?.providerRoomTypeId ?? null) !== row.providerRoomTypeId ||
      (before?.providerRatePlanId ?? null) !== row.providerRatePlanId
    )
  })
  // Archived ones show only where a saved row names them.
  const pairs = settings.roomTypes.flatMap((type) =>
    settings.ratePlans
      .filter(
        (plan) =>
          (!type.archived && !plan.archived) ||
          settings.mapping.some((m) => m.roomTypeId === type.id && m.ratePlanId === plan.id),
      )
      .map((plan) => ({ type, plan })),
  )
  const sent = mappedRowCount(settings.mapping)

  const refreshButton = channex ? (
    <Button
      className="max-lg:h-11"
      loading={refresh.isPending}
      disabled={!canWrite || save.isPending || changed.length > 0}
      onClick={() => refresh.mutate({ propertyId: settings.propertyId })}
    >
      <RefreshCw className="size-4" aria-hidden="true" />
      Refresh from Channex
    </Button>
  ) : null

  if (connection.channels.length === 0) {
    return (
      <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-text-2">
          Channex reports no channels for this property yet. Ask the Vento team to connect
          Booking.com, Expedia or Airbnb in Channex, then refresh here.
        </p>
        {refreshButton}
      </Card>
    )
  }

  return (
    <Card className="flex flex-col gap-5 p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-md font-semibold">What each channel gets</h2>
          <p className="text-sm text-text-2">
            {sent === 0
              ? 'Nothing is sent yet. Map a room type to a channel.'
              : 'Ticked rows are sent: availability, the all-in price and restrictions. Unticked ones never are.'}
            {channex && changed.length > 0 ? ' Save your changes before refreshing.' : ''}
          </p>
        </div>
        {refreshButton}
      </div>
      {connection.channels.map((channel) => (
        <section
          key={channel.id}
          aria-labelledby={`channel-${channel.id}`}
          className="flex flex-col"
        >
          <h3 id={`channel-${channel.id}`} className="mb-2 font-semibold">
            {channel.name}
          </h3>
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {pairs.map(({ type, plan }) => {
              const row = rowOf(channel.id, type.id, plan.id)
              const archived = type.archived || plan.archived
              const id = `map-${channel.id}-${type.id}-${plan.id}`
              // Picked before, and since removed in Channex: said here, since the pick shows empty.
              const gone = (id: string | null, list: readonly { id: string }[]) =>
                id && !list.some((item) => item.id === id)
                  ? 'No longer in Channex. Pick another.'
                  : undefined
              const plans = connection.providerRooms.ratePlans.filter(
                (p) => !row.providerRoomTypeId || p.roomTypeId === row.providerRoomTypeId,
              )
              return (
                <li
                  key={id}
                  className="flex flex-col gap-3 px-3 py-3 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] lg:items-center"
                >
                  <label
                    htmlFor={id}
                    className="flex min-h-11 cursor-pointer items-center gap-3 lg:min-h-0"
                  >
                    <Checkbox
                      id={id}
                      checked={row.on}
                      disabled={!canWrite || archived}
                      onChange={(event) => change(row, { on: event.currentTarget.checked })}
                    />
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{type.name}</span>
                      <span className="truncate text-sm text-text-2">
                        {plan.name} <span className="num">({plan.code})</span>
                      </span>
                    </span>
                    {archived && row.on ? <StatusBadge>Archived · not sent</StatusBadge> : null}
                  </label>
                  {channex && row.on && !archived ? (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <SelectField
                        label="Channex room type"
                        value={row.providerRoomTypeId ?? ''}
                        error={gone(row.providerRoomTypeId, connection.providerRooms.roomTypes)}
                        placeholder="Pick one"
                        disabled={!canWrite}
                        options={connection.providerRooms.roomTypes.map((r) => ({
                          value: r.id,
                          label: r.title,
                        }))}
                        onChange={(event) =>
                          change(row, {
                            providerRoomTypeId: event.currentTarget.value || null,
                            providerRatePlanId: null,
                          })
                        }
                      />
                      <SelectField
                        label="Channex rate plan"
                        value={row.providerRatePlanId ?? ''}
                        error={gone(row.providerRatePlanId, connection.providerRooms.ratePlans)}
                        placeholder="Pick one"
                        disabled={!canWrite || !row.providerRoomTypeId}
                        options={plans.map((p) => ({ value: p.id, label: p.title }))}
                        onChange={(event) =>
                          change(row, { providerRatePlanId: event.currentTarget.value || null })
                        }
                      />
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </section>
      ))}
      <div className="flex flex-wrap items-center justify-end gap-3">
        {changed.length > 0 ? (
          <span className="text-sm text-text-2">
            {changed.length} {changed.length === 1 ? 'change' : 'changes'} not saved
          </span>
        ) : null}
        <Button
          variant="primary"
          className="max-lg:h-11"
          loading={save.isPending}
          disabled={!canWrite || changed.length === 0}
          onClick={() =>
            save.mutate({
              propertyId: settings.propertyId,
              rows: changed.map((row) => ({
                channelId: row.channelId,
                roomTypeId: row.roomTypeId,
                ratePlanId: row.ratePlanId,
                on: row.on,
                providerRoomTypeId: row.providerRoomTypeId,
                providerRatePlanId: row.providerRatePlanId,
              })),
            })
          }
        >
          Save mapping
        </Button>
      </div>
    </Card>
  )
}
