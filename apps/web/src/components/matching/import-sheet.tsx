// Import a statement (spec: flows A and B): bank statement or terminal report, the account or
// provider, the file; the Columns step the first time (or when the headers changed); the preview
// with every row problem; Import n lines; the result. Four clicks once the columns are remembered.
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  IMPORT_MAX_BYTES,
  type ImportJobView,
  type ImportKind,
  newId,
  type StatementMapping,
} from '@vento/shared'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { useDiscardGuard } from '@/components/ui/discard-guard'
import { Segmented } from '@/components/ui/segmented'
import { Sheet } from '@/components/ui/sheet'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { ColumnsStep } from './columns-step'
import { NEEDS_CONNECTION } from './matching-offline'
import { PreviewStep, ResultStep } from './preview-step'
import { useRefreshMatching } from './use-match'

async function base64Of(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

type Props = {
  propertyId: string
  // The hotel switch is waiting for the sheet to close.
  leaving: (() => void) | undefined
  onLeaveCancelled: () => void
  onClose: () => void
  onReview: () => void
}

export function ImportSheet({ propertyId, leaving, onLeaveCancelled, onClose, onReview }: Props) {
  const online = useOnline()
  const refresh = useRefreshMatching()
  const [kind, setKind] = useState<ImportKind>('bank_statement')
  const [source, setSource] = useState<string>()
  const [job, setJob] = useState<ImportJobView>()
  const [content, setContent] = useState<string>()
  const [problem, setProblem] = useState<string>()
  const key = useRef(newId())
  const sources = useQuery(orpc.imports.statement.sources.queryOptions({ input: { propertyId } }))
  const create = useMutation(orpc.imports.statement.create.mutationOptions())
  const mapping = useMutation(orpc.imports.statement.mapping.mutationOptions())
  const apply = useMutation(orpc.imports.apply.mutationOptions())
  const inPreview = job !== undefined && job.status !== 'applied'
  const guard = useDiscardGuard(inPreview, onClose)
  // Switching hotel with nothing to lose closes the sheet at once.
  useEffect(() => {
    if (leaving && !inPreview) onClose()
  }, [leaving, inPreview, onClose])
  const accounts = sources.data?.accounts ?? []
  const providers = sources.data?.providers ?? []
  const chosen = source ?? (kind === 'bank_statement' ? accounts[0]?.id : providers[0])
  const sourceLabel =
    kind === 'bank_statement'
      ? (accounts.find((a) => a.id === chosen)?.short ?? '')
      : `${chosen ?? ''} report`

  const upload = async (input: HTMLInputElement) => {
    const file = input.files?.[0]
    if (!file || !chosen) return
    setProblem(undefined)
    // Checked here too, so a big file isn't read and sent only to be refused.
    if (file.size > IMPORT_MAX_BYTES) {
      input.value = ''
      return setProblem('That file is over 5 MB. Split it into smaller files.')
    }
    try {
      const encoded = await base64Of(file)
      setContent(encoded)
      const made = await create.mutateAsync({
        propertyId,
        kind,
        ...(kind === 'bank_statement' ? { bankAccountId: chosen } : { provider: chosen }),
        fileName: file.name,
        content: encoded,
      })
      setJob(made)
    } catch (error) {
      // The same file can be chosen again once it's fixed.
      input.value = ''
      setProblem(problemMessage(error))
    }
  }
  const saveColumns = async (fields: StatementMapping) => {
    if (!job || !content) return
    setProblem(undefined)
    try {
      setJob(await mapping.mutateAsync({ jobId: job.id, mapping: fields, content }))
    } catch (error) {
      setProblem(problemMessage(error))
    }
  }
  const importLines = async (skipProblems: boolean) => {
    if (!job) return
    setProblem(undefined)
    try {
      const done = await apply.mutateAsync({
        idempotencyKey: key.current,
        jobId: job.id,
        skipProblems,
      })
      setJob(done)
      toast.success(`${done.result?.imported ?? 0} lines imported from ${done.source}`)
      void refresh()
    } catch (error) {
      setProblem(problemMessage(error))
    }
  }

  const footer = guard.bar ?? (
    <div className="flex w-full justify-end gap-2">
      <Button className="max-lg:h-11" onClick={guard.close}>
        {job?.status === 'applied' ? 'Done' : 'Cancel'}
      </Button>
    </div>
  )
  return (
    <>
      <Sheet open onClose={guard.close} title="Import a statement" size="lg" footer={footer}>
        <div className="flex flex-col gap-5">
          {!job ? (
            <div className="flex flex-col gap-4">
              <Segmented
                label="What are you importing?"
                value={kind}
                options={[
                  { value: 'bank_statement', label: 'Bank statement' },
                  { value: 'terminal_report', label: 'Terminal report' },
                ]}
                onChange={(next) => {
                  setKind(next)
                  setSource(undefined)
                }}
              />
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1.5 text-sm font-medium text-text-2">
                  {kind === 'bank_statement' ? 'Account' : 'Provider'}
                </legend>
                {(kind === 'bank_statement'
                  ? accounts.map((a) => ({ value: a.id, label: a.label }))
                  : providers.map((p) => ({ value: p, label: p }))
                ).map((option) => (
                  <label
                    key={option.value}
                    className={cn(
                      'flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2.5',
                      chosen === option.value
                        ? 'border-pri bg-pri-soft'
                        : 'border-border bg-surface hover:bg-surface-2',
                    )}
                  >
                    <input
                      type="radio"
                      name="source"
                      checked={chosen === option.value}
                      onChange={() => setSource(option.value)}
                      className="size-4 flex-none accent-pri"
                    />
                    <span className="font-medium">{option.label}</span>
                  </label>
                ))}
              </fieldset>
              <div className="flex flex-col gap-1.5">
                <label
                  className={cn(
                    'inline-flex h-11 w-fit cursor-pointer items-center rounded-sm border border-pri bg-pri px-4 font-medium text-white hover:bg-pri-hover lg:h-10',
                    'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
                    (!online || !chosen || create.isPending) && 'cursor-not-allowed opacity-45',
                  )}
                >
                  {create.isPending ? 'Reading the file…' : 'Choose file'}
                  <input
                    type="file"
                    accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    className="sr-only"
                    disabled={!online || !chosen || create.isPending}
                    onChange={(event) => void upload(event.target)}
                  />
                </label>
                <span className="text-sm text-text-3">
                  {online ? 'CSV or Excel (.xlsx), up to 5,000 rows' : NEEDS_CONNECTION}
                </span>
              </div>
            </div>
          ) : job.status === 'uploaded' ? (
            <ColumnsStep
              job={job}
              sourceLabel={sourceLabel}
              pending={mapping.isPending}
              onContinue={saveColumns}
            />
          ) : job.status === 'applied' ? (
            <ResultStep job={job} onReview={onReview} />
          ) : (
            <PreviewStep
              job={job}
              sourceLabel={sourceLabel}
              pending={apply.isPending}
              online={online}
              onImport={importLines}
            />
          )}
          {problem ? (
            <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
              {problem}
            </p>
          ) : null}
        </div>
      </Sheet>
      {leaving && inPreview ? (
        <Dialog
          open
          onClose={onLeaveCancelled}
          title="Discard this import?"
          description="Nothing was imported."
          footer={
            <>
              <Button onClick={onLeaveCancelled} data-autofocus>
                Keep importing
              </Button>
              <Button variant="danger" onClick={onClose}>
                Discard
              </Button>
            </>
          }
        >
          <p className="text-text-2">You can import the file again at any time.</p>
        </Dialog>
      ) : null}
    </>
  )
}
