// Log a found item (spec: stage-2-lost-and-found.md, Screens; design #39 RCLost, #12 HKRoom): Photo,
// What is it, Where found (a room of the hotel, or a place), Stored in (the hotel's recently used
// places as suggestions), Contains ID documents, Log item. On the room page the room is filled in.
// It always goes through the outbox with its photo (plan ⚑ 7): saved on the phone at once and sent
// now ("Logged LF-0012 · Silver wristwatch"), or when the connection is back.
import { useQuery } from '@tanstack/react-query'
import {
  LOST_ITEM_DESCRIPTION_MAX,
  LOST_ITEM_DESCRIPTION_MIN,
  LOST_ITEM_PHOTO_WRONG_FILE,
  LOST_ITEM_PLACE_MAX,
  LOST_ITEM_PLACE_MIN,
  LOST_ITEM_SAVED_OFFLINE,
  newId,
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
import { type FaultPhoto, FaultPhotoProblem, prepareFaultPhoto } from '../maintenance/fault-photo'

type Props = {
  propertyId: string
  memberId: string
  // A fixed room (the attendant's room page); left out on the Lost and found page.
  room?: { id: string; number: string } | undefined
  onClose: () => void
}

type Where = 'room' | 'place'
const WHERE = [
  { value: 'room' as const, label: 'A room' },
  { value: 'place' as const, label: 'Somewhere else' },
]

export function LogSheet({ propertyId, memberId, room, onClose }: Props) {
  const [where, setWhere] = useState<Where>('room')
  const [roomId, setRoomId] = useState(room?.id ?? '')
  const [place, setPlace] = useState('')
  const [description, setDescription] = useState('')
  const [storage, setStorage] = useState('')
  const [idDocuments, setIdDocuments] = useState(false)
  const [photo, setPhoto] = useState<FaultPhoto>()
  const [photoProblem, setPhotoProblem] = useState<string>()
  const [preparing, setPreparing] = useState(false)
  const [tried, setTried] = useState(false)
  const [sending, setSending] = useState(false)
  // Its preview is an object URL: let it go with the sheet.
  useEffect(() => () => (photo ? URL.revokeObjectURL(photo.preview) : undefined), [photo])

  // The rooms to pick from and the recent storage places (the saved copy offline, if any).
  const options = useQuery({
    ...orpc.lostItems.options.queryOptions({ input: { propertyId } }),
    staleTime: 5 * 60_000,
  })
  const inRoom = Boolean(room) || where === 'room'
  const roomNumber = room?.number ?? options.data?.rooms.find((r) => r.id === roomId)?.number

  const problems = {
    room: inRoom && !roomId ? 'Pick the room.' : undefined,
    place:
      !inRoom && place.trim().length < LOST_ITEM_PLACE_MIN ? 'Say where it was found.' : undefined,
    description:
      description.trim().length < LOST_ITEM_DESCRIPTION_MIN
        ? 'Say what it is, in a few words.'
        : undefined,
    storage: storage.trim().length < LOST_ITEM_PLACE_MIN ? 'Say where you put it.' : undefined,
  }

  const choosePhoto = async (file: File | undefined) => {
    if (!file) return
    setPhotoProblem(undefined)
    setPreparing(true)
    try {
      setPhoto(await prepareFaultPhoto(file, LOST_ITEM_PHOTO_WRONG_FILE))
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
    if (sending || preparing || Object.values(problems).some(Boolean)) return
    setSending(true)
    const found = inRoom ? (roomNumber ?? 'a room') : place.trim()
    try {
      await enqueue({
        kind: 'lostItems.log',
        input: {
          idempotencyKey: newId(),
          propertyId,
          ...(inRoom ? { roomId } : { place: place.trim() }),
          description: description.trim(),
          storage: storage.trim(),
          idDocuments,
          occurredAt: new Date().toISOString(),
          ...(photo ? { photo: { contentType: 'image/jpeg' as const, data: photo.base64 } } : {}),
        },
        memberId,
        roomId: inRoom ? roomId : null,
        label: `Found in ${found} · ${description.trim()}`,
      })
    } finally {
      setSending(false)
    }
    // Online, the outbox's answer says "Logged LF-0012 · Silver wristwatch".
    if (!isOnline()) toastSavedOffline(LOST_ITEM_SAVED_OFFLINE)
    void flush()
    onClose()
  }

  const places = (options.data?.places ?? []).filter((p) => p !== storage.trim())
  return (
    <Dialog
      open
      onClose={onClose}
      title="Log a found item"
      description={room ? `Found in room ${room.number}` : 'A room, or somewhere else in the hotel'}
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
            Log item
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
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-text-2">Photo (optional)</span>
          {photo ? (
            <div className="flex items-center gap-3">
              <img
                src={photo.preview}
                alt="The item, as taken"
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
        <Field
          label="What is it"
          placeholder="e.g. Silver wristwatch, bedside drawer"
          value={description}
          maxLength={LOST_ITEM_DESCRIPTION_MAX}
          onChange={(event) => setDescription(event.target.value)}
          error={tried ? problems.description : undefined}
          className="max-lg:h-12"
        />
        {room ? null : (
          <>
            <Pills
              legend="Where found"
              name="lf-where"
              options={WHERE}
              value={where}
              onChange={setWhere}
            />
            {where === 'room' ? (
              <SelectField
                label="Room"
                value={roomId}
                placeholder={options.isPending ? 'Loading rooms…' : 'Pick a room'}
                options={(options.data?.rooms ?? []).map((r) => ({ value: r.id, label: r.number }))}
                onChange={(event) => setRoomId(event.target.value)}
                error={tried ? problems.room : undefined}
                className="max-lg:h-12"
              />
            ) : (
              <Field
                label="Place"
                placeholder="e.g. Lobby"
                value={place}
                maxLength={LOST_ITEM_PLACE_MAX}
                onChange={(event) => setPlace(event.target.value)}
                error={tried ? problems.place : undefined}
                className="max-lg:h-12"
              />
            )}
          </>
        )}
        <Field
          label="Stored in"
          placeholder="e.g. Housekeeping office, shelf B"
          value={storage}
          maxLength={LOST_ITEM_PLACE_MAX}
          onChange={(event) => setStorage(event.target.value)}
          error={tried ? problems.storage : undefined}
          className="max-lg:h-12"
        />
        {places.length ? (
          <fieldset className="flex flex-wrap gap-1.5">
            <legend className="sr-only">Recently used places</legend>
            {places.map((pick) => (
              <button
                key={pick}
                type="button"
                onClick={() => setStorage(pick)}
                className={cn(
                  'inline-flex h-11 items-center rounded-full border border-dashed px-3 text-sm lg:h-8',
                  'border-border-strong text-text-2 hover:bg-surface-2',
                )}
              >
                {pick}
              </button>
            ))}
          </fieldset>
        ) : null}
        <YesNo
          label="Contains ID documents"
          hint="Passport, ID card, driver's licence or bank card. Never kept: return or destroy."
          value={idDocuments}
          onChange={setIdDocuments}
        />
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Dialog>
  )
}
