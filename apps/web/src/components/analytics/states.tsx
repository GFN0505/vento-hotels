// Shared pieces of Analytics' sections: the card each sits in, the retry panel when one fails
// ("Couldn't load the channel mix. Try again."), skeleton bars, and the up/down mark of a change,
// which always pairs its colour with an arrow and words (never colour alone).
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import type { Change } from './model'

export function Section({
  id,
  title,
  hint,
  aside,
  children,
}: {
  id: string
  title: string
  hint?: string | undefined
  aside?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="an-card" aria-labelledby={id}>
      <header className="an-card-h">
        <div className="an-card-t">
          <h2 id={id}>{title}</h2>
          {hint ? <p>{hint}</p> : null}
        </div>
        {aside}
      </header>
      {children}
    </section>
  )
}

export function SectionError({
  what,
  onRetry,
  retrying,
}: {
  what: string
  onRetry: () => void
  retrying: boolean
}) {
  return (
    <div role="alert" className="an-error">
      <span className="an-error-icon">
        <AlertTriangle aria-hidden="true" strokeWidth={1.8} />
      </span>
      <p>Couldn't load {what}. Try again.</p>
      <Button onClick={onRetry} loading={retrying} className="an-tap">
        Try again
      </Button>
    </div>
  )
}

export function Bone({ width, height = 12 }: { width: number | string; height?: number }) {
  return <span className="an-bone" style={{ width, height }} aria-hidden="true" />
}

const ICONS = { up: ArrowUpRight, down: ArrowDownRight, same: Minus } as const

// "▲ 12% up · ₦1.2m more on Nov" on a tile (`full`), or "▲ +12%" in a row with the words for
// screen readers.
export function ChangeMark({ change, full = false }: { change: Change; full?: boolean }) {
  if (change.direction === 'none') {
    if (!change.words) return null
    return full ? (
      <span className="an-change is-none">{change.words}</span>
    ) : (
      <span className="an-change is-none">
        <span aria-hidden="true">—</span>
        <span className="sr-only">{change.words}</span>
      </span>
    )
  }
  const Icon = ICONS[change.direction]
  return (
    <span className={`an-change is-${change.direction}`}>
      <Icon aria-hidden="true" />
      {full ? (
        change.words
      ) : (
        <>
          <span aria-hidden="true">{change.short}</span>
          <span className="sr-only">{change.words}</span>
        </>
      )}
    </span>
  )
}
