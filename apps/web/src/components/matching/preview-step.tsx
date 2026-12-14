// The preview (spec: "Preview"): the counts, every problem by row with its fix, the first lines as
// they'll be stored, Skip rows with problems, Download errors; then Import n lines. And the result.
import type { ImportJobView } from '@vento/shared'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/lib/cn'
import { money, previewSummary, resultSummary, when } from './format'
import { downloadErrors } from './imports-list'
import { NEEDS_CONNECTION } from './matching-offline'

export function PreviewStep({
  job,
  sourceLabel,
  pending,
  online,
  onImport,
}: {
  job: ImportJobView
  sourceLabel: string
  pending: boolean
  online: boolean
  onImport: (skipProblems: boolean) => void
}) {
  const [skip, setSkip] = useState(true)
  const [anyway, setAnyway] = useState(false)
  const problems = job.counts.problems
  // Credits and, with finance on, money out (Stage 5 brick 7): every line the import stores.
  const credits = job.counts.credits + job.counts.moneyOut
  const held = job.duplicateOf && !anyway
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 className="text-md font-semibold">{job.fileName}</h3>
        <p className="num text-text-2">{previewSummary(job)}</p>
        {job.mappingRemembered ? (
          <p className="text-sm text-text-3">Columns remembered for {sourceLabel}.</p>
        ) : null}
      </div>
      {job.duplicateOf ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-sm bg-am-bg px-3 py-2 text-am"
        >
          <span>
            This file was already imported on{' '}
            {new Date(job.duplicateOf.at).toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
              timeZone: 'Africa/Lagos',
            })}{' '}
            by {job.duplicateOf.byName}.
          </span>
          {held ? (
            <Button size="sm" className="max-lg:h-11" onClick={() => setAnyway(true)}>
              Import anyway
            </Button>
          ) : null}
        </div>
      ) : null}
      {job.errors.length ? (
        <ul
          className="flex flex-col gap-1 rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro"
          aria-label="Rows to fix"
        >
          {job.errors.map((error) => (
            <li key={`${error.row}-${error.field}`}>{error.message}</li>
          ))}
        </ul>
      ) : null}
      {problems ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label
            htmlFor="skip-problems"
            className="flex cursor-pointer items-center gap-2 font-medium"
          >
            <Checkbox
              id="skip-problems"
              checked={skip}
              onChange={(event) => setSkip(event.target.checked)}
            />
            Skip rows with problems
          </label>
          <Button size="sm" className="max-lg:h-11" onClick={() => void downloadErrors(job.id)}>
            Download errors
          </Button>
        </div>
      ) : null}
      {job.preview.length ? (
        <div className="overflow-hidden rounded-md border border-border">
          <ul className="divide-y divide-border" aria-label="Lines as they'll be stored">
            {job.preview.map((line) => (
              <li
                key={line.row}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
              >
                <span className="min-w-0 break-words">
                  <span className="num text-text-3">
                    Row {line.row} · {when(line.date)}
                  </span>{' '}
                  · {line.from}
                  {line.reference ? <span className="text-text-3"> · {line.reference}</span> : null}
                </span>
                <span className="num font-medium">{money(line.amount)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          className="max-lg:h-11"
          loading={pending}
          disabled={!online || credits === 0 || Boolean(held) || (problems > 0 && !skip)}
          onClick={() => onImport(skip)}
        >
          {pending
            ? `Importing ${credits} ${credits === 1 ? 'line' : 'lines'}…`
            : `Import ${credits} ${credits === 1 ? 'line' : 'lines'}`}
        </Button>
        <span className={cn('text-sm', online ? 'text-text-3' : 'text-am')}>
          {!online
            ? NEEDS_CONNECTION
            : credits === 0
              ? 'Every line in this file was already imported. Nothing new to add.'
              : problems > 0 && !skip
                ? 'Fix the rows in the file, or skip them.'
                : null}
        </span>
      </div>
    </div>
  )
}

export function ResultStep({ job, onReview }: { job: ImportJobView; onReview: () => void }) {
  const result = job.result
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 className="text-md font-semibold">
          {result?.imported ?? 0} lines imported from {job.source}
        </h3>
        {result ? <p className="num text-text-2">{resultSummary(result)}</p> : null}
      </div>
      <div>
        <Button variant="primary" className="max-lg:h-11" onClick={onReview}>
          Review suggestions
        </Button>
      </div>
    </div>
  )
}
