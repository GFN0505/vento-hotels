// Add names · rooming list (design #32 GroupRooming): paste the organiser's list, one person per line
// (name, phone or email, room type), see which unnamed room each line fills and what to fix, then add
// them all in one go. Lines with a problem are left out. Upload and the organiser's link come later.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  assignRoomingList,
  type GroupRoom,
  type GroupView,
  newId,
  parseRoomingList,
  ROOMING_LIST_MAX_LINES,
} from '@vento/shared'
import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { TH } from '@/components/settings/table-styles'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'

const EXAMPLE = 'Chiamaka Obi, 0803 555 0101, Deluxe King\nSamuel Tetteh, samuel@example.com'

export function AddNamesSheet({
  group,
  rooms,
  onClose,
}: {
  group: GroupView
  rooms: GroupRoom[]
  onClose: () => void
}) {
  const client = useQueryClient()
  const key = useRef(newId())
  const [text, setText] = useState('')
  const [failure, setFailure] = useState<string>()
  const matched = useMemo(
    () =>
      assignRoomingList(
        parseRoomingList(
          text,
          group.types.map((t) => ({ id: t.roomTypeId, name: t.name, code: t.code })),
        ),
        rooms.map((r) => ({
          stayId: r.stayId,
          roomTypeId: r.roomTypeId,
          roomTypeName: r.roomTypeName,
        })),
      ),
    [text, group.types, rooms],
  )
  const ready = matched.filter((line) => !line.problem && line.stayId)
  const add = useMutation({
    mutationFn: () =>
      api.groups.name({
        idempotencyKey: key.current,
        reservationId: group.id,
        names: ready.map((line) => ({
          stayId: line.stayId as string,
          guest: {
            kind: 'new' as const,
            fields: {
              ...(line.title ? { title: line.title } : {}),
              firstName: line.firstName,
              lastName: line.lastName,
              ...(line.phone ? { phone: line.phone } : {}),
              ...(line.email ? { email: line.email } : {}),
              nationality: 'NG',
            },
          },
        })),
      }),
    onSuccess: (result) => {
      toast.success(result.named === 1 ? '1 name added' : `${result.named} names added`)
      void client.invalidateQueries({ queryKey: orpc.groups.key() })
      void client.invalidateQueries({ queryKey: orpc.reservations.key() })
      onClose()
    },
    onError: (error) => {
      setFailure(problemMessage(error))
      key.current = newId()
    },
  })
  const label = ready.length === 1 ? 'Add 1 name' : `Add ${ready.length} names`
  return (
    <Sheet
      open
      onClose={onClose}
      title="Add names · rooming list"
      description={`${group.groupName} · ${rooms.length === 1 ? '1 room' : `${rooms.length} rooms`} still to name`}
      size="lg"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <span className="text-sm text-text-2">
            {ready.length
              ? `Fills ${ready.length === 1 ? '1 unnamed room' : `${ready.length} unnamed rooms`}. Registration cards print with these names.`
              : 'Paste the list to see the rooms it fills.'}
          </span>
          <div className="flex gap-2">
            <Button className="max-lg:h-11" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              className="max-lg:h-11"
              disabled={ready.length === 0}
              loading={add.isPending}
              onClick={() => add.mutate()}
            >
              {label}
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="rooming-list" className="text-sm font-medium text-text-2">
            The list
          </label>
          <textarea
            id="rooming-list"
            value={text}
            rows={7}
            spellCheck={false}
            aria-describedby="rooming-list-hint"
            placeholder={`e.g.\n${EXAMPLE}`}
            onChange={(event) => {
              setText(event.target.value)
              setFailure(undefined)
            }}
            className="w-full rounded-sm border border-input bg-surface px-3 py-2 font-mono text-base leading-6 focus:border-pri focus:outline-none focus:ring-2 focus:ring-pri-line"
          />
          <span id="rooming-list-hint" className="text-sm text-text-2">
            One person per line: name, phone or email, room type (optional). Up to{' '}
            {ROOMING_LIST_MAX_LINES} lines; we match room types to this group’s rooms.
          </span>
        </div>
        {matched.length ? (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr>
                  <th className={TH}>Name</th>
                  <th className={TH}>Fills</th>
                  <th className={TH}>Check</th>
                </tr>
              </thead>
              <tbody>
                {matched.map((line) => (
                  <tr key={line.line} className="border-b border-border last:border-0">
                    <td className="px-3 py-2.5">
                      {[line.title, line.firstName, line.lastName].filter(Boolean).join(' ') || (
                        <span className="text-text-3">Line {line.line}</span>
                      )}
                    </td>
                    <td className={cn('px-3 py-2.5', !line.roomTypeName && 'text-text-3')}>
                      {line.roomTypeName ?? '–'}
                    </td>
                    <td className="px-3 py-2.5">
                      {line.problem ? (
                        <span className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge tone="amber">Check</StatusBadge>
                          <span className="text-text-2">{line.problem}</span>
                        </span>
                      ) : (
                        <span className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge tone="emerald">OK</StatusBadge>
                          {line.typeText && line.typeName && line.typeText !== line.typeName ? (
                            <span className="text-text-2">
                              “{line.typeText}” → {line.typeName}
                            </span>
                          ) : null}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {failure ? (
          <p role="alert" className="text-sm text-ro">
            {failure}
          </p>
        ) : null}
      </div>
    </Sheet>
  )
}
