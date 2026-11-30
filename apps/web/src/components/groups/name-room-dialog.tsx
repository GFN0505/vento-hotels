// Add or change the name on one group room (spec "Adding a name"): the guest's name and a phone or
// email. The server finds the group's guest with the same name and contact, or adds them.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type GroupRoom, type GroupView, NAME_TO_COME, newId } from '@vento/shared'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { stayRange } from '../reservations/format'
import { type Contact, ContactFields, EMPTY_CONTACT, readContact } from './contact-fields'

export function NameRoomDialog({
  group,
  room,
  onClose,
}: {
  group: GroupView
  room: GroupRoom
  onClose: () => void
}) {
  const client = useQueryClient()
  const key = useRef(newId())
  const [contact, setContact] = useState<Contact>(EMPTY_CONTACT)
  const [tried, setTried] = useState(false)
  const [failure, setFailure] = useState<string>()
  const save = useMutation({
    mutationFn: (fields: NonNullable<ReturnType<typeof readContact>['fields']>) =>
      api.groups.name({
        idempotencyKey: key.current,
        reservationId: group.id,
        names: [{ stayId: room.stayId, guest: { kind: 'new', fields } }],
      }),
    onSuccess: () => {
      toast.success(
        `${contact.firstName.trim()} ${contact.lastName.trim()} added to ${room.roomTypeName}`,
      )
      void client.invalidateQueries({ queryKey: orpc.groups.key() })
      void client.invalidateQueries({ queryKey: orpc.reservations.key() })
      onClose()
    },
    onError: (error) => {
      setFailure(problemMessage(error))
      key.current = newId()
    },
  })
  const submit = () => {
    setTried(true)
    const read = readContact(contact)
    if (read.fields) save.mutate(read.fields)
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={room.guest ? 'Change name' : 'Add name'}
      description={`${room.roomTypeName} · ${stayRange(room.arrival, room.departure)} · ${room.guest?.name ?? NAME_TO_COME}`}
      footer={
        <>
          <Button className="max-lg:h-11" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            className="max-lg:h-11"
            loading={save.isPending}
            onClick={submit}
          >
            {room.guest ? 'Change name' : 'Add name'}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <ContactFields value={contact} onChange={setContact} tried={tried} />
        {failure ? (
          <p role="alert" className="text-sm text-ro">
            {failure}
          </p>
        ) : null}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Dialog>
  )
}
