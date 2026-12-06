// Room check times in Settings › Housekeeping (spec rule 1, plan ⚑ 9): per hotel, wall-clock in the
// hotel's time zone, one to six. The GM changes them (a personal sign-in); others read them.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { checkTimesSchema, ROOM_CHECK_TIMES_MAX } from '@vento/shared'
import { Plus, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { timesWords } from './model'

export function CheckTimesCard({ propertyId }: { propertyId: string }) {
  const online = useOnline()
  const queryClient = useQueryClient()
  const query = useQuery(orpc.roomChecks.times.queryOptions({ input: { propertyId } }))
  const [times, setTimes] = useState<string[]>([])
  const [problem, setProblem] = useState<string>()
  useEffect(() => {
    if (query.data) setTimes(query.data.times)
  }, [query.data])
  const save = useMutation({
    mutationFn: (next: string[]) => api.roomChecks.setTimes({ propertyId, times: next }),
    onSuccess: (saved) => {
      toast.success(`Room checks at ${timesWords(saved.times)}`)
      void queryClient.invalidateQueries({ queryKey: orpc.roomChecks.key() })
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  if (!query.data) return null
  const canEdit = query.data.canEdit
  const changed = times.join() !== query.data.times.join()
  const submit = () => {
    const parsed = checkTimesSchema.safeParse(times)
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message)
      return
    }
    setProblem(undefined)
    save.mutate(parsed.data)
  }
  return (
    <Card>
      <div className="border-b border-border px-4 py-3.5">
        <h2 className="font-semibold">Room check times</h2>
        <p className="text-sm text-text-2">
          Attendants walk their floors at these times and mark each room. A check not done 30
          minutes after its time shows on the board.
        </p>
      </div>
      {canEdit ? (
        <form
          className="flex flex-col gap-3 px-4 py-4"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <ul className="flex flex-wrap gap-2">
            {times.map((time, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: times are edited in place; the place is the identity.
              <li key={index} className="flex items-center gap-1">
                <input
                  type="time"
                  aria-label={`Check time ${index + 1}`}
                  value={time}
                  required
                  onChange={(event) =>
                    setTimes((now) => now.map((t, i) => (i === index ? event.target.value : t)))
                  }
                  className="num h-11 rounded-sm border border-input bg-surface px-2.5 text-[16px] text-text focus:border-ring focus:ring-3 focus:ring-pri-line focus-visible:outline-none lg:h-9 lg:text-[15px]"
                />
                {times.length > 1 ? (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Remove ${time || `check time ${index + 1}`}`}
                    onClick={() => setTimes((now) => now.filter((_, i) => i !== index))}
                  >
                    <X className="size-4" aria-hidden="true" />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {problem ? (
            <p role="alert" className="text-sm text-ro">
              {problem}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {times.length < ROOM_CHECK_TIMES_MAX ? (
              <Button className="max-lg:h-11" onClick={() => setTimes((now) => [...now, '12:00'])}>
                <Plus className="size-4" aria-hidden="true" />
                Add a time
              </Button>
            ) : null}
            <Button
              type="submit"
              variant="primary"
              className="max-lg:h-11"
              disabled={!changed || !online}
              loading={save.isPending}
            >
              Save check times
            </Button>
          </div>
        </form>
      ) : (
        <p className="num px-4 py-3.5 text-text-2">
          {timesWords(query.data.times)} · the GM changes them
        </p>
      )}
    </Card>
  )
}
