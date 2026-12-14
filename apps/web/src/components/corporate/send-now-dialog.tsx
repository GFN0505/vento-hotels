// Send now (spec: "Send now"): the statement for one company, from the 1st of the previous month to
// today, emailed to the billing email whatever the switches say. Two clicks: Send now, then Send
// statement (pick the company first when the account deals with several). Refused within 5 minutes
// of the last one for the same company, in the server's words.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { AccountDetail } from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { SelectField } from '@/components/ui/select-field'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { NEEDS_CONNECTION } from './search'

type Props = { account: AccountDetail; entityId: string | undefined; onClose: () => void }

export function SendNowDialog({ account, entityId, onClose }: Props) {
  const online = useOnline()
  const client = useQueryClient()
  const companies = account.companies
  const first = companies.find((c) => c.entityId === entityId) ?? companies[0]
  const [companyId, setCompanyId] = useState(first?.entityId ?? '')
  const company = companies.find((c) => c.entityId === companyId)
  const [problem, setProblem] = useState<string>()
  const send = useMutation({
    mutationFn: () => api.cityLedger.sendStatement({ accountId: account.id, entityId: companyId }),
    onSuccess: (sent) => {
      toast.success(`Statement sent to ${sent.to}`)
      void client.invalidateQueries({ queryKey: orpc.cityLedger.messages.key() })
      onClose()
    },
    onError: (error) => {
      setProblem(problemMessage(error))
      // A statement that failed to send still shows in the log, as Failed.
      void client.invalidateQueries({ queryKey: orpc.cityLedger.messages.key() })
    },
  })
  const blocked = !company
    ? null
    : !company.canStatement
      ? `Statements cover every ${company.name} hotel. Only someone who works at all of them can send one. Ask finance.`
      : null
  return (
    <Dialog
      open
      onClose={() => (send.isPending ? undefined : onClose())}
      title="Send statement"
      description={`To ${account.billingEmail ?? ''}, from the 1st of last month to today.`}
      footer={
        <>
          <span className="grow" />
          {!online ? <span className="text-sm text-text-3">{NEEDS_CONNECTION}</span> : null}
          <Button onClick={onClose} disabled={send.isPending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!online || !company || Boolean(blocked)}
            loading={send.isPending}
            onClick={() => {
              setProblem(undefined)
              send.mutate()
            }}
            data-autofocus
          >
            Send statement
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {problem ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problem}
          </p>
        ) : null}
        {blocked ? (
          <p role="status" className="rounded-sm bg-surface-2 px-3 py-2.5 text-text-2">
            {blocked}
          </p>
        ) : null}
        {companies.length > 1 ? (
          <SelectField
            label="Company"
            value={companyId}
            options={companies.map((c) => ({ value: c.entityId, label: c.name }))}
            onChange={(event) => {
              setCompanyId(event.target.value)
              setProblem(undefined)
            }}
          />
        ) : company ? (
          <dl className="flex flex-col gap-1">
            <dt className="text-sm font-medium text-text-2">Company</dt>
            <dd>{company.name}</dd>
          </dl>
        ) : null}
        <p className="text-sm text-text-3">
          The statement PDF goes with how to pay and the reference to use. It shows under Statements
          and reminders with whether it was delivered.
        </p>
      </div>
    </Dialog>
  )
}
