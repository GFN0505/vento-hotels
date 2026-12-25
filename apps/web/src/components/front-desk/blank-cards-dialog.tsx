// Print blank cards (paper-first check-in): 1 to 50 blank registration cards with the hotel's name,
// address and logo, as one A4 PDF in the print dialog. The guest fills one in at a busy moment
// while the desk checks them in with Finish details later. Each print is recorded (who, how many).
import { BLANK_CARDS_MAX } from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { api } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { copiesProblem } from './finish-words'
import { printPdf } from './print-card'

const COPIES_KEY = 'vento.blankCards'

function rememberedCopies(): string {
  try {
    return localStorage.getItem(COPIES_KEY) ?? '10'
  } catch {
    return '10'
  }
}

export function BlankCardsDialog({
  propertyId,
  hotelName,
  onClose,
}: {
  propertyId: string
  hotelName: string
  onClose: () => void
}) {
  const online = useOnline()
  const [copies, setCopies] = useState(rememberedCopies)
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<string>()
  const problem = copiesProblem(copies)

  async function print() {
    setTried(true)
    setFailure(undefined)
    if (problem || saving) return
    setSaving(true)
    try {
      const done = await api.documents.blankCards({ propertyId, copies: Number(copies) })
      try {
        localStorage.setItem(COPIES_KEY, copies)
      } catch {
        // Storage blocked: 10 next time.
      }
      printPdf(done.url)
      toast.success(`${copies} blank ${copies === '1' ? 'card' : 'cards'} sent to print`)
      onClose()
    } catch (error) {
      setFailure(problemMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      onClose={() => (saving ? undefined : onClose())}
      title="Print blank cards"
      description={`Registration cards for ${hotelName} to fill in by hand, one A4 page each. Type them in later with Finish registration.`}
      footer={
        <>
          <span className="grow" />
          {!online ? (
            <span className="text-sm text-text-3">Printing needs a connection.</span>
          ) : null}
          <Button onClick={onClose} disabled={saving} className="max-lg:h-11">
            Cancel
          </Button>
          <Button
            variant="primary"
            className="max-lg:h-11"
            disabled={!online}
            loading={saving}
            onClick={() => void print()}
          >
            Print {problem ? '' : `${copies} `}
            {copies === '1' ? 'card' : 'cards'}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          void print()
        }}
      >
        {failure ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {failure}
          </p>
        ) : null}
        <Field
          label="How many cards"
          type="number"
          inputMode="numeric"
          min={1}
          max={BLANK_CARDS_MAX}
          step={1}
          value={copies}
          hint={`1 to ${BLANK_CARDS_MAX}`}
          error={tried ? problem : undefined}
          validate={copiesProblem}
          onChange={(event) => setCopies(event.target.value)}
          data-autofocus
          className="w-32"
        />
      </form>
    </Dialog>
  )
}
