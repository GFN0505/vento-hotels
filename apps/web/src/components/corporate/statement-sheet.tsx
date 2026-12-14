// Statement · Acme Energy Ltd (spec: "Statement", design #21): the company owed, From and To
// (the first of last month to the company's latest business date), then Download PDF or Print.
// Every download is one audited print. Statements cover every hotel the company owns, so only
// someone who works at all of them can print one.
import { useMutation } from '@tanstack/react-query'
import type { AccountDetail, StatementInput } from '@vento/shared'
import { Download, Printer } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { printPdf } from '@/components/front-desk/print-card'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { SelectField } from '@/components/ui/select-field'
import { Sheet } from '@/components/ui/sheet'
import { api } from '@/lib/api'
import { errorCode, errorData, problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { periodWords, statementDefaults } from './format'
import { downloadPdf, PRINT_OFFLINE } from './print'

type Props = { account: AccountDetail; entityId: string | undefined; onClose: () => void }

export function StatementSheet({ account, entityId, onClose }: Props) {
  const online = useOnline()
  const companies = account.companies
  const first = companies.find((c) => c.entityId === entityId) ?? companies[0]
  const [companyId, setCompanyId] = useState(first?.entityId ?? '')
  const company = companies.find((c) => c.entityId === companyId)
  const [range, setRange] = useState(() => statementDefaults(first?.asOf ?? account.asOf))
  const [problem, setProblem] = useState<{ field?: 'from' | 'to'; message: string }>()
  const run = useMutation({
    mutationFn: (input: StatementInput & { how: 'download' | 'print' }) => {
      const { how: _how, ...rest } = input
      return api.documents.statementLink(rest)
    },
    onSuccess: (link, input) => {
      if (input.how === 'print') printPdf(link.url)
      else downloadPdf(link.url, `Statement ${account.number} ${input.from} to ${input.to}.pdf`)
      toast.success(
        `Statement ready · ${link.lines} ${link.lines === 1 ? 'line' : 'lines'}${link.copy > 1 ? ` · copy ${link.copy}` : ''}`,
      )
    },
    onError: (error) => {
      const field = errorData(error).field
      setProblem({
        message: problemMessage(error),
        ...(errorCode(error) === 'STATEMENT_PERIOD' && (field === 'from' || field === 'to')
          ? { field }
          : {}),
      })
    },
  })
  const go = (how: 'download' | 'print') => {
    if (!company) return
    if (range.from > range.to) {
      return setProblem({ field: 'to', message: 'That date is before the From date.' })
    }
    setProblem(undefined)
    run.mutate({ accountId: account.id, entityId: company.entityId, ...range, how })
  }
  const blocked = !company
    ? `${account.name} has no invoices yet, so there's nothing for a statement.`
    : !company.canStatement
      ? `Statements cover every ${company.name} hotel. Only someone who works at all of them can print one. Ask finance.`
      : null
  const off = !online ? PRINT_OFFLINE : blocked
  return (
    <Sheet
      open
      onClose={() => (run.isPending ? undefined : onClose())}
      title={`Statement · ${account.name}`}
      description={company ? `${company.name} · ${periodWords(range.from, range.to)}` : undefined}
      footer={
        <>
          <span className="grow" />
          {!online ? <span className="text-sm text-text-3">{PRINT_OFFLINE}</span> : null}
          <Button onClick={onClose} disabled={run.isPending}>
            Close
          </Button>
          <Button
            disabled={Boolean(off)}
            loading={run.isPending && run.variables?.how === 'print'}
            onClick={() => go('print')}
          >
            <Printer className="size-4" aria-hidden="true" />
            Print
          </Button>
          <Button
            variant="primary"
            disabled={Boolean(off)}
            loading={run.isPending && run.variables?.how === 'download'}
            onClick={() => go('download')}
            data-autofocus
          >
            <Download className="size-4" aria-hidden="true" />
            Download PDF
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {problem && !problem.field ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problem.message}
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
              const next = companies.find((c) => c.entityId === event.target.value)
              setCompanyId(event.target.value)
              if (next) setRange(statementDefaults(next.asOf))
              setProblem(undefined)
            }}
          />
        ) : company ? (
          <dl className="flex flex-col gap-1">
            <dt className="text-sm font-medium text-text-2">Company</dt>
            <dd>{company.name}</dd>
          </dl>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="From"
            type="date"
            value={range.from}
            max={range.to}
            error={problem?.field === 'from' ? problem.message : undefined}
            onChange={(event) => setRange((r) => ({ ...r, from: event.target.value || r.from }))}
            className="max-lg:h-11"
          />
          <Field
            label="To"
            type="date"
            value={range.to}
            min={range.from}
            max={company?.asOf}
            error={problem?.field === 'to' ? problem.message : undefined}
            onChange={(event) => setRange((r) => ({ ...r, to: event.target.value || r.to }))}
            className="max-lg:h-11"
          />
        </div>
        <p className="text-sm text-text-3">
          Opening balance, invoices, payments with the invoices they paid, WHT and credit notes in
          date order, the closing balance and ageing (with Unallocated) as of the To date, with how
          to pay and the reference {account.number}.
        </p>
      </div>
    </Sheet>
  )
}
