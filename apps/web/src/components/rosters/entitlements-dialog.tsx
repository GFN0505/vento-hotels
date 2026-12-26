// Leave entitlements (spec: stage-5-leave.md, rule "Entitlements"): the hotel's company's days a year
// per paid leave type. Everyone who reads leave sees them; HR and the GM (`leave.approve`) change
// them, never below the law's minimums (a dated rule on Settings › Payroll, To verify until checked).

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { LEAVE_TYPE_LABELS, type PaidLeaveType, saveLeaveEntitlementsSchema } from '@vento/shared'
import { Info } from 'lucide-react'
import { type FormEvent, useEffect, useId, useState } from 'react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { PageLink } from '@/components/shell/page-link'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'

export function EntitlementsDialog({
  propertyId,
  onClose,
}: {
  propertyId: string
  onClose: () => void
}) {
  const formId = useId()
  const queryClient = useQueryClient()
  const query = useQuery(orpc.leave.entitlements.queryOptions({ input: { propertyId } }))
  const data = query.data
  const [days, setDays] = useState<Record<string, string>>({})
  const [problems, setProblems] = useState<Record<string, string>>({})
  useEffect(() => {
    if (data) setDays(Object.fromEntries(data.types.map((t) => [t.type, String(t.days)])))
  }, [data])
  const save = useMutation({
    mutationFn: (input: Parameters<typeof api.leave.saveEntitlements>[0]) =>
      api.leave.saveEntitlements(input),
    onSuccess: (saved) => {
      queryClient.setQueryData(orpc.leave.entitlements.queryKey({ input: { propertyId } }), saved)
      toast.success(`Leave entitlements saved for ${saved.companyName}`)
      onClose()
    },
  })
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const numbers = Object.fromEntries(
      Object.entries(days).map(([k, v]) => [k, v.trim() === '' ? Number.NaN : Number(v)]),
    )
    const parsed = saveLeaveEntitlementsSchema.safeParse({ propertyId, days: numbers })
    const found: Record<string, string> = {}
    for (const issue of parsed.error?.issues ?? []) {
      found[String(issue.path[1] ?? '')] ??= 'Enter whole days, 0 to 365'
    }
    for (const t of data?.types ?? []) {
      const value = numbers[t.type]
      if (value !== undefined && value < t.minimum) {
        found[t.type] ??= `At least ${t.minimum}, the law's minimum`
      }
    }
    setProblems(found)
    if (!parsed.success || Object.keys(found).length) return
    save.mutate(parsed.data)
  }
  const edit = Boolean(data?.canEdit)
  return (
    <Dialog
      open
      onClose={() => {
        if (!save.isPending) onClose()
      }}
      title="Leave entitlements"
      description={
        data ? `${data.companyName} · days a year for each employee` : 'Days a year per type'
      }
      footer={
        edit ? (
          <>
            <Button onClick={onClose} disabled={save.isPending}>
              Cancel
            </Button>
            <Button type="submit" form={formId} variant="primary" loading={save.isPending}>
              Save entitlements
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>Close</Button>
        )
      }
    >
      {query.isPending ? (
        <RowsSkeleton rows={5} label="Loading entitlements" />
      ) : !data ? (
        <LoadError onRetry={() => query.refetch()} retrying={query.isFetching} />
      ) : (
        <form id={formId} onSubmit={submit} noValidate className="rs-page">
          <div className="rs-times">
            {data.types.map((t) => (
              <Field
                key={t.type}
                label={LEAVE_TYPE_LABELS[t.type as PaidLeaveType]}
                inputMode="numeric"
                suffix="days"
                value={days[t.type] ?? ''}
                readOnly={!edit}
                hint={t.minimum > 0 ? `Law's minimum ${t.minimum}` : 'No minimum in law'}
                error={problems[t.type]}
                onChange={(event) => setDays((d) => ({ ...d, [t.type]: event.target.value }))}
              />
            ))}
          </div>
          <p className="rs-note">
            <Info aria-hidden="true" />
            <span>
              Unpaid leave has no entitlement: its days come off pay.{' '}
              {data.types[0]?.minimumVerified
                ? 'The minimums were checked on '
                : 'The minimums are To verify on '}
              <PageLink page="payroll" newTab />.
              {data.minimumSource ? ` Source: ${data.minimumSource}.` : ''}
            </span>
          </p>
          {save.error ? <p className="rs-note is-rose">{problemMessage(save.error)}</p> : null}
        </form>
      )}
    </Dialog>
  )
}
