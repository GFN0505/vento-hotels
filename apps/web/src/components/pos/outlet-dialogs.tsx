// The Outlets and tables page's dialogs (spec: stage-3-outlets-and-menus.md): an outlet (name, kind,
// closing time; its price basis under More options, all-in by default, plan ⚑ 1), a table (area,
// name, seats, shape) and a station (name, the outlets it serves). Each has its archive button.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  areaNameSchema,
  closesAtSchema,
  OUTLET_KIND_LABELS,
  OUTLET_KINDS,
  type Outlet,
  type OutletKind,
  outletNameSchema,
  type PosTable,
  PRICE_BASIS_LABELS,
  type Station,
  stationNameSchema,
  TABLE_SHAPE_LABELS,
  TABLE_SHAPES,
  type TableShape,
  tableNameSchema,
} from '@vento/shared'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import type { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'

const problemOf = (schema: z.ZodType, value: unknown) => {
  const parsed = schema.safeParse(value)
  return parsed.success ? undefined : parsed.error.issues[0]?.message
}

// Saves, refreshes the outlet queries, says so and closes; or says what went wrong.
function useSaver<T>(run: () => Promise<T>, words: (saved: T) => string, onClose: () => void) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: (saved) => {
      toast.success(words(saved))
      void queryClient.invalidateQueries({ queryKey: orpc.pos.key() })
      onClose()
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
}

function Footer({
  archive,
  saving,
  onClose,
  onSave,
}: {
  archive: { label: string; busy: boolean; run: () => void } | undefined
  saving: boolean
  onClose: () => void
  onSave: () => void
}): ReactNode {
  return (
    <>
      {archive ? (
        <Button
          size="lg"
          variant="danger"
          className="mr-auto"
          loading={archive.busy}
          onClick={archive.run}
        >
          {archive.label}
        </Button>
      ) : null}
      <Button size="lg" onClick={onClose}>
        Cancel
      </Button>
      <Button size="lg" variant="primary" loading={saving} onClick={onSave}>
        Save
      </Button>
    </>
  )
}

const KINDS = OUTLET_KINDS.map((value) => ({ value, label: OUTLET_KIND_LABELS[value] }))

export function OutletDialog({
  propertyId,
  outlet,
  onClose,
}: {
  propertyId: string
  outlet: Outlet | undefined
  onClose: () => void
}) {
  const [name, setName] = useState(outlet?.name ?? '')
  const [kind, setKind] = useState<OutletKind>(outlet?.kind ?? 'restaurant')
  const [closesAt, setClosesAt] = useState(outlet?.closesAt ?? '23:00')
  const [incl, setIncl] = useState(outlet?.pricesIncludeTaxes ?? true)
  const [more, setMore] = useState(outlet ? !outlet.pricesIncludeTaxes : false)
  const [shown, setShown] = useState<{ name?: string | undefined; closesAt?: string | undefined }>(
    {},
  )
  const save = useSaver(
    () =>
      api.pos.saveOutlet({
        propertyId,
        ...(outlet ? { id: outlet.id } : {}),
        name: name.trim(),
        kind,
        closesAt,
        pricesIncludeTaxes: incl,
      }),
    (saved) => (outlet ? `${saved.name} saved` : `${saved.name} added`),
    onClose,
  )
  const archive = useSaver(
    () => api.pos.archiveOutlet({ propertyId, id: outlet?.id ?? '' }),
    () => `${outlet?.name ?? 'Outlet'} archived`,
    onClose,
  )
  const submit = () => {
    const problems = {
      name: problemOf(outletNameSchema, name),
      closesAt: problemOf(closesAtSchema, closesAt),
    }
    setShown(problems)
    if (problems.name || problems.closesAt) {
      document.getElementById(problems.name ? 'outlet-name' : 'outlet-closes')?.focus()
      return
    }
    save.mutate()
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={outlet ? `Edit ${outlet.name}` : 'Add outlet'}
      description="A restaurant or bar that takes orders and has its own prices."
      footer={
        <Footer
          archive={
            outlet
              ? { label: 'Archive outlet', busy: archive.isPending, run: () => archive.mutate() }
              : undefined
          }
          saving={save.isPending}
          onClose={onClose}
          onSave={submit}
        />
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          id="outlet-name"
          label="Name"
          value={name}
          maxLength={40}
          error={shown.name}
          hint="e.g. Calabash restaurant"
          onChange={(event) => setName(event.target.value)}
        />
        <div className="flex flex-col gap-1.5">
          <Segmented label="Kind" value={kind} options={KINDS} onChange={setKind} />
          {kind === 'room_service' ? (
            <p className="text-sm text-text-2">
              Orders are taken by room number for guests in house, so it has no tables.
            </p>
          ) : null}
        </div>
        <Field
          id="outlet-closes"
          label="Closes at"
          type="time"
          value={closesAt}
          error={shown.closesAt}
          hint="A bill still open after this shows on the owner's report."
          onChange={(event) => setClosesAt(event.target.value)}
        />
        {more ? (
          <label htmlFor="outlet-incl" className="flex min-h-11 items-center gap-2.5">
            <Checkbox
              id="outlet-incl"
              checked={incl}
              onChange={(event) => setIncl(event.target.checked)}
            />
            {PRICE_BASIS_LABELS.incl}
          </label>
        ) : (
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-text-2">
            {PRICE_BASIS_LABELS.incl}.
            <button
              type="button"
              className="font-medium text-pri-ink underline-offset-2 hover:underline"
              onClick={() => setMore(true)}
            >
              More options
            </button>
          </p>
        )}
        {more && !incl ? (
          <p className="text-sm text-text-2">{PRICE_BASIS_LABELS.excl}, as on its printed menu.</p>
        ) : null}
      </div>
    </Dialog>
  )
}

const SHAPES = TABLE_SHAPES.map((value) => ({ value, label: TABLE_SHAPE_LABELS[value] }))

export function TableDialog({
  propertyId,
  outlet,
  table,
  area: startArea,
  onClose,
}: {
  propertyId: string
  outlet: Outlet
  table: PosTable | undefined
  area: string | undefined
  onClose: () => void
}) {
  const [area, setArea] = useState(table?.area ?? startArea ?? '')
  const [name, setName] = useState(table?.name ?? '')
  const [seats, setSeats] = useState(String(table?.seats ?? 4))
  const [shape, setShape] = useState<TableShape>(table?.shape ?? 'square')
  const [shown, setShown] = useState<Record<string, string | undefined>>({})
  const save = useSaver(
    () =>
      api.pos.saveTable({
        propertyId,
        outletId: outlet.id,
        ...(table ? { id: table.id } : {}),
        area: area.trim(),
        name: name.trim(),
        seats: Number(seats),
        shape,
      }),
    (saved) => `Table ${saved.name} saved · ${saved.area}`,
    onClose,
  )
  const remove = useSaver(
    () => api.pos.archiveTable({ propertyId, id: table?.id ?? '' }),
    () => `Table ${table?.name ?? ''} removed`,
    onClose,
  )
  const submit = () => {
    const count = Number(seats)
    const problems = {
      'table-area': problemOf(areaNameSchema, area),
      'table-name': problemOf(tableNameSchema, name),
      'table-seats':
        Number.isInteger(count) && count >= 1 && count <= 30 ? undefined : 'Enter 1 to 30 seats.',
    }
    setShown(problems)
    const first = Object.entries(problems).find(([, problem]) => problem)?.[0]
    if (first) {
      document.getElementById(first)?.focus()
      return
    }
    save.mutate()
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={table ? `Table ${table.name}` : `Add a table to ${outlet.name}`}
      footer={
        <Footer
          archive={
            table
              ? { label: 'Remove table', busy: remove.isPending, run: () => remove.mutate() }
              : undefined
          }
          saving={save.isPending}
          onClose={onClose}
          onSave={submit}
        />
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          id="table-area"
          label="Area"
          value={area}
          maxLength={30}
          list="table-areas"
          error={shown['table-area']}
          hint="e.g. Main hall, Terrace, Private room"
          onChange={(event) => setArea(event.target.value)}
        />
        <datalist id="table-areas">
          {outlet.areas.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="table-name"
            label="Name"
            value={name}
            maxLength={12}
            error={shown['table-name']}
            hint="e.g. 12 or Bar 1"
            onChange={(event) => setName(event.target.value)}
          />
          <Field
            id="table-seats"
            label="Seats"
            inputMode="numeric"
            value={seats}
            error={shown['table-seats']}
            onChange={(event) => setSeats(event.target.value)}
          />
        </div>
        <Segmented label="Shape" value={shape} options={SHAPES} onChange={setShape} />
      </div>
    </Dialog>
  )
}

export function StationDialog({
  propertyId,
  outlets,
  station,
  onClose,
}: {
  propertyId: string
  outlets: readonly Outlet[]
  station: Station | undefined
  onClose: () => void
}) {
  const [name, setName] = useState(station?.name ?? '')
  const [chosen, setChosen] = useState<string[]>(station?.outletIds ?? [])
  const [shown, setShown] = useState<{ name?: string | undefined; outlets?: string | undefined }>(
    {},
  )
  const save = useSaver(
    () =>
      api.pos.saveStation({
        propertyId,
        ...(station ? { id: station.id } : {}),
        name: name.trim(),
        outletIds: chosen,
      }),
    (saved) => `${saved.name} saved`,
    onClose,
  )
  const archive = useSaver(
    () => api.pos.archiveStation({ propertyId, id: station?.id ?? '' }),
    () => `${station?.name ?? 'Station'} archived`,
    onClose,
  )
  const submit = () => {
    const problems = {
      name: problemOf(stationNameSchema, name),
      outlets: chosen.length ? undefined : 'Pick the outlets it serves.',
    }
    setShown(problems)
    if (problems.name) {
      document.getElementById('station-name')?.focus()
      return
    }
    if (!problems.outlets) save.mutate()
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={station ? `Edit ${station.name}` : 'Add station'}
      description="A kitchen or bar that makes items. Each item's ticket goes to its station."
      footer={
        <Footer
          archive={
            station
              ? { label: 'Archive station', busy: archive.isPending, run: () => archive.mutate() }
              : undefined
          }
          saving={save.isPending}
          onClose={onClose}
          onSave={submit}
        />
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          id="station-name"
          label="Name"
          value={name}
          maxLength={20}
          error={shown.name}
          hint="As printed on tickets, e.g. KITCHEN-1"
          onChange={(event) => setName(event.target.value)}
        />
        <fieldset className="flex flex-col gap-1" aria-describedby="station-outlets-hint">
          <legend className="mb-1.5 text-sm font-medium text-text-2">Serves</legend>
          {outlets.map((outlet) => (
            <label
              key={outlet.id}
              htmlFor={`station-${outlet.id}`}
              className="flex min-h-11 items-center gap-2.5"
            >
              <Checkbox
                id={`station-${outlet.id}`}
                checked={chosen.includes(outlet.id)}
                onChange={(event) =>
                  setChosen(
                    event.target.checked
                      ? [...chosen, outlet.id]
                      : chosen.filter((id) => id !== outlet.id),
                  )
                }
              />
              {outlet.name}
            </label>
          ))}
          <p
            id="station-outlets-hint"
            role={shown.outlets ? 'alert' : undefined}
            className={shown.outlets ? 'text-sm text-ro' : 'text-sm text-text-2'}
          >
            {shown.outlets ?? 'The outlets whose orders it makes.'}
          </p>
        </fieldset>
      </div>
    </Dialog>
  )
}
