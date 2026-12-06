// Open check-in (spec: stage-1-front-desk-check-in, "needs attention"): the front desk on the
// check-in's hotel, with that arrival's check-in sheet open to do it again.
import { useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { toast } from 'sonner'
import { useProperty } from '@/components/shell/property-context'
import type { CheckInCommand } from '@/offline/outbox'

export function useOpenCheckIn() {
  const navigate = useNavigate()
  const { current, allHotels, select, properties } = useProperty()
  return useCallback(
    (item: CheckInCommand) => {
      if (!properties.some((hotel) => hotel.id === item.input.propertyId)) {
        toast("You can't open that hotel's front desk any more. Ask your GM.")
        return
      }
      if (allHotels || current?.id !== item.input.propertyId) select(item.input.propertyId)
      void navigate({ to: '/front-desk', search: { tab: 'arrivals', stay: item.input.stayId } })
    },
    [allHotels, current?.id, navigate, properties, select],
  )
}
