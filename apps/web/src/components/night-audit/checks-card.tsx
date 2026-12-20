// "Checks before posting" (design #15, NightAuditBefore): rose blocks, amber notes, emerald done,
// each with its icon and words. Fix links open each item in place: a departure's check-out sheet or
// Extend, an absent cashier's shift ("Close for Chiamaka"), Settings › Taxes for finance, the
// arrivals step, and Resolve on Leakage for an open room discrepancy (Stage 2 brick 8, ⚑ 9).
import { Link } from '@tanstack/react-router'
import { type AuditCheck, clockAt, firstNameOf, type NightAuditState } from '@vento/shared'
import { CircleAlert, CircleCheck, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { NEEDS_CONNECTION, naira, shortDate } from './model'

const LOOK = {
  block: { icon: CircleAlert, tint: 'bg-ro-bg text-ro', word: 'Blocks the audit' },
  note: { icon: TriangleAlert, tint: 'bg-am-bg text-am', word: "Doesn't block" },
  done: { icon: CircleCheck, tint: 'bg-em-bg text-em', word: 'Done' },
} as const

export type Fixes = {
  onCheckOut: (stayId: string) => void
  onExtend: (reservationId: string, departure: string) => void
  onArrivals: () => void
}

type Props = { state: NightAuditState; online: boolean; fixes: Fixes }

export function ChecksCard({ state, online, fixes }: Props) {
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b border-border px-4 py-3">
        <h2 className="font-semibold">Checks before posting</h2>
        <span className="text-sm text-text-3">Fix links open each item in place</span>
      </div>
      {/* Announced only when what blocks changes (a row clearing), not on every refresh. */}
      <p className="sr-only" aria-live="polite">
        {blockingWords(state.checks)}
      </p>
      <ul className="divide-y divide-border">
        {state.checks.map((check) => (
          <CheckRow key={check.kind} check={check}>
            <CheckFix check={check} state={state} online={online} fixes={fixes} />
          </CheckRow>
        ))}
      </ul>
    </Card>
  )
}

function blockingWords(checks: readonly AuditCheck[]): string {
  const blocks = checks.filter((check) => check.tone === 'block').length
  if (blocks === 0) return 'Nothing blocks the audit.'
  return blocks === 1 ? '1 check blocks the audit.' : `${blocks} checks block the audit.`
}

function CheckRow({ check, children }: { check: AuditCheck; children: ReactNode }) {
  const look = LOOK[check.tone]
  const Icon = look.icon
  return (
    <li className="flex gap-3 px-4 py-3">
      <span className={cn('grid size-7 flex-none place-items-center rounded-full', look.tint)}>
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <div className="flex min-w-0 grow flex-col gap-1">
        <span className="font-medium">
          <span className="sr-only">{look.word}: </span>
          {check.title}
        </span>
        {children}
      </div>
    </li>
  )
}

// The detail line, and for departures and shifts one line per item with its own fix.
function CheckFix({ check, state, online, fixes }: Props & { check: AuditCheck }) {
  const me = useMe()
  const D = shortDate(state.hotel.businessDate)
  const tz = state.hotel.timeZone
  if (check.kind === 'departures' && state.departures.length > 0) {
    return (
      <ul className="flex flex-col gap-2">
        {state.departures.map((d) => (
          <Item
            key={d.stayId}
            text={`${d.roomNumber ?? 'No room'} · ${d.guestName} · due out ${shortDate(d.departure)} · balance ${naira(d.balance)}`}
          >
            {state.canCheckOut ? (
              <Button
                size="sm"
                className="max-lg:h-11"
                disabled={!online}
                aria-label={`Check out ${d.guestName}`}
                onClick={() => fixes.onCheckOut(d.stayId)}
              >
                Check out
              </Button>
            ) : null}
            {state.canMarkNoShows ? (
              <Button
                size="sm"
                variant="ghost"
                className="max-lg:h-11"
                disabled={!online}
                aria-label={`Extend ${d.guestName}`}
                onClick={() => fixes.onExtend(d.reservationId, d.departure)}
              >
                Extend
              </Button>
            ) : null}
          </Item>
        ))}
      </ul>
    )
  }
  if (check.kind === 'shifts' && state.shifts.some((s) => !s.own)) {
    return (
      <ul className="flex flex-col gap-2">
        {state.shifts
          .filter((s) => !s.own)
          .map((s) => (
            <Item
              key={s.shiftId}
              text={`${s.drawerName} · ${s.memberName} · ${s.status === 'counted' ? 'counted, not closed' : `open since ${clockAt(s.openedAt, tz)}`}`}
            >
              {state.canCloseOther ? (
                online ? (
                  <Link
                    to="/cash/close-other"
                    search={{ shift: s.shiftId, from: 'night-audit' }}
                    className="inline-flex h-11 items-center rounded-sm border border-border-strong bg-surface px-2.5 text-sm font-medium hover:bg-surface-2 lg:h-7"
                  >
                    Close for {firstNameOf(s.memberName)}
                  </Link>
                ) : (
                  <Button size="sm" className="max-lg:h-11" disabled title={NEEDS_CONNECTION}>
                    Close for {firstNameOf(s.memberName)}
                  </Button>
                )
              ) : (
                <span className="text-sm text-text-2">
                  Ask a GM or finance to close it, or {firstNameOf(s.memberName)} to close their
                  own.
                </span>
              )}
            </Item>
          ))}
      </ul>
    )
  }
  const detail = check.detail ? (
    <span className="num text-sm break-words text-text-2">{check.detail}</span>
  ) : null
  if (check.kind === 'taxes' && check.tone === 'block' && me.can('finance.setup')) {
    return (
      <>
        {detail}
        <Link
          to="/settings/taxes"
          className="inline-flex min-h-11 items-center self-start text-sm font-medium text-pri-ink hover:underline lg:min-h-0"
        >
          Open Settings › Taxes
        </Link>
      </>
    )
  }
  // The bills are closed at the outlet: the night auditor has no POS permissions, so the row says who.
  if (check.kind === 'open_bills') {
    return (
      <>
        {detail}
        {me.can('pos.order') ? (
          <Link
            to="/pos"
            className="inline-flex min-h-11 items-center self-start text-sm font-medium text-pri-ink hover:underline lg:min-h-0"
          >
            Open the POS
          </Link>
        ) : (
          <span className="text-sm text-text-2">
            Ask the server or the F&amp;B manager to close it.
          </span>
        )}
      </>
    )
  }
  if (check.kind === 'room_discrepancies') {
    return (
      <>
        {detail}
        {me.can('room_discrepancy.resolve') ? (
          <Link
            to="/leakage"
            className="inline-flex min-h-11 items-center self-start text-sm font-medium text-pri-ink hover:underline lg:min-h-0"
          >
            Resolve
          </Link>
        ) : (
          <span className="text-sm text-text-2">Ask the GM or the owner to resolve it.</span>
        )}
      </>
    )
  }
  // Arrivals don't block Checks (they're step 2's), so this row is a note with a way there.
  if (check.kind === 'arrivals' && state.arrivals.length > 0) {
    return (
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-sm text-text-2">{check.detail ?? `Decided in step 2 for ${D}`}</span>
        <Button size="sm" className="max-lg:h-11" onClick={fixes.onArrivals}>
          Review {state.arrivals.length}
        </Button>
      </span>
    )
  }
  return detail
}

function Item({ text, children }: { text: string; children: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <span className="num min-w-0 grow text-sm break-words text-text-2">{text}</span>
      <span className="flex flex-wrap gap-1.5">{children}</span>
    </li>
  )
}
