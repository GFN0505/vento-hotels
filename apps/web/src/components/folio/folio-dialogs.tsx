// Add folio B (a corporate account, or a second payer by name) and Reverse check-out (a GM, the same business date, with a
// reason, never their own).
import { useQueryClient } from '@tanstack/react-query'
import {
  type AddFolioBInput,
  newId,
  payerNameSchema,
  REVERSE_CHECK_OUT_REASONS,
} from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { AccountPicker, type Picked } from '@/components/corporate/account-picker'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { ReasonPills } from './reason-pills'

export function AddFolioB({
  stayId,
  propertyId,
  onClose,
  onDone,
}: {
  stayId: string
  propertyId: string
  onClose: () => void
  onDone: () => void
}) {
  const client = useQueryClient()
  const [kind, setKind] = useState<'account' | 'payer'>('account')
  const [account, setAccount] = useState<Picked>()
  const [name, setName] = useState('')
  const [problem, setProblem] = useState<string>()
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    let input: AddFolioBInput
    if (kind === 'account') {
      if (!account) return setProblem('Pick the corporate account that pays.')
      input = { stayId, corporateAccountId: account.id }
    } else {
      const parsed = payerNameSchema.safeParse(name)
      if (!parsed.success) return setProblem(parsed.error.issues[0]?.message)
      input = { stayId, payerName: parsed.data }
    }
    setBusy(true)
    try {
      await api.folios.addB(input)
      toast.success(
        kind === 'account' && account ? `Folio B · ${account.name} added` : 'Folio B added',
      )
      void client.invalidateQueries({ queryKey: orpc.folios.key() })
      onDone()
      onClose()
    } catch (error) {
      setProblem(problemMessage(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title="Add folio B"
      description="For a second payer: a corporate account, or anyone else by name"
      className="max-w-[520px]"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button className="max-lg:h-11" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            className="max-lg:h-11"
            loading={busy}
            onClick={() => void submit()}
          >
            Add folio B
          </Button>
        </div>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <Segmented
          label="Who pays"
          hideLabel
          value={kind}
          options={[
            { value: 'account', label: 'A corporate account' },
            { value: 'payer', label: 'Another payer' },
          ]}
          onChange={(next) => {
            setKind(next)
            setProblem(undefined)
          }}
        />
        {kind === 'account' ? (
          <AccountPicker
            label="Corporate account"
            hint="Its credit line shows on Folio B; room nights go to it by routing."
            propertyId={propertyId}
            value={account}
            onChange={(picked) => {
              setAccount(picked)
              setProblem(undefined)
            }}
            error={problem}
            autoFocus
          />
        ) : (
          <Field
            label="Payer name"
            hint="e.g. Lumière SARL"
            maxLength={60}
            autoFocus
            value={name}
            error={problem}
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </form>
    </Dialog>
  )
}

export function ReverseCheckOut({
  stayId,
  guestName,
  roomNumber,
  invoice,
  onClose,
}: {
  stayId: string
  guestName: string
  roomNumber: string | null
  // The company folio's invoice, voided with the reversal (brick 12).
  invoice: { number: string; accountName: string } | null
  onClose: () => void
}) {
  const client = useQueryClient()
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [key] = useState(newId)
  const submit = async () => {
    if (reason.trim().length < 3) return setProblem('Add a reason.')
    setBusy(true)
    try {
      await api.checkOut.reverse({ idempotencyKey: key, stayId, reason: reason.trim() })
      toast.success('Check-out reversed')
      void client.invalidateQueries({ queryKey: orpc.folios.key() })
      void client.invalidateQueries({ queryKey: orpc.corporate.key() })
      void client.invalidateQueries({ queryKey: orpc.frontDesk.key() })
      onClose()
    } catch (error) {
      setProblem(problemMessage(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Reverse check-out for ${guestName}?`}
      description={`They go back in house${roomNumber ? ` in Room ${roomNumber}` : ''} and the folios reopen. Recorded with your name. The owner sees this in tomorrow's report.`}
      className="max-w-[520px]"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button className="max-lg:h-11" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            className="max-lg:h-11"
            loading={busy}
            onClick={() => void submit()}
          >
            Reverse check-out
          </Button>
        </div>
      }
    >
      {invoice ? (
        <p className="mb-4 rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
          Invoice {invoice.number} to {invoice.accountName} will be voided. It keeps its number.
        </p>
      ) : null}
      <ReasonPills
        reasons={REVERSE_CHECK_OUT_REASONS}
        value={reason}
        onChange={setReason}
        error={problem}
      />
    </Dialog>
  )
}
