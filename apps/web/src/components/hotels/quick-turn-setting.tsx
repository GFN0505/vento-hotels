// The group's quick-turn threshold (spec: stage-2-quick-turns.md, rule 1; plan ⚑ 11), under the
// hotels list with All hotels: a stay checked out within this many hours of check-in shows as a
// quick turn in the owner's report. People who manage the group's setup change it; it's audited.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { QUICK_TURN_HOURS_MAX, QUICK_TURN_HOURS_MIN } from '@vento/shared'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field } from '@/components/ui/field'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'

const problemOf = (value: string) => {
  const n = Number(value)
  return Number.isInteger(n) && n >= QUICK_TURN_HOURS_MIN && n <= QUICK_TURN_HOURS_MAX
    ? undefined
    : `Use ${QUICK_TURN_HOURS_MIN} to ${QUICK_TURN_HOURS_MAX} hours.`
}

export function QuickTurnSetting({ online }: { online: boolean }) {
  const queryClient = useQueryClient()
  const query = useQuery(orpc.groupSettings.get.queryOptions())
  const [value, setValue] = useState('')
  const saved = query.data?.quickTurnHours
  useEffect(() => {
    if (saved !== undefined) setValue(String(saved))
  }, [saved])
  const save = useMutation({
    mutationFn: (hours: number) => api.groupSettings.set({ quickTurnHours: hours }),
    onSuccess: (next) => {
      queryClient.setQueryData(orpc.groupSettings.get.queryKey(), next)
      toast.success(`Quick turns: within ${next.quickTurnHours} hours of check-in`)
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  if (!query.data?.canManage) return null
  const problem = problemOf(value)
  return (
    <Card className="flex flex-col gap-3 px-4 py-4">
      <div className="flex flex-col gap-0.5">
        <h2 className="font-semibold">Quick turns · whole group</h2>
        <p className="text-sm text-text-2">
          A stay checked out within this many hours of check-in shows as a quick turn in the owner's
          report, for information.
        </p>
      </div>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (!problem) save.mutate(Number(value))
        }}
      >
        <div className="w-40">
          <Field
            label="Hours"
            inputMode="numeric"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            error={problem}
          />
        </div>
        <Button
          type="submit"
          className="max-lg:h-11"
          disabled={!online || Boolean(problem) || Number(value) === saved}
          loading={save.isPending}
        >
          Save
        </Button>
      </form>
    </Card>
  )
}
