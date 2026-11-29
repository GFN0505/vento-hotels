// The check-out sheet's last step after a settlement to the city ledger (spec: "Check out a corporate
// guest"): what happened, then Print invoice (one audited print each press) and Print folio.
import type { CheckedOut } from '@vento/shared'
import { CircleCheck, Printer } from 'lucide-react'
import { toast } from 'sonner'
import { PRINT_OFFLINE, usePrintInvoice } from '@/components/corporate/print'
import { printFolio } from '@/components/folio/folio-print'
import { naira } from '@/components/folio/format'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { problemMessage } from '@/lib/errors'

export function CheckedOutStep({
  done,
  stayId,
  online,
}: {
  done: CheckedOut
  stayId: string
  online: boolean
}) {
  const { print, printing } = usePrintInvoice()
  const invoice = done.invoice
  return (
    <div className="flex flex-col items-start gap-4" role="status">
      <span className="grid size-11 place-items-center rounded-xl bg-em-bg text-em ring-1 ring-border">
        <CircleCheck className="size-5" aria-hidden="true" />
      </span>
      <div className="flex flex-col gap-1">
        <p className="text-[15px] font-semibold">
          {done.guestName} checked out of {done.roomNumber}
        </p>
        {invoice ? (
          <p className="num text-text-2">
            Invoice {invoice.number} to {invoice.accountName} · {naira(invoice.amount)}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {invoice ? (
          <Button
            variant="primary"
            className="max-lg:h-11"
            disabled={!online}
            title={online ? undefined : PRINT_OFFLINE}
            loading={printing === invoice.id}
            onClick={() => print(invoice.id)}
          >
            <Printer className="size-4" aria-hidden="true" />
            Print invoice
          </Button>
        ) : null}
        <Button
          className="max-lg:h-11"
          disabled={!online}
          title={online ? undefined : PRINT_OFFLINE}
          onClick={() =>
            void api.folios
              .print({ stayId, letter: 'A' })
              .then(printFolio)
              .catch((error: unknown) => toast.error(problemMessage(error)))
          }
        >
          <Printer className="size-4" aria-hidden="true" />
          Print folio
        </Button>
      </div>
    </div>
  )
}
