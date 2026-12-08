// A menu item's photo for the guests' menu (brick 2c, spec: stage-3-menu-photos.md): pick, resized on
// this device to at most 800px as JPEG (no location data), then uploaded at once, as the booking
// site's photos are. Change replaces it, Remove takes it off. The POS tablet never shows it.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { MENU_PHOTO_MAX_SIDE, type MenuItem } from '@vento/shared'
import { ImagePlus } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { FaultPhotoProblem, prepareFaultPhoto } from '@/components/maintenance/fault-photo'
import { Button } from '@/components/ui/button'
import { api, orpc } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { NEEDS_CONNECTION } from './parts'

const WRONG_FILE = 'Pick a photo (JPEG, PNG or WebP).'

type Props = { propertyId: string; item: MenuItem | undefined; canEdit: boolean }

export function ItemPhoto({ propertyId, item, canEdit }: Props) {
  const online = useOnline()
  const queryClient = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const [url, setUrl] = useState(item?.photoUrl ?? null)
  const [preparing, setPreparing] = useState(false)
  const saved = (message: string) => (next: MenuItem) => {
    setUrl(next.photoUrl)
    toast.success(message)
    void queryClient.invalidateQueries({ queryKey: orpc.pos.key() })
  }
  const upload = useMutation({
    mutationFn: (ask: Parameters<typeof api.pos.setItemPhoto>[0]) => api.pos.setItemPhoto(ask),
    onSuccess: saved('Photo saved. Guests see it on the menu.'),
    onError: (error) => toast.error(apiMessage(error, ['STORAGE_OFF', 'PHOTO_INVALID'])),
  })
  const remove = useMutation({
    mutationFn: (ask: { propertyId: string; id: string }) => api.pos.removeItemPhoto(ask),
    onSuccess: saved('Photo removed'),
    onError: (error) => toast.error(apiMessage(error)),
  })

  async function picked(file: File | undefined) {
    if (!file || !item) return
    setPreparing(true)
    try {
      const photo = await prepareFaultPhoto(file, WRONG_FILE, MENU_PHOTO_MAX_SIDE)
      URL.revokeObjectURL(photo.preview)
      upload.mutate({ propertyId, id: item.id, data: photo.base64 })
    } catch (error) {
      toast.error(error instanceof FaultPhotoProblem ? error.message : WRONG_FILE)
    } finally {
      setPreparing(false)
      if (input.current) input.current.value = ''
    }
  }

  const name = item?.name ?? 'this item'
  const hint = !item
    ? 'Save the item first, then add its photo.'
    : 'Shown on the menu on guests’ phones only, not on the tablets.'
  return (
    <section aria-labelledby="item-photo" className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h3 id="item-photo" className="font-semibold">
          Photo <span className="font-normal text-text-3">(optional)</span>
        </h3>
        <p className="text-sm text-text-2">{hint}</p>
      </div>
      <div className="flex items-center gap-4">
        <div className="size-24 flex-none overflow-hidden rounded-md border border-border bg-surface-2">
          {url ? (
            <img src={url} alt={name} className="size-full object-cover" />
          ) : (
            <div className="grid size-full place-items-center text-text-3">
              <ImagePlus className="size-6" aria-hidden="true" />
              <span className="sr-only">No photo yet</span>
            </div>
          )}
        </div>
        {item && canEdit ? (
          <div className="flex flex-wrap gap-2">
            <input
              ref={input}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              data-testid="item-photo-file"
              onChange={(event) => void picked(event.currentTarget.files?.[0])}
            />
            <Button
              className="max-lg:h-11"
              disabled={!online}
              title={online ? undefined : NEEDS_CONNECTION}
              loading={preparing || upload.isPending}
              aria-label={url ? `Change photo of ${name}` : `Add photo of ${name}`}
              onClick={() => input.current?.click()}
            >
              {url ? 'Change' : 'Add photo'}
            </Button>
            {url ? (
              <Button
                variant="ghost"
                className="max-lg:h-11"
                disabled={!online}
                title={online ? undefined : NEEDS_CONNECTION}
                loading={remove.isPending}
                aria-label={`Remove photo of ${name}`}
                onClick={() => remove.mutate({ propertyId, id: item.id })}
              >
                Remove
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  )
}
