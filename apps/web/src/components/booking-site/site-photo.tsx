// The booking site's cover photo (a room type's are in room-photos.tsx): pick, resized on this device first (at most
// 1600px, JPEG, no location data, as fault photos are), then uploaded at once. Remove takes it off.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { BookingSiteSettings } from '@vento/shared'
import { ImagePlus } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { FaultPhotoProblem, prepareFaultPhoto } from '@/components/maintenance/fault-photo'
import { Button } from '@/components/ui/button'
import { orpc } from '@/lib/api'
import { apiMessage } from '@/lib/errors'

export const WRONG_FILE = 'Pick a photo (JPEG, PNG or WebP).'

type Props = {
  propertyId: string
  url: string | null
  label: string
  canWrite: boolean
}

export function SitePhoto({ propertyId, url, label, canWrite }: Props) {
  const queryClient = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const [preparing, setPreparing] = useState(false)
  const key = orpc.bookingSite.get.queryKey({ input: { propertyId } })
  const saved = (settings: BookingSiteSettings) => queryClient.setQueryData(key, settings)
  const upload = useMutation(
    orpc.bookingSite.setPhoto.mutationOptions({
      onSuccess: (settings) => {
        saved(settings)
        toast.success('Photo saved')
      },
      onError: (error) => toast.error(apiMessage(error, ['STORAGE_OFF'])),
    }),
  )
  const remove = useMutation(
    orpc.bookingSite.removePhoto.mutationOptions({
      onSuccess: (settings) => {
        saved(settings)
        toast.success('Photo removed')
      },
      onError: (error) => toast.error(apiMessage(error)),
    }),
  )

  async function picked(file: File | undefined) {
    if (!file) return
    setPreparing(true)
    try {
      const photo = await prepareFaultPhoto(file, WRONG_FILE)
      URL.revokeObjectURL(photo.preview)
      upload.mutate({ propertyId, contentType: 'image/jpeg', data: photo.base64 })
    } catch (error) {
      toast.error(error instanceof FaultPhotoProblem ? error.message : WRONG_FILE)
    } finally {
      setPreparing(false)
      if (input.current) input.current.value = ''
    }
  }

  const busy = preparing || upload.isPending
  return (
    <div className="flex flex-col gap-2">
      <div className="h-40 w-full overflow-hidden rounded-md border border-border bg-surface-2">
        {url ? (
          <img src={url} alt={label} className="size-full object-cover" />
        ) : (
          <div className="grid size-full place-items-center text-text-3">
            <ImagePlus className="size-6" aria-hidden="true" />
            <span className="sr-only">No photo yet</span>
          </div>
        )}
      </div>
      {canWrite ? (
        <div className="flex flex-wrap gap-2">
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => void picked(event.currentTarget.files?.[0])}
          />
          <Button
            size="sm"
            className="max-lg:h-11"
            loading={busy}
            aria-label={`${url ? 'Change' : 'Add'} ${label.toLowerCase()}`}
            onClick={() => input.current?.click()}
          >
            {url ? 'Change' : 'Add photo'}
          </Button>
          {url ? (
            <Button
              size="sm"
              variant="ghost"
              className="max-lg:h-11"
              loading={remove.isPending}
              aria-label={`Remove ${label.toLowerCase()}`}
              onClick={() => remove.mutate({ propertyId })}
            >
              Remove
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
