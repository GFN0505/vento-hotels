// Print receipt (bug report P3-9): one audited print per press, from the server's records (the first
// is the original, later ones say REPRINT · copy n). Needs a connection: a payment still waiting to
// sync has no record to print from yet.
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { printPaymentReceipt } from './receipt-print'

export const RECEIPT_OFFLINE = "Print available when you're back online."

export function printReceiptFor(paymentIds: string[]) {
  return api.payments
    .receipt({ paymentIds })
    .then(printPaymentReceipt)
    .catch((error: unknown) => {
      toast.error(problemMessage(error))
    })
}

export function usePrintReceipt() {
  const mutation = useMutation({
    mutationFn: (paymentId: string) => api.payments.receipt({ paymentIds: [paymentId] }),
    onSuccess: printPaymentReceipt,
    onError: (error) => toast.error(problemMessage(error)),
  })
  return {
    print: (paymentId: string) => mutation.mutate(paymentId),
    printing: mutation.isPending ? mutation.variables : undefined,
  }
}
