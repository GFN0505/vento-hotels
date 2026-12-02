// Small pieces My rooms and the room view share (spec: stage-2-attendant-rooms.md).
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import type { ShownShiftRoom } from './my-rooms-model'

// Start on a room whose guest hasn't checked out asks first (walkthrough, What can go wrong); the
// answer travels with Start and is recorded.
export function GuestMayBeIn({
  room,
  onClose,
  onStart,
}: {
  room: ShownShiftRoom | undefined
  onClose: () => void
  onStart: (room: ShownShiftRoom) => void
}) {
  return (
    <Dialog
      open={Boolean(room)}
      onClose={onClose}
      title="Guest may still be in the room. Start anyway?"
      description={room ? `${room.number} is due out today and hasn't checked out yet.` : null}
      footer={
        <>
          <Button size="xl" onClick={onClose}>
            Not now
          </Button>
          <Button size="xl" variant="primary" onClick={() => room && onStart(room)}>
            Start anyway
          </Button>
        </>
      }
    >
      <p className="text-text-2">Knock and announce yourself. Your answer is recorded.</p>
    </Dialog>
  )
}

// The time now, every 30 seconds, for the cleaning timer.
export function useNow() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}
