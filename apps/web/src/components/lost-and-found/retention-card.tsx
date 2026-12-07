// How long found items are kept (spec: stage-2-lost-and-found.md, rule 5; plan ⚑ 15), in Settings ›
// Housekeeping: one number for the whole group, 30 to 365 days, changed by the owner or a GM and
// audited. Items logged from then on are kept that long; after that they show Due to dispose.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { LOST_ITEM_RETENTION_MAX, LOST_ITEM_RETENTION_MIN } from '@vento/shared'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field } from '@/components/ui/field'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'

const problemOf = (value: string) => {
  const n = Number(value)
  return Number.isInteger(n) && n >= LOST_ITEM_RETENTION_MIN && n <= LOST_ITEM_RETENTION_MAX
    ? undefined
    : `Use ${LOST_ITEM_RETENTION_MIN} to ${LOST_ITEM_RETENTION_MAX} days.`
}

export function RetentionCard({ online }: { online: boolean }) {
  const queryClient = useQueryClient()
  const query = useQuery(orpc.lostItems.retention.queryOptions())
  const [value, setValue] = useState('')
  const saved = query.data?.days
  useEffect(() => {
    if (saved !== undefined) setValue(String(saved))
  }, [saved])
  const save = useMutation({
    mutationFn: (days: number) => api.lostItems.setRetention({ days }),
    onSuccess: (next) => {
      queryClient.setQueryData(orpc.lostItems.retention.queryKey(), next)
      toast.success(`Found items: kept ${next.days} days`)
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  if (!query.data?.canChange) return null
  const problem = problemOf(value)
  return (
    <Card className="flex flex-col gap-3 px-4 py-4">
      <div className="flex flex-col gap-0.5">
        <h2 className="font-semibold">Lost and found · whole group</h2>
        <p className="text-sm text-text-2">
          Found items are kept this many days, then show as due to dispose. Nothing is thrown away
          until someone records it. ID documents are never kept.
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
            label="Days kept"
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
