// Closing a sheet with changes, by its own Close or Cancel or by the hotel switch, asks first ("Discard
// changes to Acme Energy Ltd?"). The question replaces the sheet's buttons; Discard then closes and
// lets the hotel switch go on.
import { useCallback, useState } from 'react'
import { useLeaveGuard } from '@/components/shell/property-context'
import { Button } from '@/components/ui/button'

export function useGuardedClose(dirty: boolean, onClose: () => void, question: string) {
  // What runs after Discard: nothing more for Cancel, the hotel change for the switch.
  const [asking, setAsking] = useState<{ next: () => void }>()
  useLeaveGuard(
    useCallback(
      (proceed: () => void) => (dirty ? setAsking({ next: proceed }) : proceed()),
      [dirty],
    ),
  )
  return {
    close: () => (dirty ? setAsking({ next: () => undefined }) : onClose()),
    bar: asking ? (
      <div className="flex w-full flex-wrap items-center gap-2" role="alert">
        <p className="grow font-medium">{question}</p>
        <Button onClick={() => setAsking(undefined)} data-autofocus>
          Keep editing
        </Button>
        <Button
          variant="danger"
          onClick={() => {
            const next = asking.next
            setAsking(undefined)
            onClose()
            next()
          }}
        >
          Discard
        </Button>
      </div>
    ) : null,
  }
}
