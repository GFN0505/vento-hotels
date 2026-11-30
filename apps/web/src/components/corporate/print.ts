// Printing city ledger documents (spec: "Print", printing skill): every Print asks the API for a new
// 5-minute link, which records one print (original, then "REPRINT · copy 2"); a link is never
// reused. Invoices open in the print dialog; statements download as a PDF or print.
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { printPdf } from '@/components/front-desk/print-card'
import { api } from '@/lib/api'
import { problemMessage } from '@/lib/errors'

export const PRINT_OFFLINE = "Print available when you're back online."

export function downloadPdf(url: string, filename: string) {
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.rel = 'noopener'
  document.body.append(link)
  link.click()
  link.remove()
}

// Print invoice: one audited print per press.
export function usePrintInvoice() {
  const mutation = useMutation({
    mutationFn: (invoiceId: string) => api.documents.invoiceLink({ invoiceId }),
    onSuccess: (link) => printPdf(link.url),
    onError: (error) => toast.error(problemMessage(error)),
  })
  return {
    print: (invoiceId: string) => mutation.mutate(invoiceId),
    printing: mutation.isPending ? mutation.variables : undefined,
  }
}
