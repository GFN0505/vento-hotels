// A room type's photos on the booking site, in the order guests see them (up to six): add several at
// once, put one first, remove one. Resized on this device before they're sent, as every photo is.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type BookingSiteSettings, SITE_ROOM_PHOTOS_MAX } from '@vento/shared'
import { ImagePlus, Star, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { FaultPhotoProblem, prepareFaultPhoto } from '@/components/maintenance/fault-photo'
import { Button } from '@/components/ui/button'
import { orpc } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { WRONG_FILE } from './site-photo'

type RoomType = BookingSiteSettings['roomTypes'][number]
type Props = { propertyId: string; type: RoomType; canWrite: boolean }

export function RoomPhotos({ propertyId, type, canWrite }: Props) {
  const queryClient = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const [adding, setAdding] = useState(false)
  const key = orpc.bookingSite.get.queryKey({ input: { propertyId } })
  const saved = (words: string) => ({
    onSuccess: (settings: BookingSiteSettings) => {
      queryClient.setQueryData(key, settings)
      if (words) toast.success(words)
    },
    onError: (error: Error) => toast.error(apiMessage(error, ['STORAGE_OFF', 'PHOTOS_FULL'])),
  })
  const upload = useMutation(orpc.bookingSite.setPhoto.mutationOptions(saved('')))
  const first = useMutation(
    orpc.bookingSite.firstPhoto.mutationOptions(saved('Guests see this photo first')),
  )
  const remove = useMutation(orpc.bookingSite.removePhoto.mutationOptions(saved('Photo removed')))
  const room = { propertyId, roomTypeId: type.roomTypeId }
  const space = SITE_ROOM_PHOTOS_MAX - type.photos.length
  const busy = adding || first.isPending || remove.isPending

  // One after another, so they land in the order picked.
  async function add(files: File[]) {
    if (files.length === 0) return
    setAdding(true)
    let done = 0
    try {
      for (const file of files.slice(0, space)) {
        const photo = await prepareFaultPhoto(file, WRONG_FILE)
        URL.revokeObjectURL(photo.preview)
        await upload.mutateAsync({ ...room, contentType: 'image/jpeg', data: photo.base64 })
        done++
      }
      if (files.length > space) {
        toast.error(`A room type has up to ${SITE_ROOM_PHOTOS_MAX} photos. We added ${done}.`)
      } else toast.success(done === 1 ? 'Photo added' : `${done} photos added`)
    } catch (error) {
      // A refused upload has said why already (onError above).
      if (error instanceof FaultPhotoProblem) toast.error(error.message)
    } finally {
      setAdding(false)
      if (input.current) input.current.value = ''
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {type.photos.length > 0 ? (
        <ul aria-label={`${type.name} photos`} className="flex flex-wrap gap-3">
          {type.photos.map((photo, index) => (
            <li key={photo.name} className="flex w-36 flex-col gap-1">
              <div className="h-24 overflow-hidden rounded-md border border-border bg-surface-2">
                <img
                  src={photo.url}
                  alt={`${type.name}, ${index + 1} of ${type.photos.length}`}
                  className="size-full object-cover"
                />
              </div>
              {canWrite ? (
                <div className="flex items-center justify-between">
                  {index > 0 ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="max-lg:h-11"
                      disabled={busy}
                      aria-label={`Show photo ${index + 1} of ${type.name} first`}
                      onClick={() => first.mutate({ ...room, photo: photo.name })}
                    >
                      <Star className="size-4" aria-hidden="true" /> First
                    </Button>
                  ) : (
                    <span className="text-sm text-text-2">Shown first</span>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="max-lg:size-11"
                    disabled={busy}
                    aria-label={`Remove photo ${index + 1} of ${type.name}`}
                    onClick={() => remove.mutate({ ...room, photo: photo.name })}
                  >
                    <X className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {canWrite ? (
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={input}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => void add([...(event.currentTarget.files ?? [])])}
          />
          <Button
            size="sm"
            className="max-lg:h-11"
            loading={adding}
            disabled={busy || space < 1}
            aria-label={`Add photos of ${type.name}`}
            onClick={() => input.current?.click()}
          >
            <ImagePlus className="size-4" aria-hidden="true" /> Add photos
          </Button>
          <span className="text-sm text-text-2">
            {type.photos.length} of {SITE_ROOM_PHOTOS_MAX}
          </span>
        </div>
      ) : null}
    </div>
  )
}
