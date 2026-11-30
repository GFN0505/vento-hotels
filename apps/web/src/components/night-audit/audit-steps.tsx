// The five steps (design #15): a list on the left from lg, each with its number or a tick; on a
// phone a bar across the top ("Step 2 of 5 · No-shows"). Checks, No-shows and Post room & tax open
// when they can be reached; Reports and Roll business date are the run's own. A step that can't
// be opened is dimmed and says why ("Fix the checks first", "Runs after posting").
import { Check } from 'lucide-react'
import { cn } from '@/lib/cn'
import { STEP_LABELS, type Step, type StepMark } from './model'

const KEYS: (Step | null)[] = ['checks', 'no-shows', 'post', null, null]

type Props = {
  marks: { mark: StepMark; hint: string | null }[]
  canOpen: (step: Step) => boolean
  onOpen: (step: Step) => void
}

export function AuditSteps({ marks, canOpen, onOpen }: Props) {
  const current = Math.max(
    0,
    marks.findIndex((m) => m.mark === 'current'),
  )
  const done = marks.filter((m) => m.mark === 'done').length
  const allDone = done === marks.length
  return (
    <>
      <div className="flex flex-col gap-2 lg:hidden">
        <p className="flex justify-between gap-3 text-sm font-medium">
          <span>
            {allDone
              ? 'Every step done'
              : `Step ${current + 1} of ${marks.length} · ${STEP_LABELS[current]}`}
          </span>
          <span className="num text-text-3">
            {done} of {marks.length} done
          </span>
        </p>
        <div
          role="progressbar"
          aria-label="Night audit steps"
          aria-valuemin={0}
          aria-valuemax={marks.length}
          aria-valuenow={done}
          className="h-1.5 overflow-hidden rounded-full bg-surface-3"
        >
          <div
            className="h-full rounded-full bg-pri transition-[width]"
            style={{ width: `${(done / marks.length) * 100}%` }}
          />
        </div>
      </div>
      <nav aria-label="Night audit steps" className="max-lg:hidden">
        <ol className="flex flex-col gap-1">
          {marks.map((m, i) => {
            const key = KEYS[i]
            const label = STEP_LABELS[i]
            const body = (
              <>
                <span
                  aria-hidden="true"
                  className={cn(
                    'grid size-6 flex-none place-items-center rounded-full text-xs font-semibold',
                    m.mark === 'current'
                      ? 'bg-pri text-white'
                      : m.mark === 'done'
                        ? 'bg-em-dot text-white'
                        : 'bg-surface-3 text-text-2',
                  )}
                >
                  {m.mark === 'done' ? <Check className="size-3.5" /> : i + 1}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{label}</span>
                  {m.hint ? (
                    <span className="text-sm font-normal text-text-3">{m.hint}</span>
                  ) : null}
                </span>
                {m.mark === 'done' ? <span className="sr-only">(done)</span> : null}
              </>
            )
            const opens = key ? canOpen(key) : false
            // A step that can't be opened is dimmed, so it doesn't read as a link.
            const locked = !opens && m.mark === 'todo'
            const style = cn(
              'flex min-h-10 w-full items-center gap-2.5 rounded-sm px-2.5 py-1.5 text-left font-medium',
              m.mark === 'current'
                ? 'bg-pri-soft text-pri-ink'
                : locked
                  ? 'text-text-3'
                  : 'text-text-2',
            )
            return (
              <li key={label}>
                {key && opens && m.mark !== 'current' ? (
                  <button
                    type="button"
                    className={cn(style, 'hover:bg-surface-2 hover:text-text')}
                    onClick={() => onOpen(key)}
                  >
                    {body}
                  </button>
                ) : (
                  <span className={style} aria-current={m.mark === 'current' ? 'step' : undefined}>
                    {body}
                  </span>
                )}
              </li>
            )
          })}
        </ol>
      </nav>
    </>
  )
}
