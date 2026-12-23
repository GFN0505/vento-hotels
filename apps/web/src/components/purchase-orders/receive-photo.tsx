// The delivery note photo at the gate: the phone's camera opens straight away; the photo is drawn
// smaller and re-encoded as JPEG on the phone (no location or other metadata), shown as a preview,
// and can be taken again.
import { Camera } from 'lucide-react'
import { useState } from 'react'
import { FaultPhotoProblem, prepareFaultPhoto } from '@/components/maintenance/fault-photo'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import type { ReceivePhoto } from './use-receive-draft'

type Props = {
  photo: ReceivePhoto | undefined
  // From Receive, with the other missing items (D38).
  error?: string | undefined
  onPhoto: (photo: ReceivePhoto | undefined) => void
}

export function DeliveryPhoto({ photo, error, onPhoto }: Props) {
  const [problem, setProblem] = useState<string>()
  const [busy, setBusy] = useState(false)
  const choose = async (file: File | undefined) => {
    if (!file) return
    setProblem(undefined)
    setBusy(true)
    try {
      const prepared = await prepareFaultPhoto(file)
      URL.revokeObjectURL(prepared.preview)
      onPhoto({ base64: prepared.base64, preview: `data:image/jpeg;base64,${prepared.base64}` })
    } catch (error) {
      setProblem(
        error instanceof FaultPhotoProblem ? error.message : "That photo didn't work. Try again.",
      )
    } finally {
      setBusy(false)
    }
  }
  const picker = (label: string) => (
    <label
      className={cn(
        'inline-flex h-12 cursor-pointer items-center gap-2 self-start rounded-sm border border-border-strong bg-surface px-4 font-medium hover:bg-surface-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring',
        error && !photo && 'border-ro-dot ring-3 ring-ro-bg',
      )}
    >
      <Camera className="size-4" aria-hidden="true" />
      {busy ? 'Preparing photo…' : label}
      <input
        type="file"
        accept="image/*"
        capture="environment"
        aria-invalid={error && !photo ? true : undefined}
        className="sr-only"
        disabled={busy}
        onChange={(event) => {
          void choose(event.target.files?.[0])
          event.target.value = ''
        }}
      />
    </label>
  )
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">Delivery note photo</span>
      {photo ? (
        <div className="flex flex-wrap items-center gap-3">
          <img
            src={photo.preview}
            alt="The delivery note"
            width={56}
            height={56}
            className="size-14 rounded-sm border border-border object-cover"
          />
          {picker('Take again')}
          <Button variant="ghost" size="sm" className="h-11" onClick={() => onPhoto(undefined)}>
            Remove
          </Button>
        </div>
      ) : (
        picker('Take photo')
      )}
      <p className="text-sm text-text-2" aria-live="polite">
        {problem || error ? (
          <span className="text-ro">{problem ?? error}</span>
        ) : (
          'Required. Kept private.'
        )}
      </p>
    </div>
  )
}
