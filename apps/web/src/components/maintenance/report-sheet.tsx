// Report a fault (spec: stage-2-work-orders.md, flows 1–3; design #12 HKRoom): on the attendant's
// room page and the housekeeping board's room card (the room is fixed), and as New work order on the
// maintenance board (a room of the hotel or an area that isn't a room). What, a quick pick that fills
// What's wrong, Urgent, an optional photo, Send. It always goes through the outbox with its photo
// (plan ⚑ 7): saved on the phone at once and sent now, or when the connection is back.
import { useQuery } from '@tanstack/react-query'
import {
  FAULT_SAVED_OFFLINE,
  newId,
  WORK_ORDER_AREA_LABELS,
  WORK_ORDER_AREAS,
  WORK_ORDER_CATEGORIES,
  WORK_ORDER_CATEGORY_LABELS,
  WORK_ORDER_LOCATION_MAX,
  WORK_ORDER_LOCATION_MIN,
  WORK_ORDER_QUICK_PICKS,
  WORK_ORDER_TITLE_MAX,
  WORK_ORDER_TITLE_MIN,
  type WorkOrderArea,
  type WorkOrderCategory,
} from '@vento/shared'
import { Camera, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Pills } from '@/components/reservations/change-parts'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { SelectField } from '@/components/ui/select-field'
import { YesNo } from '@/components/ui/yes-no'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { isOnline } from '@/offline/connection'
import { enqueue, flush } from '@/offline/outbox'
import { toastSavedOffline } from '@/offline/saved-toast'
import { type FaultPhoto, FaultPhotoProblem, prepareFaultPhoto } from './fault-photo'

type Props = {
  propertyId: string
  memberId: string
  // A fixed room (the attendant's room page, the board's room card); left out on New work order.
  room?: { id: string; number: string } | undefined
  onClose: () => void
}

const CATEGORIES = WORK_ORDER_CATEGORIES.map((value) => ({
  value,
  label: WORK_ORDER_CATEGORY_LABELS[value],
}))
const AREAS = WORK_ORDER_AREAS.map((value) => ({
  value,
  label: value === 'public' ? 'Public area' : WORK_ORDER_AREA_LABELS[value],
}))

export function ReportSheet({ propertyId, memberId, room, onClose }: Props) {
  const [area, setArea] = useState<WorkOrderArea>('room')
  const [roomId, setRoomId] = useState(room?.id ?? '')
  const [location, setLocation] = useState('')
  const [category, setCategory] = useState<WorkOrderCategory>()
  const [title, setTitle] = useState('')
  const [urgent, setUrgent] = useState(false)
  const [photo, setPhoto] = useState<FaultPhoto>()
  const [photoProblem, setPhotoProblem] = useState<string>()
  const [preparing, setPreparing] = useState(false)
  const [tried, setTried] = useState(false)
  const [sending, setSending] = useState(false)
  // Its preview is an object URL: let it go with the sheet.
  useEffect(() => () => (photo ? URL.revokeObjectURL(photo.preview) : undefined), [photo])

  const pickRoom = !room
  const rooms = useQuery({
    ...orpc.workOrders.rooms.queryOptions({ input: { propertyId } }),
    enabled: pickRoom,
    staleTime: 5 * 60_000,
  })
  const roomNumber = room?.number ?? rooms.data?.find((r) => r.id === roomId)?.number ?? null

  const problems = {
    room: area === 'room' && !roomId ? 'Pick the room.' : undefined,
    location:
      area !== 'room' && location.trim().length < WORK_ORDER_LOCATION_MIN
        ? 'Say where it is.'
        : undefined,
    category: category ? undefined : 'Pick what it is.',
    title:
      title.trim().length < WORK_ORDER_TITLE_MIN ? "Say what's wrong, in a few words." : undefined,
  }

  const choosePhoto = async (file: File | undefined) => {
    if (!file) return
    setPhotoProblem(undefined)
    setPreparing(true)
    try {
      setPhoto(await prepareFaultPhoto(file))
    } catch (error) {
      setPhotoProblem(
        error instanceof FaultPhotoProblem ? error.message : "That photo didn't work. Try again.",
      )
    } finally {
      setPreparing(false)
    }
  }

  const send = async () => {
    setTried(true)
    if (sending || preparing || Object.values(problems).some(Boolean) || !category) return
    setSending(true)
    const where = area === 'room' ? roomNumber : location.trim()
    try {
      await enqueue({
        kind: 'workOrders.report',
        input: {
          idempotencyKey: newId(),
          propertyId,
          area,
          ...(area === 'room' ? { roomId } : { location: location.trim() }),
          category,
          title: title.trim(),
          urgent,
          occurredAt: new Date().toISOString(),
          ...(photo ? { photo: { contentType: 'image/jpeg' as const, data: photo.base64 } } : {}),
        },
        memberId,
        label: `Fault in ${where ?? 'the hotel'} · ${title.trim()}`,
      })
    } finally {
      setSending(false)
    }
    // Online, the outbox's answer says "Work order WO-0013 · Room 503 · AC not cooling".
    if (!isOnline()) toastSavedOffline(FAULT_SAVED_OFFLINE)
    void flush()
    onClose()
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Report a fault"
      description={room ? `Room ${room.number}` : 'A room, or somewhere else in the hotel'}
      className="max-w-[560px]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-2 max-sm:flex-col-reverse max-sm:items-stretch">
          <Button variant="ghost" className="max-lg:h-12" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            className="max-lg:h-12"
            loading={sending}
            disabled={preparing}
            onClick={() => void send()}
          >
            Send
          </Button>
        </div>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void send()
        }}
      >
        {pickRoom ? (
          <>
            <Pills legend="Where" name="wo-area" options={AREAS} value={area} onChange={setArea} />
            {area === 'room' ? (
              <SelectField
                label="Room"
                value={roomId}
                placeholder={rooms.isPending ? 'Loading rooms…' : 'Pick a room'}
                options={(rooms.data ?? []).map((r) => ({ value: r.id, label: r.number }))}
                onChange={(event) => setRoomId(event.target.value)}
                error={tried ? problems.room : undefined}
                className="max-lg:h-12"
              />
            ) : (
              <Field
                label="Location"
                placeholder="e.g. Lobby lift"
                value={location}
                maxLength={WORK_ORDER_LOCATION_MAX}
                onChange={(event) => setLocation(event.target.value)}
                error={tried ? problems.location : undefined}
                className="max-lg:h-12"
              />
            )}
          </>
        ) : null}
        <Pills
          legend="What"
          name="wo-category"
          options={CATEGORIES}
          value={category}
          onChange={(next) => setCategory(next)}
          error={tried ? problems.category : undefined}
        />
        {category ? (
          <fieldset className="flex flex-wrap gap-1.5">
            <legend className="sr-only">Quick picks</legend>
            {WORK_ORDER_QUICK_PICKS[category].map((pick) => (
              <button
                key={pick}
                type="button"
                aria-pressed={title === pick}
                onClick={() => setTitle(pick)}
                className={cn(
                  'inline-flex h-11 items-center rounded-full border border-dashed px-3 text-sm lg:h-8',
                  title === pick
                    ? 'border-pri-line bg-pri-soft text-pri-ink'
                    : 'border-border-strong text-text-2 hover:bg-surface-2',
                )}
              >
                {pick}
              </button>
            ))}
          </fieldset>
        ) : null}
        <Field
          label="What's wrong"
          placeholder="e.g. Not cooling"
          value={title}
          maxLength={WORK_ORDER_TITLE_MAX}
          onChange={(event) => setTitle(event.target.value)}
          error={tried ? problems.title : undefined}
          className="max-lg:h-12"
        />
        <YesNo label="Urgent" value={urgent} onChange={setUrgent} />
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-text-2">Photo (optional)</span>
          {photo ? (
            <div className="flex items-center gap-3">
              <img
                src={photo.preview}
                alt="The fault, as taken"
                className="size-14 rounded-md border border-border object-contain"
              />
              <Button
                variant="ghost"
                className="max-lg:h-12"
                onClick={() => {
                  URL.revokeObjectURL(photo.preview)
                  setPhoto(undefined)
                }}
              >
                <X className="size-4" aria-hidden="true" />
                Remove photo
              </Button>
            </div>
          ) : (
            <label className="inline-flex h-12 w-fit cursor-pointer items-center gap-2 rounded-sm border border-border-strong bg-surface px-4 font-medium hover:bg-surface-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring lg:h-9">
              <Camera className="size-4" aria-hidden="true" />
              {preparing ? 'Preparing photo…' : 'Add photo'}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                onChange={(event) => {
                  void choosePhoto(event.target.files?.[0])
                  event.target.value = ''
                }}
              />
            </label>
          )}
          {photoProblem ? (
            <span role="alert" className="text-sm text-ro">
              {photoProblem}
            </span>
          ) : null}
        </div>
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Dialog>
  )
}
