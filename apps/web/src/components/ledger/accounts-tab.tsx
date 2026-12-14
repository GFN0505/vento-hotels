// Ledger › Chart of accounts (spec: "User flow" 2, "Account"): the company's accounts grouped by
// type, each with its number, name and department. Finance adds, renames and archives; accounts
// the ledger relies on (Suspense, the control accounts, retained earnings) are marked and kept.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ACCOUNT_TYPE_GROUPS,
  ACCOUNT_TYPE_LABELS,
  ACCOUNT_TYPES,
  type AccountType,
  LEDGER_DEPARTMENT_LABELS,
  LEDGER_DEPARTMENTS,
  type LedgerAccount,
  type LedgerCompany,
  type LedgerDepartment,
} from '@vento/shared'
import { Plus } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { TD, TH } from '@/components/settings/table-styles'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { Segmented } from '@/components/ui/segmented'
import { SelectField } from '@/components/ui/select-field'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { ACCOUNT_GROUP_HINTS } from './format'

type Props = { company: LedgerCompany; canSetup: boolean }

export function AccountsTab({ company, canSetup }: Props) {
  const online = useOnline()
  const client = useQueryClient()
  const [segment, setSegment] = useState<'active' | 'archived'>('active')
  const [editing, setEditing] = useState<LedgerAccount | 'new'>()
  const [archiving, setArchiving] = useState<LedgerAccount>()
  const list = useQuery({
    ...orpc.ledger.accounts.queryOptions({
      input: { entityId: company.id, segment, pageSize: 100 },
    }),
    placeholderData: keepPreviousData,
  })
  const refresh = () => client.invalidateQueries({ queryKey: orpc.ledger.key() })
  const archive = useMutation({
    mutationFn: (account: LedgerAccount) =>
      api.ledger.archiveAccount({ id: account.id, version: account.version }),
    onSuccess: (account) => {
      toast.success(`${account.number} ${account.name} archived`)
      setArchiving(undefined)
      void refresh()
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  const items = list.data?.items ?? []
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border px-4 py-3">
        <Segmented
          label="Show"
          hideLabel
          value={segment}
          options={[
            { value: 'active', label: 'Active' },
            { value: 'archived', label: 'Archived' },
          ]}
          onChange={setSegment}
        />
        {canSetup ? (
          <Button className="max-lg:h-11" disabled={!online} onClick={() => setEditing('new')}>
            <Plus className="size-4" aria-hidden="true" />
            Add account
          </Button>
        ) : null}
      </div>
      {list.isPending ? (
        <RowsSkeleton rows={8} label="Loading accounts" />
      ) : !list.data ? (
        <div className="flex flex-col gap-2 p-4">
          <p className="font-medium">Couldn't load the chart of accounts.</p>
          <LoadError onRetry={() => list.refetch()} retrying={list.isFetching} />
        </div>
      ) : items.length === 0 ? (
        <p className="p-4 text-text-2">No archived accounts.</p>
      ) : (
        <ScrollRegion label="Chart of accounts" className="overflow-x-auto">
          <table className="w-full border-separate border-spacing-0 text-left">
            <thead>
              <tr>
                <th scope="col" className={cn(TH, 'pl-4')}>
                  Number
                </th>
                <th scope="col" className={TH}>
                  Name
                </th>
                <th scope="col" className={cn(TH, 'max-md:hidden')}>
                  Department
                </th>
                <th scope="col" className={cn(TH, 'pr-4 text-right')}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            {ACCOUNT_TYPES.map((type) => {
              const ofType = items.filter((a) => a.type === type)
              if (ofType.length === 0) return null
              return (
                <tbody key={type}>
                  <tr>
                    <th
                      scope="rowgroup"
                      colSpan={4}
                      className="border-b border-border bg-surface-2/60 px-4 py-2 text-sm font-semibold text-text-2"
                    >
                      {ACCOUNT_TYPE_GROUPS[type]}
                      <span className="font-normal"> · {ACCOUNT_GROUP_HINTS[type]}</span>
                    </th>
                  </tr>
                  {ofType.map((account) => (
                    <tr key={account.id} className="[&>td]:border-b [&>td]:border-border">
                      <td className={cn(TD, 'num pl-4 font-medium max-md:px-4 max-md:py-2')}>
                        {account.number}
                      </td>
                      <td className={cn(TD, 'max-md:px-2 max-md:py-2')}>
                        <span className="flex flex-wrap items-center gap-2">
                          {account.name}
                          {account.role ? <StatusBadge tone="blue">System</StatusBadge> : null}
                          {account.mapped > 0 ? (
                            <span className="text-sm text-text-3">{account.mapped} mapped</span>
                          ) : null}
                        </span>
                      </td>
                      <td className={cn(TD, 'text-sm text-text-2 max-md:hidden')}>
                        {account.department ? LEDGER_DEPARTMENT_LABELS[account.department] : '—'}
                      </td>
                      <td className={cn(TD, 'pr-4 text-right whitespace-nowrap max-md:px-4')}>
                        {canSetup && !account.archived ? (
                          <span className="inline-flex gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="max-lg:h-11"
                              disabled={!online}
                              aria-label={`Edit ${account.number} ${account.name}`}
                              onClick={() => setEditing(account)}
                            >
                              Edit
                            </Button>
                            {!account.role ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="max-lg:h-11"
                                disabled={!online}
                                aria-label={`Archive ${account.number} ${account.name}`}
                                onClick={() => setArchiving(account)}
                              >
                                Archive
                              </Button>
                            ) : null}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              )
            })}
          </table>
        </ScrollRegion>
      )}
      {editing ? (
        <AccountDialog
          company={company}
          account={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(undefined)}
          onSaved={() => void refresh()}
        />
      ) : null}
      {archiving ? (
        <Dialog
          open
          onClose={() => setArchiving(undefined)}
          title={`Archive ${archiving.number} ${archiving.name}?`}
          description="It stays on past journals and reports; it can't be used on new lines."
          footer={
            <>
              <Button onClick={() => setArchiving(undefined)} disabled={archive.isPending}>
                Keep it
              </Button>
              <Button
                variant="danger"
                loading={archive.isPending}
                onClick={() => archive.mutate(archiving)}
              >
                Archive account
              </Button>
            </>
          }
        >
          <span />
        </Dialog>
      ) : null}
    </Card>
  )
}

function AccountDialog({
  company,
  account,
  onClose,
  onSaved,
}: {
  company: LedgerCompany
  account: LedgerAccount | undefined
  onClose: () => void
  onSaved: () => void
}) {
  const formId = useId()
  const [number, setNumber] = useState(account?.number ?? '')
  const [name, setName] = useState(account?.name ?? '')
  const [type, setType] = useState<AccountType>(account?.type ?? 'expense')
  const [department, setDepartment] = useState<string>(account?.department ?? '')
  const [problem, setProblem] = useState<string>()
  const save = useMutation({
    mutationFn: () => {
      const fields = {
        name: name.trim(),
        type,
        department: (department || null) as LedgerDepartment | null,
      }
      return account
        ? api.ledger.updateAccount({ ...fields, id: account.id, version: account.version })
        : api.ledger.createAccount({ ...fields, number: number.trim(), entityId: company.id })
    },
    onSuccess: (saved) => {
      toast.success(account ? 'Account saved' : `${saved.number} ${saved.name} added`)
      onSaved()
      onClose()
    },
    onError: (error) => setProblem(problemMessage(error)),
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!account && !/^\d{4}$/.test(number.trim())) return setProblem('Enter a 4-digit number.')
    if (name.trim().length < 2) return setProblem('Enter a name of 2 to 80 characters.')
    setProblem(undefined)
    save.mutate()
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={account ? `Edit ${account.number} ${account.name}` : 'Add account'}
      description={company.name}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={save.isPending}>
            {account ? 'Save' : 'Add account'}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-4">
        {problem ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
            {problem}
          </p>
        ) : null}
        {account ? null : (
          <Field
            label="Number"
            inputMode="numeric"
            maxLength={4}
            value={number}
            onChange={(event) => setNumber(event.target.value)}
            hint="4 digits: 1xxx assets, 2xxx liabilities, 3xxx equity, 4xxx income, 5xxx–7xxx costs."
            className="h-11 lg:h-9"
          />
        )}
        <Field
          label="Name"
          value={name}
          maxLength={80}
          onChange={(event) => setName(event.target.value)}
          className="h-11 lg:h-9"
        />
        <SelectField
          label="Type"
          value={type}
          disabled={Boolean(account?.role) || Boolean(account?.hasLines)}
          hint={
            account?.hasLines
              ? 'It has journal lines, so its type stays.'
              : account?.role
                ? 'The ledger relies on it, so its type stays.'
                : undefined
          }
          options={ACCOUNT_TYPES.map((t) => ({ value: t, label: ACCOUNT_TYPE_LABELS[t] }))}
          onChange={(event) => setType(event.target.value as AccountType)}
        />
        <SelectField
          label="Department"
          value={department}
          placeholder="None"
          options={LEDGER_DEPARTMENTS.map((d) => ({
            value: d,
            label: LEDGER_DEPARTMENT_LABELS[d],
          }))}
          onChange={(event) => setDepartment(event.target.value)}
        />
      </form>
    </Dialog>
  )
}
