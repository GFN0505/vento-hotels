// D43: warns as soon as the supplier and invoice number are both entered that the supplier already
// has a bill with that number (capitals and spaces aside), so it isn't entered and paid twice. The
// save refuses it again on the server.
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { orpc } from '@/lib/api'

// Waits until typing pauses, so each keystroke isn't a request.
function useSettled(value: string, ms = 400): string {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}

export function useBillNumberTaken(supplierId: string, invoice: string, billId?: string) {
  const number = useSettled(invoice.trim())
  const check = useQuery({
    ...orpc.bills.numberTaken.queryOptions({
      input: { supplierId, supplierInvoiceNumber: number, ...(billId ? { billId } : {}) },
    }),
    enabled: Boolean(supplierId) && number.length > 0,
  })
  return number === invoice.trim() ? (check.data?.taken ?? null) : null
}

// "Bariga Fresh Fish Ltd already has bill INV-2041. Check it isn't the same invoice."
export const takenWords = (supplier: string, invoice: string) =>
  `${supplier} already has bill ${invoice}. Check it isn't the same invoice before you go on.`
