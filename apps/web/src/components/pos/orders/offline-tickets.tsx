// Send with no connection (Stage 3 brick 3, plan ⚑ 3 (c)): the kitchen display can't get the order
// until the tablet syncs, so the tablet prints the tickets on its own printer from its own copy of
// the check, and records each print (`print.ticket`, after the Send in the outbox). The browser can't
// tell whether paper came out, so the tickets stay on screen to read out or take to the kitchen.
import type { KitchenTicket } from '@vento/shared'
import { useEffect, useRef } from 'react'
import { printTickets, ticketsHtml } from '@/components/kitchen/ticket-print'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'

type Props = {
  tickets: KitchenTicket[]
  // The hotel's, for the times on the ticket.
  timeZone: string
  onPrinted: () => void
  onClose: () => void
}

export function OfflineTickets({ tickets, timeZone, onPrinted, onClose }: Props) {
  const print = () => {
    printTickets(tickets, timeZone)
    onPrinted()
  }
  // Printed once as the dialog opens.
  const printed = useRef(false)
  useEffect(() => {
    if (printed.current) return
    printed.current = true
    printTickets(tickets, timeZone)
    onPrinted()
  }, [tickets, timeZone, onPrinted])
  return (
    <Dialog
      open
      onClose={onClose}
      title="Kitchen tickets printed here"
      description="You're offline, so the kitchen display gets this order when you're back online. If nothing came out of the printer, take these tickets to the kitchen."
      footer={
        <>
          <Button onClick={print}>Print again</Button>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <iframe
        title="Kitchen tickets"
        srcDoc={ticketsHtml(tickets, timeZone)}
        className="h-72 w-full rounded-sm border border-border bg-surface"
      />
    </Dialog>
  )
}
