// The preview and the result of a data import (designs ImportValidate and ImportDone): the counts,
// every problem with its row, column and value, the rows already in Vento, the first rows as they
// will be created; Import with progress; then what was created, conflicts, and Undo for 24 hours.
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { DATA_IMPORT_KIND_INFO, type DataImportJob, newId } from '@vento/shared'
import { AlertTriangle, CheckCircle2, CopyCheck, FileSpreadsheet, Rows3, Undo2 } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { StatTile } from '@/components/ui/stat-tile'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { clock, count, IMPORTS_OFFLINE, saveFile, timeLeft } from './format'
import { UndoDialog } from './undo-dialog'

type Props = {
  job: DataImportJob
  hotelName: string
  onChange: (job: DataImportJob) => void
  onDone: () => void
}

export async function downloadProblems(jobId: string) {
  try {
    saveFile(await api.dataImport.problems({ jobId }))
  } catch (error) {
    toast.error(problemMessage(error))
  }
}

export function Review({ job, hotelName, onChange, onDone }: Props) {
  return job.status === 'previewed' ? (
    <Preview job={job} hotelName={hotelName} onChange={onChange} onDone={onDone} />
  ) : (
    <Result job={job} onChange={onChange} onDone={onDone} />
  )
}

function Preview({ job, onChange, onDone }: Props) {
  const online = useOnline()
  const info = DATA_IMPORT_KIND_INFO[job.kind]
  // A ledger opening balance posts whole or not at all (stage 5 brick 1): nothing to skip.
  const canSkip = job.kind !== 'ledger_opening_balances'
  const [skip, setSkip] = useState(canSkip)
  const key = useRef(newId())
  const apply = useMutation(orpc.dataImport.apply.mutationOptions())
  // While it imports, the job's progress, every second.
  const progress = useQuery({
    ...orpc.dataImport.get.queryOptions({ input: { jobId: job.id } }),
    enabled: apply.isPending,
    refetchInterval: 1000,
  })
  const { ready, problems, duplicates } = job.counts
  const blocked = problems > 0 && !skip
  const run = async () => {
    try {
      const done = await apply.mutateAsync({
        idempotencyKey: key.current,
        jobId: job.id,
        skipProblems: skip,
      })
      onChange(done)
      toast.success(`${count(done.counts.applied, info.one, info.many)} imported`)
    } catch (error) {
      toast.error(problemMessage(error))
    }
  }
  const percent = apply.isPending ? (progress.data?.progress ?? 0) : 0
  return (
    <div className="flex flex-col gap-4">
      {job.sameFileAt ? (
        <p role="status" className="rounded-md bg-am-bg px-4 py-2.5 text-am">
          This file was imported on {clock(job.sameFileAt)}. Rows already in Vento are skipped.
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          icon={Rows3}
          label="Rows read"
          value={job.counts.rows.toLocaleString('en-NG')}
          tone="slate"
        />
        <StatTile
          icon={CheckCircle2}
          label="Ready"
          tone="emerald"
          value={ready.toLocaleString('en-NG')}
          context={job.counts.rows ? `${((ready * 100) / job.counts.rows).toFixed(1)}%` : undefined}
        />
        <StatTile
          icon={CopyCheck}
          label="Already in Vento"
          tone="blue"
          value={duplicates.toLocaleString('en-NG')}
          context="skipped, never changed"
        />
        <StatTile
          icon={AlertTriangle}
          label="Problems"
          tone={problems ? 'amber' : 'slate'}
          value={problems.toLocaleString('en-NG')}
          context={problems ? 'skipped unless fixed' : 'none'}
        />
      </div>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-4">
          {job.problems.length ? (
            <RowList title="Rows to fix" tone="rose">
              {job.problems.map((p) => (
                <li
                  key={`${p.row}-${p.column}-${p.message}`}
                  className="flex flex-wrap gap-x-3 gap-y-0.5 px-4 py-2.5"
                >
                  <span className="num w-16 flex-none text-text-3">Row {p.row}</span>
                  <span className="min-w-0 grow basis-60">
                    {p.column ? <span className="font-medium">{p.column}</span> : null}
                    {p.value ? <span className="num text-text-3"> · {p.value}</span> : null}
                    <span className="block text-ro">{p.message}</span>
                  </span>
                </li>
              ))}
            </RowList>
          ) : null}
          {job.duplicates.length ? (
            <RowList title="Already in Vento or to check" tone="blue">
              {job.duplicates.map((d) => (
                <li key={`${d.row}-${d.message}`} className="flex flex-wrap gap-x-3 px-4 py-2.5">
                  <span className="num w-16 flex-none text-text-3">Row {d.row}</span>
                  <span className="min-w-0 grow basis-60">{d.message}</span>
                </li>
              ))}
            </RowList>
          ) : null}
          <PreviewRows job={job} title={`First ${info.many} as they'll be created`} />
        </div>
        <Card className="flex flex-col gap-3 p-4 sm:p-5 xl:sticky xl:top-4">
          <span className="text-sm font-semibold text-text-2">Import</span>
          <Line label="Ready" value={count(ready, 'row', 'rows')} />
          <Line label="Already in Vento · skipped" value={count(duplicates, 'row', 'rows')} />
          <Line
            label={canSkip ? 'Problems · skipped when ticked' : 'Problems · fix them to import'}
            value={count(problems, 'row', 'rows')}
          />
          {problems && canSkip ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="skip-problems"
                className="flex cursor-pointer items-center gap-2 font-medium"
              >
                <Checkbox
                  id="skip-problems"
                  checked={skip}
                  onChange={(e) => setSkip(e.target.checked)}
                />
                Skip rows with problems
              </label>
              <Button
                size="sm"
                className="max-lg:h-11"
                onClick={() => void downloadProblems(job.id)}
              >
                Download problems
              </Button>
            </div>
          ) : null}
          {apply.isPending ? (
            <div className="flex flex-col gap-1.5" role="status">
              <div
                className="h-2 overflow-hidden rounded-full bg-surface-3"
                role="progressbar"
                aria-label="Import progress"
                aria-valuenow={percent}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className="h-full rounded-full bg-pri transition-[width]"
                  style={{ width: `${Math.max(4, percent)}%` }}
                />
              </div>
              <span className="text-sm text-text-3">
                Importing… Keep this page open until it finishes. If it stops, press Import again:
                rows already imported are skipped.
              </span>
            </div>
          ) : null}
          <Button
            variant="primary"
            size="lg"
            className="max-lg:h-11"
            loading={apply.isPending}
            disabled={!online || ready === 0 || blocked}
            onClick={() => void run()}
          >
            Import {count(ready, info.one, info.many)}
          </Button>
          <Button
            variant="ghost"
            className="max-lg:h-11"
            disabled={apply.isPending}
            onClick={onDone}
          >
            Choose another file
          </Button>
          <p className={cn('text-sm', online ? 'text-text-3' : 'text-am')}>
            {!online
              ? IMPORTS_OFFLINE
              : ready === 0
                ? 'Nothing new to import in this file.'
                : blocked
                  ? 'Fix the rows in the file, or skip them.'
                  : 'Can be undone for 24 hours.'}
          </p>
        </Card>
      </div>
    </div>
  )
}

function Result({ job, onChange, onDone }: Omit<Props, 'hotelName'>) {
  const online = useOnline()
  const info = DATA_IMPORT_KIND_INFO[job.kind]
  const [undoing, setUndoing] = useState(false)
  const undone = job.status === 'undone'
  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-wrap items-start justify-between gap-4 p-4 sm:p-5">
        <div className="flex min-w-0 items-start gap-3">
          <span
            className={cn(
              'grid size-10 flex-none place-items-center rounded-xl',
              undone ? 'bg-sl-bg text-sl' : 'bg-em-bg text-em',
            )}
          >
            {undone ? (
              <Undo2 className="size-5" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="size-5" aria-hidden="true" />
            )}
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="text-lg font-semibold">
              {undone
                ? 'Import undone'
                : `${count(job.counts.applied, info.one, info.many)} created`}
            </h2>
            <p className="text-text-2">
              {job.fileName} · by {job.byName} · {clock(job.at)}
            </p>
            <p className="text-sm text-text-3">
              {[
                job.counts.duplicates
                  ? `${count(job.counts.duplicates, 'row', 'rows')} already in Vento`
                  : null,
                job.counts.problems ? `${count(job.counts.problems, 'row', 'rows')} skipped` : null,
                job.counts.conflicts
                  ? `${count(job.counts.conflicts, 'row', 'rows')} not imported`
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {job.kind === 'reservations' && !undone ? (
            <Link
              to="/tape-chart"
              className="inline-flex h-8 items-center rounded-sm border border-border-strong bg-surface px-3 font-medium hover:bg-surface-2 max-lg:h-11"
            >
              Open tape chart
            </Link>
          ) : null}
          <Button variant="primary" className="max-lg:h-11" onClick={onDone}>
            Import another file
          </Button>
        </div>
      </Card>
      {job.summary.length ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {job.summary.map((line) => (
            <StatTile
              key={line.label}
              icon={FileSpreadsheet}
              label={line.label}
              value={line.value}
              tone="violet"
            />
          ))}
        </div>
      ) : null}
      {job.undo ? (
        <Card className="flex flex-col gap-2 p-4 sm:p-5">
          <span className="font-semibold">
            Undone by {job.undo.byName} · {clock(job.undo.at)}
          </span>
          <p className="text-text-2">Reason: {job.undo.reason}</p>
          <p className="text-text-2">
            {count(job.undo.removed, info.one, info.many)} removed
            {job.undo.kept.length ? `, ${job.undo.kept.length} kept because someone used them` : ''}
            .
          </p>
          {job.undo.kept.length ? (
            <ul className="flex flex-col gap-1 text-sm">
              {job.undo.kept.map((k) => (
                <li key={k.row}>
                  <span className="num text-text-3">Row {k.row}</span> · {k.message}
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      ) : job.canUndo && job.undoUntil ? (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="flex flex-wrap items-center gap-2 font-semibold">
              Undo <StatusBadge tone="amber">{timeLeft(job.undoUntil)}</StatusBadge>
            </span>
            <p className="text-text-2">
              Undo removes what this import created, as long as nobody has used it since. What
              someone used is kept and listed.
            </p>
          </div>
          <Button
            variant="danger"
            className="max-lg:h-11"
            disabled={!online}
            title={online ? undefined : IMPORTS_OFFLINE}
            onClick={() => setUndoing(true)}
          >
            Undo this import
          </Button>
        </Card>
      ) : null}
      {job.conflicts.length ? (
        <RowList title="Not imported" tone="amber">
          {job.conflicts.map((c) => (
            <li key={c.row} className="flex flex-wrap gap-x-3 px-4 py-2.5">
              <span className="num w-16 flex-none text-text-3">Row {c.row}</span>
              <span className="min-w-0 grow basis-60">{c.message}</span>
            </li>
          ))}
        </RowList>
      ) : null}
      {job.problems.length ? (
        <RowList
          title="Skipped rows"
          tone="rose"
          action={
            <Button size="sm" className="max-lg:h-11" onClick={() => void downloadProblems(job.id)}>
              Download
            </Button>
          }
        >
          {job.problems.map((p) => (
            <li
              key={`${p.row}-${p.column}-${p.message}`}
              className="flex flex-wrap gap-x-3 px-4 py-2.5"
            >
              <span className="num w-16 flex-none text-text-3">Row {p.row}</span>
              <span className="min-w-0 grow basis-60">{p.message}</span>
            </li>
          ))}
        </RowList>
      ) : null}
      <PreviewRows job={job} title={`First ${info.many} imported`} />
      {undoing ? (
        <UndoDialog
          job={job}
          onClose={() => setUndoing(false)}
          onUndone={(next) => {
            setUndoing(false)
            onChange(next)
          }}
        />
      ) : null}
    </div>
  )
}

const LIST_TONES = { rose: 'text-ro', blue: 'text-bl', amber: 'text-am' } as const

function RowList({
  title,
  tone,
  action,
  children,
}: {
  title: string
  tone: keyof typeof LIST_TONES
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="overflow-hidden rounded-md border border-border bg-surface shadow-card">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <h3 className={cn('font-semibold', LIST_TONES[tone])}>{title}</h3>
        {action}
      </div>
      <ScrollRegion label={`${title}, scrollable`} className="max-h-96 overflow-y-auto">
        <ul className="divide-y divide-border" aria-label={title}>
          {children}
        </ul>
      </ScrollRegion>
    </section>
  )
}

function PreviewRows({ job, title }: { job: DataImportJob; title: string }) {
  if (!job.preview.length) return null
  return (
    <section className="overflow-hidden rounded-md border border-border bg-surface shadow-card">
      <h3 className="border-b border-border px-4 py-2.5 font-semibold">{title}</h3>
      <ScrollRegion label={title} className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead className="bg-surface-2 text-text-2">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">
                Row
              </th>
              {job.previewHeaders.map((header) => (
                <th key={header} scope="col" className="px-4 py-2 font-medium">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {job.preview.map((row) => (
              <tr key={row.row}>
                <td className="num px-4 py-2 text-text-3">{row.row}</td>
                {row.cells.map((cell, i) => (
                  <td key={`${row.row}-${job.previewHeaders[i]}`} className="num px-4 py-2">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>
    </section>
  )
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-text-2">{label}</span>
      <span className="num font-medium">{value}</span>
    </div>
  )
}
