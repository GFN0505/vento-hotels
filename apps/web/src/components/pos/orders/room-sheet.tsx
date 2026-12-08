// Post to room (spec: docs/specs/stage-3-post-to-room.md, design #11 POSPay): the waiter types the
// room, the screen names the guest ("Room 502 · Mr Daniel Mensah · in house") from the tablet's
// saved in-house list, and one tap charges the bill to the room and prints it with a signature
// line. There is no guest PIN. A room the desk switched off says so; the server re-checks at sync.
// A room-service order's room is filled in already.
import { useQuery } from '@tanstack/react-query'
import { type PosCheck, roomChargesBlockedWords, roomLineWords, totalWords } from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { orpc } from '@/lib/api'
import { useOnline } from '@/offline/connection'
import { printRoomSlip } from './bill-print'
import type { PosCommands } from './use-pos'

type Props = {
  check: PosCheck
  place: string
  where: { outlet: string; place: string; timeZone: string }
  propertyId: string
  commands: PosCommands
  onClose: () => void
  onDone: () => void
}

export function RoomSheet({ check, place, where, propertyId, commands, onClose, onDone }: Props) {
  const online = useOnline()
  // Read again each time the sheet opens, so a switch the desk just changed is seen; offline the saved
  // copy answers.
  const list = useQuery({
    ...orpc.pos.inHouse.queryOptions({ input: { propertyId } }),
    staleTime: 0,
    refetchOnMount: 'always',
  })
  // A room-service order (brick 6b) starts at its own room.
  const [typed, setTyped] = useState(check.room?.number ?? '')
  const [busy, setBusy] = useState(false)
  const number = typed.trim()
  const rooms = list.data?.rooms
  const here = rooms?.filter((row) => row.roomNumber === number) ?? []
  const room = number
    ? (here.find((row) => row.stayId === check.room?.stayId) ?? here[0])
    : undefined
  const blocked = room && !room.roomChargesAllowed
  const loading = list.isPending && online
  const notSaved = !rooms && !loading

  const message = !number
    ? undefined
    : room
      ? blocked
        ? roomChargesBlockedWords(room.roomNumber)
        : undefined
      : rooms
        ? `No guest is in house in room ${number}.`
        : undefined

  const submit = async () => {
    if (!room || blocked) return
    setBusy(true)
    await commands.postToRoom(check, place, room)
    printRoomSlip({ ...check, status: 'posted_to_room' }, where, room)
    toast.success(`Posted to room ${room.roomNumber}. The guest signs the printed bill.`)
    onDone()
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Post to room"
      description={
        <span className="num">
          {place} · {totalWords(check.total)}
        </span>
      }
      footer={
        <>
          <Button size="xl" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="xl"
            variant="primary"
            loading={busy}
            disabled={!room || Boolean(blocked)}
            onClick={() => void submit()}
          >
            Post and print
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          label="Room number"
          inputMode="numeric"
          autoFocus={!check.room}
          // A room-service order goes to its own room only (brick 6b).
          readOnly={Boolean(check.room)}
          hint={check.room ? 'This order is for this room.' : undefined}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
        {room && !blocked ? (
          <p className="num font-medium" role="status">
            {roomLineWords(room)}
          </p>
        ) : null}
        {room && !blocked ? (
          <p className="text-sm text-text-2">Ask the guest's name. They sign the printed bill.</p>
        ) : null}
        {message ? (
          <p role="alert" className="text-ro">
            {message}
          </p>
        ) : null}
        {notSaved ? (
          <p role="alert" className="text-ro">
            The in-house list isn't on this tablet yet. Connect once to load it.
          </p>
        ) : null}
      </div>
    </Dialog>
  )
}
