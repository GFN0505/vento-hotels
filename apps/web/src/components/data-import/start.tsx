// Steps 1–3 of design #23 (ImportPick): what you're importing, its template, the file. Nothing
// changes until the person reviews and imports. The kinds come in the order to import them.
import { useMutation } from '@tanstack/react-query'
import {
  DATA_IMPORT_COLUMNS,
  DATA_IMPORT_KIND_INFO,
  type DataImportJob,
  type DataImportKind,
  IMPORT_MAX_BYTES,
} from '@vento/shared'
import { Download, FileUp } from 'lucide-react'
import { type DragEvent, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field } from '@/components/ui/field'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { base64Of, IMPORTS_OFFLINE, KIND_ICONS, saveFile } from './format'

type Props = {
  propertyId: string
  kinds: DataImportKind[]
  onUploaded: (job: DataImportJob) => void
}

export function StartImport({ propertyId, kinds, onUploaded }: Props) {
  const online = useOnline()
  const [kind, setKind] = useState<DataImportKind>(kinds[0] ?? 'rooms')
  // Ledger opening balances: the date the old trial balance is at (stage 5 brick 1).
  const [asOf, setAsOf] = useState('')
  const [problem, setProblem] = useState<string>()
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const create = useMutation(orpc.dataImport.create.mutationOptions())
  const labelId = useId()
  const info = DATA_IMPORT_KIND_INFO[kind]
  const columns = DATA_IMPORT_COLUMNS[kind]

  const upload = async (file: File | undefined) => {
    if (!file) return
    setProblem(undefined)
    if (info.asOf && !asOf) {
      setProblem('Pick the date the balances are at first.')
      return
    }
    if (file.size > IMPORT_MAX_BYTES) {
      setProblem('That file is over 5 MB. Split it into smaller files.')
      return
    }
    try {
      const content = await base64Of(file)
      onUploaded(
        await create.mutateAsync({
          propertyId,
          kind,
          fileName: file.name,
          content,
          ...(info.asOf ? { asOf } : {}),
        }),
      )
    } catch (error) {
      setProblem(problemMessage(error))
    } finally {
      if (input.current) input.current.value = ''
    }
  }
  const template = async (format: 'xlsx' | 'csv') => {
    try {
      saveFile(await api.dataImport.template({ propertyId, kind, format }))
    } catch (error) {
      setProblem(problemMessage(error))
    }
  }
  const drop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragging(false)
    if (online) void upload(event.dataTransfer.files[0])
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <span id={labelId} className="text-sm font-semibold text-text-2">
          1 · What are you importing?
        </span>
        <fieldset
          aria-labelledby={labelId}
          className={cn(
            'grid grid-cols-1 gap-2.5 sm:grid-cols-2',
            kinds.length > 5 ? 'lg:grid-cols-3' : 'lg:grid-cols-5',
          )}
        >
          {kinds.map((each) => {
            const Icon = KIND_ICONS[each]
            const chosen = each === kind
            return (
              <label
                key={each}
                className={cn(
                  'flex min-h-11 cursor-pointer items-start gap-3 rounded-md border bg-surface p-3.5 shadow-card transition-colors hover:border-pri-line has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-pri-line',
                  chosen ? 'border-pri ring-3 ring-pri-line' : 'border-border',
                )}
              >
                <input
                  type="radio"
                  name="data-import-kind"
                  value={each}
                  checked={chosen}
                  className="sr-only"
                  onChange={() => {
                    setKind(each)
                    setProblem(undefined)
                  }}
                />
                <span
                  className={cn(
                    'grid size-8 flex-none place-items-center rounded-lg',
                    chosen ? 'bg-pri text-white' : 'bg-pri-soft text-pri-ink',
                  )}
                >
                  <Icon className="size-4" aria-hidden="true" strokeWidth={1.9} />
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-medium">{DATA_IMPORT_KIND_INFO[each].label}</span>
                  <span className="text-sm text-text-3">{DATA_IMPORT_KIND_INFO[each].hint}</span>
                </span>
              </label>
            )
          })}
        </fieldset>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card className="flex flex-col gap-3 p-4 sm:p-5">
          <span className="text-sm font-semibold text-text-2">2 · Use our template</span>
          <p className="text-text-2">
            <span className="font-medium text-text">Columns: </span>
            {columns.map((column, i) => (
              <span key={column.key}>
                {i ? ', ' : ''}
                {column.required ? (
                  <span className="text-text">{column.header}</span>
                ) : (
                  column.header.toLowerCase()
                )}
              </span>
            ))}
            .
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              className="max-lg:h-11"
              disabled={!online}
              onClick={() => void template('xlsx')}
            >
              <Download className="size-4" aria-hidden="true" />
              Template (.xlsx)
            </Button>
            <Button
              variant="ghost"
              className="max-lg:h-11"
              disabled={!online}
              onClick={() => void template('csv')}
            >
              Template (.csv)
            </Button>
          </div>
          <p className="text-sm text-text-3">
            The example row uses this hotel's own codes. The Notes sheet says what each column
            takes. Required columns are in full.
          </p>
        </Card>
        <Card className="flex flex-col gap-3 p-4 sm:p-5">
          <span className="text-sm font-semibold text-text-2">3 · Upload</span>
          {info.asOf ? (
            <Field
              label="Balances as of"
              type="date"
              value={asOf}
              onChange={(event) => setAsOf(event.target.value)}
              hint="The date of the old system's trial balance, for the company that owns this hotel. Its month must be open."
              className="h-11 lg:h-9"
            />
          ) : null}
          {/* biome-ignore lint/a11y/noStaticElementInteractions: dropping a file is a shortcut; Choose file is the keyboard and screen reader path. */}
          <div
            onDragOver={(event) => {
              event.preventDefault()
              if (online) setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={drop}
            className={cn(
              'flex flex-col items-center gap-2 rounded-lg border-[1.5px] border-dashed px-4 py-7 text-center transition-colors',
              dragging ? 'border-pri bg-pri-soft' : 'border-border-strong',
            )}
          >
            <FileUp className="size-5 text-text-3" aria-hidden="true" />
            <span className="font-medium">Drop a .xlsx or .csv file</span>
            <span className="text-sm text-text-3">or</span>
            <input
              ref={input}
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              id="data-import-file"
              aria-label={`Choose a ${info.label.toLowerCase()} file`}
              disabled={!online || create.isPending}
              onChange={(event) => void upload(event.target.files?.[0])}
            />
            <Button
              size="sm"
              variant="primary"
              className="max-lg:h-11"
              disabled={!online}
              loading={create.isPending}
              onClick={() => input.current?.click()}
            >
              {create.isPending ? 'Checking rows…' : 'Choose file'}
            </Button>
          </div>
          {problem ? (
            <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
              {problem}
            </p>
          ) : null}
          <p className={cn('text-sm', online ? 'text-text-3' : 'text-am')}>
            {online
              ? 'Nothing changes until you review and import. Every import can be undone for 24 hours.'
              : IMPORTS_OFFLINE}
          </p>
        </Card>
      </div>
    </div>
  )
}
