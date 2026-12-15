// The owner's "Exceptions yesterday" strip (design: ExecHome; spec:
// docs/specs/stage-1-home-figures.md): one cell per exception type with its count and naira total,
// across every hotel in view, each on its own last closed day. Facts, never alarms (ux-writing
// rule 12). Opens Leakage, where each line has its who, reason and approver.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowUpRight, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { orpc } from '@/lib/api'
import { viaState } from '@/lib/via'
import { stripBasisOf, totalOf } from './figures-model'

export function ExceptionsStrip() {
  const query = useQuery(orpc.home.group.queryOptions())
  const group = query.data
  return (
    <section
      aria-labelledby="exceptions-heading"
      className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4 shadow-card sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 id="exceptions-heading" className="text-base font-semibold">
            Exceptions yesterday
          </h2>
          {group ? <p className="text-[13px] text-text-2">{stripBasisOf(group)}</p> : null}
        </div>
        <Link
          to="/leakage"
          state={viaState('/')}
          className="inline-flex h-11 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-pri-ink hover:bg-pri-soft lg:h-9"
        >
          Open Leakage
          <ArrowUpRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
      {query.isError && !group ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-text-2">We couldn't load the exceptions.</p>
          <Button variant="default" size="lg" onClick={() => void query.refetch()}>
            <RotateCw className="size-4" aria-hidden="true" />
            Try again
          </Button>
        </div>
      ) : !group ? (
        <div aria-busy="true" className="h-[76px] animate-pulse rounded-md bg-surface-2" />
      ) : group.closed === 0 ? (
        <p className="text-sm text-text-2">
          No day closed yet. Night audit closes each day, and its exceptions show here.
        </p>
      ) : group.types.length === 0 ? (
        <p className="text-sm text-text-2">No exceptions on the last closed day.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 xl:grid-cols-5">
          {group.types.map((type) => {
            const total = totalOf(type)
            return (
              <li
                key={type.type}
                className="flex min-w-0 flex-col gap-1.5 rounded-md bg-surface-2 p-3 sm:p-4"
              >
                <span className="truncate text-[13px] font-medium text-text-2">{type.label}</span>
                <span className="num text-[22px] leading-none font-semibold tracking-[-0.02em]">
                  {type.count}
                </span>
                {total ? <span className="num text-[13px] text-text-2">{total}</span> : null}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
