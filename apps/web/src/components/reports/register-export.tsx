// Print or download the guest register (spec: "Guest register", "Audit events"): the reason first,
// then `reports.exportRegister` records who, the device, the night, the filter, the rows and why,
// and only its answer is printed or downloaded, so no copy leaves Vento unrecorded. Offline it
// can't be recorded, so it waits for a connection.

import { useMutation } from '@tanstack/react-query'
import { formatRateDate, type ReportView } from '@vento/shared'
import { toast } from 'sonner'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { downloadCsv } from './format'
import { printReport } from './print'

export function RegisterExport({
  format,
  view,
  online,
  onClose,
}: {
  format: 'print' | 'csv'
  view: ReportView
  online: boolean
  onClose: () => void
}) {
  const mutation = useMutation(orpc.reports.exportRegister.mutationOptions())
  const night = view.date ?? view.hotel.businessDate
  return (
    <ReasonDialog
      open
      title="Export the guest register"
      description={`${view.hotel.name} · the night of ${formatRateDate(night)}${view.foreignOnly ? ' · foreign nationals only' : ''}`}
      label="Why are you exporting it?"
      hint="Recorded with your name, the device and the night exported, e.g. Police request, Bar Beach division. ID numbers stay masked."
      confirmLabel={format === 'print' ? 'Print register' : 'Download register'}
      pending={mutation.isPending}
      error={
        !online
          ? 'Exporting the register needs a connection so it can be recorded.'
          : mutation.isError
            ? problemMessage(mutation.error)
            : undefined
      }
      blocked={!online}
      onClose={onClose}
      onConfirm={(reason) =>
        mutation.mutate(
          {
            propertyId: view.hotel.id,
            date: night,
            foreignOnly: view.foreignOnly,
            format,
            reason,
          },
          {
            onSuccess: (recorded) => {
              onClose()
              toast.success('Register exported · recorded')
              if (format === 'csv') downloadCsv(recorded)
              else
                printReport(
                  recorded,
                  new Intl.DateTimeFormat('en-GB', {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                    hourCycle: 'h23',
                    timeZone: recorded.hotel.timeZone,
                  }).format(new Date()),
                )
            },
          },
        )
      }
    />
  )
}
