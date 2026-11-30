// Night audit's words and decisions (spec: docs/specs/stage-1-night-audit.md, "UI copy"): which
// step shows, which primary button, the preview's rows. Pure, so they're tested
// without a browser.
import {
  clockAt,
  dec,
  formatMoney,
  formatRateDate,
  type NightAuditRun,
  type NightAuditState,
  toAmount,
} from '@vento/shared'

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export const NEEDS_CONNECTION = 'Night audit needs a connection.'
export const RUN_ONLY = 'Only the night auditor, a GM or finance can run night audit.'
export const NO_SHOWS_ONLY = 'Only front desk or a manager can mark no-shows.'

export type Step = 'checks' | 'no-shows' | 'post'
export const STEP_LABELS = [
  'Checks',
  'No-shows',
  'Post room & tax',
  'Reports',
  'Roll business date',
] as const

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// "25 Nov"
export const shortDate = (date: string) => formatRateDate(date, false)

// A run of the business date on screen that hasn't finished: the page shows its progress.
export function activeRun(state: NightAuditState): NightAuditRun | null {
  const run = state.run
  if (!run || run.businessDate !== state.hotel.businessDate) return null
  return run.status === 'completed' ? null : run
}

export function blocks(state: NightAuditState) {
  const step1 = state.checks.filter((c) => c.tone === 'block' && c.step === 1).length
  return {
    step1,
    arrivals: state.arrivals.length,
    clean: step1 === 0 && state.arrivals.length === 0,
  }
}

export type Primary = {
  label: string
  // What pressing it does: go to a step, or ask to run.
  action: { kind: 'step'; step: Step } | { kind: 'run' } | null
  disabled: boolean
  // The line beside it: why it's disabled, or what's blocking.
  note: string | null
  tone: 'rose' | 'muted'
}

// The one primary button for a step. A clean night runs from the Checks step at once (3 clicks).
export function primaryFor(state: NightAuditState, step: Step, online: boolean): Primary | null {
  if (!state.canRun) return null
  const b = blocks(state)
  const D = shortDate(state.hotel.businessDate)
  const run: Primary = {
    label: `Run night audit for ${D}`,
    action: { kind: 'run' },
    disabled: false,
    note: null,
    tone: 'muted',
  }
  let primary: Primary
  if (step === 'checks') {
    primary = b.clean
      ? run
      : {
          label: 'Continue to no-shows',
          action: { kind: 'step', step: 'no-shows' },
          disabled: b.step1 > 0,
          note: b.step1 > 0 ? `${plural(b.step1, 'check')} block the audit` : null,
          tone: 'rose',
        }
    if (b.step1 === 1 && primary.note) primary.note = '1 check blocks the audit'
  } else if (step === 'no-shows') {
    primary = {
      label: 'Continue to posting',
      action: { kind: 'step', step: 'post' },
      disabled: b.arrivals > 0 || b.step1 > 0,
      note: b.arrivals > 0 ? `${plural(b.arrivals, 'arrival')} to decide` : null,
      tone: 'rose',
    }
  } else {
    primary = { ...run, disabled: !b.clean, note: b.clean ? null : 'Checks still block the audit' }
    if (!b.clean) primary.tone = 'rose'
  }
  if (!state.open && primary.action?.kind === 'run') {
    return { ...primary, disabled: true, note: opensLine(state), tone: 'muted' }
  }
  if (!online) return { ...primary, disabled: true, note: NEEDS_CONNECTION, tone: 'muted' }
  return primary
}

// "Night audit for 25 Nov opens at 23:00."
export const opensLine = (state: NightAuditState) =>
  `Night audit for ${shortDate(state.hotel.businessDate)} opens at ${clockAt(state.opensAt, state.hotel.timeZone)}.`

// "Business date 23 Nov is 3 days behind the calendar. Close 23 Nov first; each day closes in turn."
export function behindLine(state: NightAuditState): string | null {
  if (state.daysBehind < 2) return null
  const D = shortDate(state.hotel.businessDate)
  return `Business date ${D} is ${state.daysBehind} days behind the calendar. Close ${D} first; each day closes in turn.`
}

// "Opens from 23:00 · not started" / "Started 01:00 by Ibrahim Musa" / "Closed 01:01 by Ibrahim Musa"
export function subtitle(state: NightAuditState, closed: NightAuditRun | null): string {
  const tz = state.hotel.timeZone
  if (closed?.completedAt)
    return `Closed ${clockAt(closed.completedAt, tz)} by ${closed.startedByName}`
  const run = activeRun(state)
  if (run) return `Started ${clockAt(run.startedAt, tz)} by ${run.startedByName}`
  return `Opens from ${clockAt(state.opensAt, tz)} · not started`
}

export type StepMark = 'done' | 'current' | 'todo'

// The five steps' marks. While a run posts, 3–5 tick in turn; "Nothing to decide" on a clean step,
// and a locked step says why.
export function stepMarks(
  state: NightAuditState,
  step: Step,
  closed: NightAuditRun | null,
): { mark: StepMark; hint: string | null }[] {
  const b = blocks(state)
  if (closed) return STEP_LABELS.map(() => ({ mark: 'done' as const, hint: null }))
  const run = activeRun(state)
  if (run) {
    const at = run.step === 'closing' ? 3 : 2
    return STEP_LABELS.map((_, i) => ({
      mark: i < at ? ('done' as const) : i === at ? ('current' as const) : ('todo' as const),
      hint: null,
    }))
  }
  const current = step === 'checks' ? 0 : step === 'no-shows' ? 1 : 2
  return STEP_LABELS.map((_, i) => {
    if (i === current) return { mark: 'current' as const, hint: null }
    if (i === 0 && b.step1 === 0) return { mark: 'done' as const, hint: null }
    if (i === 1 && b.arrivals === 0 && b.step1 === 0) {
      return { mark: 'done' as const, hint: 'Nothing to decide' }
    }
    // A clean night runs from Checks: posting has nothing to decide either.
    if (i === 2 && b.clean && step === 'checks') {
      return { mark: 'done' as const, hint: 'Nothing to decide' }
    }
    // Say why a step can't be opened: posting waits on the checks; 4 and 5 are the run's own.
    if (i === 2 && b.step1 > 0) return { mark: 'todo' as const, hint: 'Fix the checks first' }
    if (i === 2 && b.arrivals > 0)
      return { mark: 'todo' as const, hint: 'Decide the arrivals first' }
    if (i > 2) return { mark: 'todo' as const, hint: 'Runs after posting' }
    return { mark: 'todo' as const, hint: null }
  })
}

// Which steps can be opened: Checks and No-shows any time (arrivals can be decided while a
// departure is still open); posting once nothing blocks.
export function reachable(state: NightAuditState, step: Step): boolean {
  return step === 'post' ? blocks(state).clean : true
}

export type PreviewRow = { label: string; amount: string; strong?: boolean; sub?: boolean }

export function previewRows(preview: NightAuditState['preview']): PreviewRow[] {
  const rows: PreviewRow[] = [{ label: 'Room revenue (before taxes)', amount: preview.roomNet }]
  if (!dec(preview.mealNet).isZero())
    rows.push({ label: 'Meals in the rate', amount: preview.mealNet })
  for (const tax of preview.taxes) {
    rows.push({ label: `${tax.name} ${tax.ratePercent}%`, amount: tax.amount, sub: true })
  }
  if (!dec(preview.rounding).isZero()) {
    rows.push({ label: 'Rounding', amount: preview.rounding, sub: true })
  }
  rows.push({ label: 'To folios', amount: preview.gross, strong: true })
  rows.push({ label: 'To guest folios', amount: preview.toGuest, sub: true })
  if (!dec(preview.toCompany).isZero()) {
    rows.push({ label: 'To company folios', amount: preview.toCompany, sub: true })
  }
  return rows
}

// The preview's figures add up: net + taxes + rounding = gross = guest + company. A mismatch is a
// defect on the server; the page still shows the server's figures.
export function previewAddsUp(preview: NightAuditState['preview']): boolean {
  const parts = preview.taxes.reduce(
    (sum, tax) => sum.plus(tax.amount),
    dec(preview.roomNet).plus(preview.mealNet).plus(preview.rounding),
  )
  return (
    toAmount(parts) === toAmount(preview.gross) &&
    toAmount(dec(preview.toGuest).plus(preview.toCompany)) === toAmount(preview.gross)
  )
}

// "Postings are dated business date 25 Nov 2026 even though the calendar shows 26 Nov."
export function calendarNote(state: NightAuditState): string | null {
  const { businessDate, calendarDate } = state.hotel
  if (businessDate === calendarDate) return null
  return `Postings are dated business date ${formatRateDate(businessDate)} even though the calendar shows ${shortDate(calendarDate)}.`
}
