// A kitchen display's stations and printing, when one is registered (Stage 3 brick 3, spec
// docs/specs/stage-3-kitchen-display.md): the hotel's live stations, at least one.

import { useQuery } from '@tanstack/react-query'
import { useId } from 'react'
import { PageNote } from '@/components/shell/page-link'
import { Checkbox } from '@/components/ui/checkbox'
import { orpc } from '@/lib/api'

type Props = {
  propertyId: string
  stationIds: string[]
  printsTickets: boolean
  error?: string | undefined
  onChange: (next: { stationIds?: string[]; printsTickets?: boolean }) => void
}

export function DisplayFields({ propertyId, stationIds, printsTickets, error, onChange }: Props) {
  const id = useId()
  const setup = useQuery({
    ...orpc.pos.setup.queryOptions({ input: { propertyId } }),
    enabled: Boolean(propertyId),
  })
  const stations = setup.data?.stations ?? []
  return (
    <>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1.5 text-sm font-medium text-text-2">Stations it shows</legend>
        {!propertyId ? (
          <p className="text-text-2">Choose the hotel first.</p>
        ) : setup.isPending ? (
          <p className="text-text-2">Loading stations…</p>
        ) : stations.length === 0 ? (
          <p className="text-text-2">
            This hotel has no stations yet.{' '}
            <PageNote
              page="outlets"
              text="Add them in Restaurant & bar › Outlets and tables."
              ask="Ask your F&B manager to add them."
              newTab
            />
          </p>
        ) : (
          stations.map((station) => (
            <label
              key={station.id}
              htmlFor={`${id}-${station.id}`}
              className="flex min-h-11 items-center gap-2.5 lg:min-h-8"
            >
              <Checkbox
                id={`${id}-${station.id}`}
                name="stationIds"
                checked={stationIds.includes(station.id)}
                onChange={(event) =>
                  onChange({
                    stationIds: event.target.checked
                      ? [...stationIds, station.id]
                      : stationIds.filter((other) => other !== station.id),
                  })
                }
              />
              {station.name}
            </label>
          ))
        )}
        {error ? (
          <p className="text-sm text-ro" role="alert">
            {error}
          </p>
        ) : null}
      </fieldset>
      <label htmlFor={`${id}-print`} className="flex min-h-11 items-center gap-2.5 lg:min-h-8">
        <Checkbox
          id={`${id}-print`}
          checked={printsTickets}
          onChange={(event) => onChange({ printsTickets: event.target.checked })}
        />
        Print tickets as they arrive, on this screen's printer
      </label>
    </>
  )
}
