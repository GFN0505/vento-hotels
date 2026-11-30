// "Close 25 Nov 2026 at Kora Victoria Island?" (spec: Run confirm): what posts, with taxes, that
// the date moves on and charges can't be unposted; the go-live sentence on a hotel's first audit.
import { formatRateDate, type NightAuditState } from '@vento/shared'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { NEEDS_CONNECTION, shortDate } from './model'
import { confirmText } from './run-model'

type Props = {
  open: boolean
  state: NightAuditState
  online: boolean
  pending: boolean
  onClose: () => void
  onRun: () => void
}

export function RunConfirm({ open, state, online, pending, onClose, onRun }: Props) {
  const D = state.hotel.businessDate
  return (
    <Dialog
      open={open}
      onClose={() => (pending ? undefined : onClose())}
      title={`Close ${formatRateDate(D)} at ${state.hotel.name}?`}
      footer={
        <>
          <Button onClick={onClose} disabled={pending} data-autofocus>
            Not yet
          </Button>
          <Button variant="primary" disabled={!online} loading={pending} onClick={onRun}>
            Run audit and close {shortDate(D)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {confirmText(state).map((line) => (
          <p key={line} className="text-text-2">
            {line}
          </p>
        ))}
        {online ? null : <p className="text-sm text-text-3">{NEEDS_CONNECTION}</p>}
      </div>
    </Dialog>
  )
}
