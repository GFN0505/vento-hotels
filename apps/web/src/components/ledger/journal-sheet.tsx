// New journal / Edit draft (spec: "User flow" 5): a date, a memo and lines (account, optional hotel
// and department, a debit or a credit). The footer shows the difference until it balances. Saving
// keeps a draft; Submit for approval is on the journal once it balances.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ACCOUNT_TYPE_GROUPS,
  type JournalDetail,
  LEDGER_DEPARTMENT_LABELS,
  LEDGER_DEPARTMENTS,
  type LedgerCompany,
  type LedgerDepartment,
  newId,
} from '@vento/shared'
import { Plus, Trash2 } from 'lucide-react'
import { type FormEvent, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useGuardedClose } from '@/components/corporate/use-guarded-close'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/field'
import { Sheet } from '@/components/ui/sheet'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { DebitCreditHint } from './debit-credit-hint'
import { footerWords, naira } from './format'

type Line = {
  key: string
  accountId: string
  propertyId: string
  department: string
  debit: string
  credit: string
}

const blank = (): Line => ({
  key: newId(),
  accountId: '',
  propertyId: '',
  department: '',
  debit: '',
  credit: '',
})

const linesOf = (journal: JournalDetail | undefined): Line[] =>
  journal
    ? journal.lines.map((l) => ({
        key: l.id,
        accountId: l.accountId,
        propertyId: l.propertyId ?? '',
        department: l.department ?? '',
        debit: l.debit === '0.00' ? '' : l.debit,
        credit: l.credit === '0.00' ? '' : l.credit,
      }))
    : [blank(), blank()]

const SELECT =
  'h-11 w-full min-w-0 rounded-sm border border-input bg-surface px-2 text-[16px] text-text focus:border-ring focus-visible:outline-none focus:ring-3 focus:ring-pri-line lg:h-9 lg:text-[15px]'

type Props = {
  company: LedgerCompany
  journalId: string | undefined
  onClose: () => void
  onSaved: (id: string) => void
}

export function JournalSheet({ company, journalId, onClose, onSaved }: Props) {
  const existing = useQuery({
    ...orpc.ledger.journal.queryOptions({ input: { id: journalId ?? '' } }),
    enabled: Boolean(journalId),
  })
  if (journalId && !existing.data) return null
  return (
    <JournalForm company={company} journal={existing.data} onClose={onClose} onSaved={onSaved} />
  )
}

function JournalForm({
  company,
  journal,
  onClose,
  onSaved,
}: {
  company: LedgerCompany
  journal: JournalDetail | undefined
  onClose: () => void
  onSaved: (id: string) => void
}) {
  const formId = useId()
  const online = useOnline()
  const client = useQueryClient()
  const key = useRef(newId())
  const accounts = useQuery(
    orpc.ledger.accounts.queryOptions({ input: { entityId: company.id, pageSize: 100 } }),
  )
  const [date, setDate] = useState(journal?.date ?? company.latestDate)
  const [memo, setMemo] = useState(journal?.memo ?? '')
  const [lines, setLines] = useState<Line[]>(() => linesOf(journal))
  const [problem, setProblem] = useState<string>()
  const start = useRef(JSON.stringify({ date, memo, lines }))
  const dirty = JSON.stringify({ date, memo, lines }) !== start.current
  const guard = useGuardedClose(
    dirty,
    onClose,
    journal ? 'Discard your changes?' : 'Discard this journal?',
  )
  const footer = footerWords(lines)

  const set = (index: number, change: Partial<Line>) =>
    setLines((all) => all.map((line, i) => (i === index ? { ...line, ...change } : line)))

  const save = useMutation({
    mutationFn: () => {
      const body = {
        date,
        memo: memo.trim(),
        lines: lines.map((l) => ({
          accountId: l.accountId,
          propertyId: l.propertyId || null,
          department: (l.department || null) as LedgerDepartment | null,
          debit: l.debit.trim(),
          credit: l.credit.trim(),
          memo: null,
        })),
      }
      return journal
        ? api.ledger.updateJournal({ ...body, id: journal.id, version: journal.version })
        : api.ledger.draftJournal({ ...body, entityId: company.id, idempotencyKey: key.current })
    },
    onSuccess: (saved) => {
      void client.invalidateQueries({ queryKey: orpc.ledger.key() })
      toast.success(journal ? 'Draft saved' : 'Journal drafted')
      onSaved(saved.id)
    },
    onError: (error) => {
      key.current = newId()
      setProblem(problemMessage(error))
    },
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (memo.trim().length < 3) return setProblem('Say what this journal is for.')
    if (lines.length < 2) return setProblem('A journal needs at least two lines.')
    const bad = lines.findIndex(
      (l) => !l.accountId || Boolean(l.debit.trim()) === Boolean(l.credit.trim()),
    )
    if (bad >= 0)
      return setProblem(`Line ${bad + 1}: pick an account and enter a debit or a credit.`)
    setProblem(undefined)
    save.mutate()
  }

  const groups = Object.entries(ACCOUNT_TYPE_GROUPS).map(([type, label]) => ({
    label,
    items: (accounts.data?.items ?? []).filter((a) => a.type === type),
  }))

  return (
    <Sheet
      open
      size="xl"
      onClose={() => (save.isPending ? undefined : guard.close())}
      title={journal ? 'Edit draft' : 'New journal'}
      description={`${company.name}. It posts with its number when someone else approves it.`}
      footer={
        guard.bar ?? (
          <>
            <p
              className={cn(
                'num grow text-sm font-medium',
                footer.balanced ? 'text-em' : 'text-am',
              )}
              aria-live="polite"
            >
              {footer.words} · Debits {naira(footer.debit)} · Credits {naira(footer.credit)}
            </p>
            <Button onClick={guard.close} disabled={save.isPending}>
              Cancel
            </Button>
            <Button
              type="submit"
              form={formId}
              variant="primary"
              disabled={!online}
              loading={save.isPending}
            >
              Save draft
            </Button>
          </>
        )
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-5">
        {problem ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problem}
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
          <Field
            label="Date"
            type="date"
            value={date}
            max={company.latestDate}
            onChange={(event) => setDate(event.target.value)}
            className="h-11 lg:h-9"
          />
          <Field
            label="Memo"
            value={memo}
            maxLength={200}
            placeholder="Accrue November security contract"
            onChange={(event) => setMemo(event.target.value)}
            className="h-11 lg:h-9"
          />
        </div>
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-sm font-semibold text-text-2">Lines</legend>
          <DebitCreditHint />
          {lines.map((line, index) => (
            <div
              key={line.key}
              className="grid gap-2 rounded-md border border-border p-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_8rem_8rem_auto] md:items-end md:border-0 md:p-0"
            >
              <label className="flex min-w-0 flex-col gap-1 text-sm font-medium text-text-2">
                <span className={cn(index > 0 && 'md:sr-only')}>Account</span>
                <select
                  className={SELECT}
                  value={line.accountId}
                  aria-label={`Line ${index + 1} account`}
                  onChange={(event) => set(index, { accountId: event.target.value })}
                >
                  <option value="">Pick an account</option>
                  {groups.map((group) =>
                    group.items.length ? (
                      <optgroup key={group.label} label={group.label}>
                        {group.items.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.number} {a.name}
                          </option>
                        ))}
                      </optgroup>
                    ) : null,
                  )}
                </select>
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-sm font-medium text-text-2">
                <span className={cn(index > 0 && 'md:sr-only')}>Hotel</span>
                <select
                  className={SELECT}
                  value={line.propertyId}
                  aria-label={`Line ${index + 1} hotel`}
                  onChange={(event) => set(index, { propertyId: event.target.value })}
                >
                  <option value="">Company</option>
                  {company.hotels.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-sm font-medium text-text-2">
                <span className={cn(index > 0 && 'md:sr-only')}>Department</span>
                <select
                  className={SELECT}
                  value={line.department}
                  aria-label={`Line ${index + 1} department`}
                  onChange={(event) => set(index, { department: event.target.value })}
                >
                  <option value="">None</option>
                  {LEDGER_DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>
                      {LEDGER_DEPARTMENT_LABELS[d]}
                    </option>
                  ))}
                </select>
              </label>
              <label
                htmlFor={`${line.key}-debit`}
                className="flex min-w-0 flex-col gap-1 text-sm font-medium text-text-2"
              >
                <span className={cn(index > 0 && 'md:sr-only')}>Debit</span>
                <Input
                  id={`${line.key}-debit`}
                  inputMode="decimal"
                  aria-label={`Line ${index + 1} debit`}
                  value={line.debit}
                  onChange={(event) => set(index, { debit: event.target.value })}
                  className="num h-11 text-right lg:h-9"
                />
              </label>
              <label
                htmlFor={`${line.key}-credit`}
                className="flex min-w-0 flex-col gap-1 text-sm font-medium text-text-2"
              >
                <span className={cn(index > 0 && 'md:sr-only')}>Credit</span>
                <Input
                  id={`${line.key}-credit`}
                  inputMode="decimal"
                  aria-label={`Line ${index + 1} credit`}
                  value={line.credit}
                  onChange={(event) => set(index, { credit: event.target.value })}
                  className="num h-11 text-right lg:h-9"
                />
              </label>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove line ${index + 1}`}
                disabled={lines.length <= 2}
                onClick={() => setLines((all) => all.filter((_, i) => i !== index))}
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </Button>
            </div>
          ))}
          <Button
            className="w-fit max-lg:h-11"
            disabled={lines.length >= 100}
            onClick={() => setLines((all) => [...all, blank()])}
          >
            <Plus className="size-4" aria-hidden="true" />
            Add line
          </Button>
        </fieldset>
      </form>
    </Sheet>
  )
}
