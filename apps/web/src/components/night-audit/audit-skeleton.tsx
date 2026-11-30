import type { ReactNode } from 'react'

// Loading: the steps, the checks list and the aside in their final places, so nothing jumps.
const bar = 'animate-pulse rounded-sm bg-surface-2'

export function AuditSkeleton({ bare }: { bare?: boolean }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading night audit"
      className="flex flex-col gap-5"
    >
      {bare ? null : (
        <div className="flex flex-col gap-2">
          <span className={`h-4 w-40 ${bar}`} />
          <span className={`h-7 w-80 max-w-full ${bar}`} />
          <span className={`h-4 w-52 ${bar}`} />
        </div>
      )}
      <WizardFrame
        steps={
          <div className="flex flex-col gap-2">
            {['a', 'b', 'c', 'd', 'e'].map((k) => (
              <span key={k} className={`h-9 w-full ${bar}`} />
            ))}
          </div>
        }
      >
        <div className="flex flex-col divide-y divide-border rounded-md border border-border bg-surface">
          {['a', 'b', 'c', 'd', 'e'].map((k) => (
            <span key={k} className="flex items-center gap-3 px-4 py-3.5">
              <span className={`size-7 flex-none rounded-full ${bar}`} />
              <span className="flex grow flex-col gap-2">
                <span className={`h-3.5 w-1/2 ${bar}`} />
                <span className={`h-3 w-3/4 ${bar}`} />
              </span>
            </span>
          ))}
        </div>
        <div className="flex flex-col gap-3 rounded-md border border-border bg-surface p-4">
          <span className={`h-4 w-32 ${bar}`} />
          {['a', 'b', 'c', 'd'].map((k) => (
            <span key={k} className={`h-3.5 w-full ${bar}`} />
          ))}
          <span className={`h-10 w-full ${bar}`} />
        </div>
      </WizardFrame>
    </div>
  )
}

// The wizard's layout: steps on the left from lg (a bar on top below it), then the step's main card
// and its aside, side by side from xl.
export function WizardFrame({ steps, children }: { steps: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
      <div className="lg:w-56 lg:flex-none">{steps}</div>
      <div className="grid min-w-0 grow items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        {children}
      </div>
    </div>
  )
}
