// Settings › Housekeeping › Checklists (spec: stage-2-attendant-rooms.md, plan ⚑ 6): each room
// type's departure and stayover lists, as attendants see them in My rooms. Edit opens both lists,
// one item per line; a type without its own list uses the standard one. Needs a connection.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  CHECKLIST_ITEM_MAX,
  CHECKLIST_MAX_ITEMS,
  type ChecklistKind,
  type RoomCredits,
} from '@vento/shared'
import { ListChecks } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'

type RoomType = RoomCredits['roomTypes'][number]

const KINDS: { kind: ChecklistKind; label: string }[] = [
  { kind: 'departure', label: 'Departure' },
  { kind: 'stayover', label: 'Stayover' },
]

export function ChecklistsCard({ data }: { data: RoomCredits }) {
  const [editing, setEditing] = useState<RoomType>()
  const online = useOnline()
  return (
    <Card>
      <div className="border-b border-border px-4 py-3.5">
        <h2 className="font-semibold">Checklists</h2>
        <p className="text-sm text-text-2">
          What attendants tick in each room on My rooms: a full list when a guest leaves, a shorter
          one for a stayover.
        </p>
      </div>
      <ul>
        {data.roomTypes.map((type) => (
          <li
            key={type.id}
            className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 last:border-0"
          >
            <span className="flex min-w-0 grow flex-col">
              <span className="font-medium">{type.name}</span>
              <span className="num text-sm text-text-3">
                {KINDS.map(
                  ({ kind, label }) =>
                    `${label} ${type.checklists[kind].length}${type.checklists.standard[kind] ? ' (standard)' : ''}`,
                ).join(' · ')}
              </span>
            </span>
            {data.canEdit ? (
              <Button
                className="max-lg:h-11"
                disabled={!online}
                title={online ? undefined : 'Editing checklists needs a connection.'}
                onClick={() => setEditing(type)}
              >
                <ListChecks className="size-4" aria-hidden="true" />
                Edit
                <span className="sr-only"> {type.name} checklists</span>
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {editing ? (
        <EditChecklists
          key={editing.id}
          hotelId={data.hotel.id}
          type={editing}
          onClose={() => setEditing(undefined)}
        />
      ) : null}
    </Card>
  )
}

const toLines = (items: readonly string[]) => items.join('\n')
const toItems = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

function problemOf(text: string): string | undefined {
  const items = toItems(text)
  if (items.length === 0) return 'Add at least one item.'
  if (items.length > CHECKLIST_MAX_ITEMS) return `Up to ${CHECKLIST_MAX_ITEMS} items.`
  const long = items.find((item) => item.length > CHECKLIST_ITEM_MAX)
  return long ? `Keep each item under ${CHECKLIST_ITEM_MAX} characters.` : undefined
}

function EditChecklists({
  hotelId,
  type,
  onClose,
}: {
  hotelId: string
  type: RoomType
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [text, setText] = useState<Record<ChecklistKind, string>>({
    departure: toLines(type.checklists.departure),
    stayover: toLines(type.checklists.stayover),
  })
  const [shown, setShown] = useState<Record<ChecklistKind, string | undefined>>({
    departure: undefined,
    stayover: undefined,
  })
  const save = useMutation({
    mutationFn: async () => {
      for (const { kind } of KINDS) {
        const items = toItems(text[kind])
        if (items.join('\n') === type.checklists[kind].join('\n')) continue
        await api.housekeeping.setChecklist({
          propertyId: hotelId,
          roomTypeId: type.id,
          kind,
          items,
        })
      }
    },
    onSuccess: () => {
      toast.success(`${type.name}: checklists saved`)
      void queryClient.invalidateQueries({ queryKey: orpc.housekeeping.key() })
      onClose()
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  const submit = () => {
    const problems = {
      departure: problemOf(text.departure),
      stayover: problemOf(text.stayover),
    }
    setShown(problems)
    if (problems.departure || problems.stayover) {
      document
        .getElementById(problems.departure ? 'checklist-departure' : 'checklist-stayover')
        ?.focus()
      return
    }
    save.mutate()
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${type.name} checklists`}
      description="One item per line, up to 20. Attendants see them from their next room."
      footer={
        <>
          <Button size="lg" onClick={onClose}>
            Cancel
          </Button>
          <Button size="lg" variant="primary" loading={save.isPending} onClick={submit}>
            Save checklists
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {KINDS.map(({ kind, label }) => (
          <ListField
            key={kind}
            id={`checklist-${kind}`}
            label={`${label} checklist`}
            value={text[kind]}
            error={shown[kind]}
            onChange={(value) => {
              setText((now) => ({ ...now, [kind]: value }))
              if (shown[kind]) setShown((now) => ({ ...now, [kind]: problemOf(value) }))
            }}
          />
        ))}
      </div>
    </Dialog>
  )
}

function ListField({
  id,
  label,
  value,
  error,
  onChange,
}: {
  id: string
  label: string
  value: string
  error: string | undefined
  onChange: (value: string) => void
}) {
  const hintId = useId()
  const count = toItems(value).length
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-text-2">
        {label}
      </label>
      <textarea
        id={id}
        rows={8}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={hintId}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          'w-full rounded-sm border border-input bg-surface px-2.5 py-2 text-[16px] leading-relaxed lg:text-base',
          'focus:border-ring focus:ring-3 focus:ring-pri-line focus-visible:outline-none',
          'aria-invalid:border-ro-dot aria-invalid:ring-3 aria-invalid:ring-ro-bg',
        )}
      />
      <span id={hintId} className={cn('num text-sm', error ? 'text-ro' : 'text-text-3')}>
        {error ?? `${count} ${count === 1 ? 'item' : 'items'} · e.g. Strip and remake bed`}
      </span>
    </div>
  )
}
