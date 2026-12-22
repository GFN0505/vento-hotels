// A run on its way (spec: "Progress"): "Running night audit for 25 Nov 2026… Posting room charges ·
// 40 of 85", then "Filing the day's figures"; stopped: "Night audit stopped at 52 of 85 rooms.
// Nothing was charged twice." → Resume, for anyone who can run the audit. The run is the server's:
// closing the page or losing the connection changes nothing.
import type { NightAuditRun } from '@vento/shared'
import { CircleAlert, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/cn'
import { NEEDS_CONNECTION } from './model'
import { progressOf } from './run-model'

type Props = {
  run: NightAuditRun
  canRun: boolean
  online: boolean
  resuming: boolean
  onResume: () => void
}

export function RunProgress({ run, canRun, online, resuming, onResume }: Props) {
  const p = progressOf(run)
  return (
    <Card className="flex flex-col gap-4 p-5 xl:col-span-2">
      <div className="flex items-start gap-3">
        <span
          className={cn(
            'grid size-10 flex-none place-items-center rounded-full',
            p.interrupted ? 'bg-ro-bg text-ro' : 'bg-pri-soft text-pri-ink',
          )}
        >
          {p.interrupted ? (
            <CircleAlert className="size-5" aria-hidden="true" />
          ) : (
            <Loader2
              className="size-5 animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
          )}
        </span>
        <div className="flex min-w-0 grow flex-col gap-0.5">
          {/* Only the title is announced (a new stage, done, or stopped), not each count. */}
          <span className="sr-only" role="status">
            {p.title}
          </span>
          <h2 className="text-md font-semibold">{p.title}</h2>
          <p className="num text-text-2">{p.line}</p>
        </div>
      </div>
      <div
        role="progressbar"
        aria-label="Room charges posted"
        aria-valuemin={0}
        aria-valuemax={run.staysTotal}
        aria-valuenow={run.staysDone}
        className="h-2 overflow-hidden rounded-full bg-surface-3"
      >
        <div
          className={cn(
            'h-full rounded-full transition-[width]',
            p.interrupted ? 'bg-ro-dot' : 'bg-pri',
            p.percent === null && 'animate-pulse',
          )}
          style={{ width: `${p.percent ?? 100}%` }}
        />
      </div>
      {p.interrupted && canRun ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="primary"
            size="lg"
            className="max-lg:h-12 max-sm:w-full"
            disabled={!online}
            loading={resuming}
            onClick={onResume}
          >
            {resuming ? 'Resuming…' : 'Resume'}
          </Button>
          {online ? null : <span className="text-sm text-text-3">{NEEDS_CONNECTION}</span>}
        </div>
      ) : p.interrupted ? (
        <p className="text-sm text-text-3">
          Night audit stopped. Ask a night auditor, GM or finance to resume it. The desk works as
          usual meanwhile.
        </p>
      ) : (
        <p className="text-sm text-text-3">
          The desk can take payments and post charges meanwhile. Check-ins and check-outs wait until
          it has posted.
        </p>
      )}
    </Card>
  )
}
