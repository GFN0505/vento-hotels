// New group booking (spec stage-1-group-reservations.md, "User flow" 1–3; the New reservation pattern
// of #4 on one page): the group's name and contact, the dates, a rate plan, how many rooms of each
// type (with rooms left), and who pays room nights. Booking quotes one room of each type, then books
// every room in one transaction ("Book 10 rooms"); a price or availability change refuses all of it.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  type AvailabilityRoomType,
  addDays,
  DESK_SOURCES,
  type DeskSource,
  dec,
  GROUP_MAX_ROOMS,
  GROUP_MIN_ROOMS,
  newId,
  SOURCE_LABELS,
  toAmount,
} from '@vento/shared'
import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useProperty } from '@/components/shell/property-context'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { SelectField } from '@/components/ui/select-field'
import { Sheet } from '@/components/ui/sheet'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { CANT_REACH_VENTO, errorCode, problemMessage } from '@/lib/errors'
import { afterRender, focusFirstInvalid } from '@/lib/forms'
import { useOnline } from '@/offline/connection'
import { naira, nightsBetweenDates, stayRange } from '../reservations/format'
import { type Contact, ContactFields, EMPTY_CONTACT, readContact } from './contact-fields'

type Payer = 'master' | 'guests'

export function GroupBookingSheet({ onClose }: { onClose: () => void }) {
  const { scope, properties } = useProperty()
  const online = useOnline()
  const navigate = useNavigate()
  const client = useQueryClient()
  const key = useRef(newId())
  const formRef = useRef<HTMLFormElement>(null)
  const hotels = properties.filter((p) => p.status !== 'archived')
  const [hotelId, setHotelId] = useState(scope?.kind === 'hotel' ? scope.hotel.id : '')
  const hotel = hotels.find((h) => h.id === hotelId)
  const start = hotel?.businessDate ?? new Date().toISOString().slice(0, 10)
  const [name, setName] = useState('')
  const [contact, setContact] = useState<Contact>(EMPTY_CONTACT)
  const [source, setSource] = useState<DeskSource>('phone')
  const [arrival, setArrival] = useState(addDays(start, 7))
  const [departure, setDeparture] = useState(addDays(start, 9))
  const [adults, setAdults] = useState('2')
  const [planId, setPlanId] = useState('')
  const [counts, setCounts] = useState<Record<string, string>>({})
  const [payer, setPayer] = useState<Payer>('master')
  const [notes, setNotes] = useState('')
  const [tried, setTried] = useState(false)
  const [failure, setFailure] = useState<string>()

  const datesOk = Boolean(arrival && departure && departure > arrival && arrival >= start)
  const party = Math.max(1, Number.parseInt(adults, 10) || 1)
  const availability = useQuery({
    ...orpc.reservations.availability.queryOptions({
      input: { propertyId: hotelId, arrival, departure, adults: party, children: 0 },
    }),
    enabled: online && Boolean(hotelId) && datesOk,
    retry: false,
  })
  const types = availability.data?.roomTypes ?? []
  // Every plan sold on some type, by name (a plan not sold for a type says so on its line).
  const plans = useMemo(() => {
    const seen = new Map<string, string>()
    for (const type of types) for (const plan of type.plans) seen.set(plan.ratePlanId, plan.name)
    return [...seen.entries()].map(([value, label]) => ({ value, label }))
  }, [types])
  const plan = planId || plans[0]?.value || ''
  const lines = types
    .map((type) => {
      const count = Number.parseInt(counts[type.id] ?? '', 10) || 0
      const sold = type.plans.find((p) => p.ratePlanId === plan)
      return { type, count, sold }
    })
    .filter((line) => line.count > 0)
  const rooms = lines.reduce((sum, line) => sum + line.count, 0)
  const nights = datesOk ? nightsBetweenDates(arrival, departure) : 0
  const total = toAmount(
    lines.reduce(
      (sum, line) => sum.plus(dec(line.sold?.totalIncl ?? '0').times(line.count)),
      dec('0'),
    ),
  )
  const lineProblem = lines
    .map((line) =>
      !line.sold
        ? `${line.type.name} isn’t sold on this plan. Pick another plan or take it out.`
        : line.count > line.type.lowest.left
          ? `Only ${line.type.lowest.left} ${line.type.name} left on ${stayRange(line.type.lowest.date, addDays(line.type.lowest.date, 1))}.`
          : null,
    )
    .find(Boolean)
  const nameProblem = name.trim().length < 2 ? 'Enter the group’s name' : undefined
  const roomsProblem =
    rooms < GROUP_MIN_ROOMS
      ? `Add at least ${GROUP_MIN_ROOMS} rooms`
      : rooms > GROUP_MAX_ROOMS
        ? `A group has up to ${GROUP_MAX_ROOMS} rooms`
        : lineProblem
  const contactRead = readContact(contact)

  const book = useMutation({
    mutationFn: async () => {
      const quoted = []
      for (const line of lines) {
        const quote = await api.reservations.quote({
          propertyId: hotelId,
          roomTypeId: line.type.id,
          ratePlanId: plan,
          arrival,
          departure,
          adults: party,
          children: 0,
        })
        const restriction = quote.breaks[0]
        quoted.push({
          roomTypeId: line.type.id,
          count: line.count,
          quoteHash: quote.quoteHash,
          ...(restriction ? { restrictionReason: `Group booking: ${restriction.message}` } : {}),
        })
      }
      return api.groups.create({
        idempotencyKey: key.current,
        propertyId: hotelId,
        groupName: name.trim(),
        guest: {
          kind: 'new',
          fields: contactRead.fields as NonNullable<typeof contactRead.fields>,
        },
        source,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        arrival,
        departure,
        ratePlanId: plan,
        adults: party,
        children: 0,
        masterFolio: payer === 'master',
        rooms: quoted,
      })
    },
    onSuccess: (made) => {
      toast.success(`${name.trim()} booked · ${made.number} · ${made.rooms} rooms`)
      void client.invalidateQueries({ queryKey: orpc.reservations.key() })
      void navigate({ to: '/reservations/$reservationId', params: { reservationId: made.id } })
    },
    onError: (error) => {
      setFailure(problemMessage(error))
      // A new key only when the server answered (sold out, price changed): after a lost answer the
      // booking may have been saved, and a resend with the same key returns it instead of booking
      // the rooms twice.
      if (errorCode(error) !== undefined || problemMessage(error) !== CANT_REACH_VENTO) {
        key.current = newId()
      }
      void availability.refetch()
    },
  })

  const submit = () => {
    setTried(true)
    setFailure(undefined)
    if (!hotelId || nameProblem || roomsProblem || !contactRead.fields || !datesOk) {
      // Fix brief D52: "A group has up to 50 rooms" was below the fold; go to the first problem.
      afterRender(() => focusFirstInvalid(formRef.current))
      return
    }
    book.mutate()
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title="New group booking"
      description="Book every room at once; add the guests’ names when the organiser sends them."
      size="lg"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <span className="num text-sm text-text-2">
            {rooms
              ? `${rooms} rooms · ${rooms * nights} room nights · ${naira(total)} incl. taxes`
              : 'Pick how many rooms of each type.'}
          </span>
          <div className="flex gap-2">
            <Button className="max-lg:h-11" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              className="max-lg:h-11"
              disabled={!online}
              loading={book.isPending}
              onClick={submit}
            >
              {rooms >= GROUP_MIN_ROOMS ? `Book ${rooms} rooms` : 'Book rooms'}
            </Button>
          </div>
        </div>
      }
    >
      <form
        ref={formRef}
        className="flex flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        {!online ? (
          <p role="status" className="rounded-md bg-am-bg px-3 py-2 text-sm text-am">
            Booking a group needs a connection.
          </p>
        ) : null}
        <section className="flex flex-col gap-4" aria-labelledby="group-who">
          <h3 id="group-who" className="text-base font-semibold">
            The group
          </h3>
          {scope?.kind !== 'hotel' ? (
            <SelectField
              label="Hotel"
              value={hotelId}
              placeholder="Pick a hotel"
              options={hotels.map((h) => ({ value: h.id, label: h.name }))}
              error={tried && !hotelId ? 'Pick a hotel' : undefined}
              onChange={(event) => {
                setHotelId(event.target.value)
                // Dates follow the picked hotel's business date.
                const day = hotels.find((h) => h.id === event.target.value)?.businessDate
                if (day) {
                  setArrival(addDays(day, 7))
                  setDeparture(addDays(day, 9))
                }
              }}
              className="max-lg:h-11"
            />
          ) : null}
          <Field
            label="Group name"
            hint="e.g. Bello–Okafor wedding"
            value={name}
            maxLength={60}
            autoComplete="off"
            error={tried ? nameProblem : undefined}
            onChange={(event) => setName(event.target.value)}
            className="max-lg:h-11"
          />
          <p className="-mb-2 text-sm font-medium text-text-2">
            Contact (the organiser or planner)
          </p>
          <ContactFields value={contact} onChange={setContact} tried={tried} />
          <Segmented
            label="Booked by"
            value={source}
            options={DESK_SOURCES.map((s) => ({ value: s, label: SOURCE_LABELS[s] }))}
            onChange={setSource}
          />
        </section>
        <section className="flex flex-col gap-4" aria-labelledby="group-when">
          <h3 id="group-when" className="text-base font-semibold">
            Dates and rooms
          </h3>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field
              label="Arrival"
              type="date"
              value={arrival}
              min={start}
              onChange={(event) => setArrival(event.target.value)}
              error={tried && !datesOk ? 'Arrival from today, departure after it' : undefined}
              className="max-lg:h-11"
            />
            <Field
              label="Departure"
              type="date"
              value={departure}
              min={arrival ? addDays(arrival, 1) : undefined}
              onChange={(event) => setDeparture(event.target.value)}
              className="max-lg:h-11"
            />
            <Field
              label="Adults per room"
              type="number"
              inputMode="numeric"
              min={1}
              max={4}
              value={adults}
              onChange={(event) => setAdults(event.target.value)}
              className="max-lg:h-11"
            />
          </div>
          {plans.length ? (
            <SelectField
              label="Rate plan"
              value={plan}
              options={plans}
              onChange={(event) => setPlanId(event.target.value)}
              className="max-lg:h-11"
            />
          ) : null}
          <RoomLines
            loading={availability.isFetching && !availability.data}
            types={types}
            plan={plan}
            counts={counts}
            onCount={(id, value) => setCounts((was) => ({ ...was, [id]: value }))}
            message={
              !hotelId
                ? 'Pick a hotel to see its rooms.'
                : !datesOk
                  ? 'Pick the dates to see rooms left.'
                  : availability.isError
                    ? problemMessage(availability.error)
                    : availability.data?.setup === 'no_rooms'
                      ? 'This hotel has no rooms set up yet.'
                      : availability.data?.setup === 'no_rates'
                        ? 'This hotel has no rates yet.'
                        : null
            }
          />
          {tried && roomsProblem ? (
            <p role="alert" data-problem tabIndex={-1} className="text-sm text-ro">
              {roomsProblem}
            </p>
          ) : null}
        </section>
        <section className="flex flex-col gap-4" aria-labelledby="group-pays">
          <h3 id="group-pays" className="text-base font-semibold">
            Who pays
          </h3>
          <Segmented
            label="Room nights paid by"
            hint={
              payer === 'master'
                ? 'Every room’s nights and taxes go to one master folio; guests pay their own extras.'
                : 'Each guest pays for their own room, as on a single booking.'
            }
            value={payer}
            options={[
              { value: 'master', label: 'The group, on one master folio' },
              { value: 'guests', label: 'Each guest' },
            ]}
            onChange={setPayer}
          />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="group-notes" className="text-sm font-medium text-text-2">
              Notes (optional)
            </label>
            <textarea
              id="group-notes"
              rows={2}
              maxLength={500}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              className="w-full rounded-sm border border-input bg-surface px-3 py-2 text-base focus:border-pri focus:outline-none focus:ring-2 focus:ring-pri-line"
            />
          </div>
        </section>
        {failure ? (
          <p role="alert" className="rounded-md bg-ro-bg px-3 py-2 text-sm text-ro">
            {failure}
          </p>
        ) : null}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Sheet>
  )
}

type AvailabilityType = AvailabilityRoomType

function RoomLines({
  loading,
  types,
  plan,
  counts,
  onCount,
  message,
}: {
  loading: boolean
  types: AvailabilityType[]
  plan: string
  counts: Record<string, string>
  onCount: (id: string, value: string) => void
  message: string | null
}) {
  if (message)
    return <p className="rounded-md bg-surface-2 px-3 py-3 text-sm text-text-2">{message}</p>
  if (loading) {
    return (
      <div
        role="status"
        className="flex flex-col gap-2"
        aria-busy="true"
        aria-label="Loading rooms left"
      >
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-14 animate-pulse rounded-md bg-surface-2" />
        ))}
      </div>
    )
  }
  return (
    <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
      {types.map((type) => {
        const sold = type.plans.find((p) => p.ratePlanId === plan)
        const left = type.lowest.left
        return (
          <li
            key={type.id}
            className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5"
          >
            <div className="flex min-w-0 flex-col">
              <span className="font-medium">{type.name}</span>
              <span className={cn('num text-sm', left === 0 ? 'text-ro' : 'text-text-2')}>
                {left === 0 ? 'Sold out' : `${left} left`}
                {sold
                  ? ` · ${naira(sold.perNightIncl)} a night${sold.varies ? ' avg' : ''}`
                  : ' · not on this plan'}
              </span>
            </div>
            <div className="w-28">
              <Field
                label={`${type.name} rooms`}
                hideLabel
                type="number"
                inputMode="numeric"
                min={0}
                max={Math.min(left, GROUP_MAX_ROOMS)}
                disabled={left === 0 || !sold}
                value={counts[type.id] ?? ''}
                placeholder="0"
                onChange={(event) => onCount(type.id, event.target.value)}
                className="max-lg:h-11 text-right"
              />
            </div>
          </li>
        )
      })}
    </ul>
  )
}
